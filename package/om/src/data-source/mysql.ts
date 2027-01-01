// cspell:ignore conn
import { createPool, Pool, PoolOptions } from 'mysql2/promise'

import {
  DataSourceInterface,
  IndexSpec,
  IndexOptions,
  BulkWriteOp,
  QueryPersistResultBulk,
} from './interface'

// mysql2's promise QueryResult union isn't statement-indexed for multipleStatements queries
type MysqlBulkStatementResult = { affectedRows: number; insertId: number }
import { MysqlDocumentIds } from './mysql/mysql-document-ids'
import { MysqlSqlBuilder } from './mysql/mysql-sql-builder'
import { MysqlForwardingDataSource } from './mysql/mysql-forwarding-data-source'
import { MysqlQueryOperations } from './mysql/mysql-query-operations'
import { MysqlSchemaManager } from './mysql/mysql-schema-manager'
import { MysqlTransactionLease } from './mysql/mysql-transaction-lease'
import { DuplicateKeyError } from './errors'

export interface DataSourceMysqlConfig extends PoolOptions {
  ensureDatabase?: boolean
}

// Raw SQL passed through execute() can change schema behind the schema-existence
// caches, unlike the typed DDL methods which update them themselves.
const DDL_STATEMENT = /\b(?:ALTER|CREATE|DROP|RENAME|TRUNCATE)\b/i

// Config keys that are consumed by DataSourceMysql itself and are not recognised by mysql2's
// createPool() - must be stripped before the config is passed to createPool, otherwise mysql2
// logs a deprecation warning now and will throw in a future version. Keep this list in sync with
// the custom (non-PoolOptions) keys declared on DataSourceMysqlConfig above.
const CUSTOM_CONFIG_KEYS: Array<keyof DataSourceMysqlConfig> = [
  'ensureDatabase',
]

export class DataSourceMysql
  extends MysqlForwardingDataSource
  implements DataSourceInterface
{
  private pool: Pool
  private config: DataSourceMysqlConfig
  private sqlBuilder: MysqlSqlBuilder
  private documentIds = new MysqlDocumentIds()
  private bulkPool: Pool | null = null
  protected queryOps: MysqlQueryOperations
  private schemaManager: MysqlSchemaManager
  // Count of currently outstanding MysqlTransactionLease instances issued by transactionStart().
  // DataSourceRegistry consults hasActiveLeases() before closing this instance's pool so an
  // in-progress lease on another concurrent caller is never torn out from under it.
  private activeLeaseCount = 0

  constructor(config: DataSourceMysqlConfig) {
    super()
    this.config = config
    this.pool = createPool(this.toPoolOptions(this.config))
    this.sqlBuilder = new MysqlSqlBuilder()
    this.schemaManager = new MysqlSchemaManager({
      query: (sql, values) => this.query(sql, values),
      tableExists: (tableName) => this.tableExists(tableName),
      columnExists: (tableName, columnName) =>
        this.columnExists(tableName, columnName),
      indexExists: (tableName, indexName) =>
        this.indexExists(tableName, indexName),
      createTable: (tableName) => this.createTable(tableName),
      sqlBuilder: this.sqlBuilder,
    })
    this.queryOps = new MysqlQueryOperations({
      query: (sql, values) => this.query(sql, values),
      tableExists: (tableName) => this.tableExists(tableName),
      columnExists: (tableName, columnName) =>
        this.columnExists(tableName, columnName),
      isPreciseDateColumn: (tableName, columnName) =>
        this.isPreciseDateColumn(tableName, columnName),
      createTable: (tableName) => this.createTable(tableName),
      sqlBuilder: new MysqlSqlBuilder(),
    })
  }

  async connect(): Promise<DataSourceInterface> {
    if (this.config.ensureDatabase && this.config.database) {
      const { database, ...rest } = this.toPoolOptions(this.config)
      const bootstrapPool = createPool(rest)
      try {
        const conn = await bootstrapPool.getConnection()
        await conn.query(
          `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        )
        conn.release()
      } finally {
        await bootstrapPool.end()
      }
    }
    return this
  }

  async createDatabase(
    databaseName: string,
    options?: {
      charset?: string
      collate?: string
      ifNotExists?: boolean
    }
  ): Promise<void> {
    const charset = options?.charset || 'utf8mb4'
    const collate = options?.collate || 'utf8mb4_unicode_ci'
    const ifNotExists = options?.ifNotExists !== false // default true

    const sql = `CREATE DATABASE ${ifNotExists ? 'IF NOT EXISTS ' : ''}\`${databaseName}\`
      CHARACTER SET ${charset}
      COLLATE ${collate}`

    await this.query(sql)
  }

  async dropDatabase(
    databaseName: string,
    options?: { ifExists?: boolean }
  ): Promise<void> {
    const ifExists = options?.ifExists !== false // default true
    const sql = `DROP DATABASE ${ifExists ? 'IF EXISTS ' : ''}\`${databaseName}\``
    await this.query(sql)
  }

  async execute(sql: string, values?: any[]): Promise<any> {
    const result = await this.query(sql, values)
    if (DDL_STATEMENT.test(sql)) this.schemaManager.clearCaches()
    return result
  }

  async bulkWrite(
    tableName: string,
    ops: BulkWriteOp[],
    options?: any
  ): Promise<QueryPersistResultBulk> {
    const result: QueryPersistResultBulk = {
      insertedCount: 0,
      matchedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      upsertedCount: 0,
      insertedIds: {},
      upsertedIds: {},
    }

    if (ops.length === 0) {
      return result
    }

    const hasInsert = ops.some((op) => 'insertOne' in op)
    if (!(await this.tableExists(tableName))) {
      // Like find, updateMany and deleteMany, a batch with nothing to insert on a missing table
      // matches nothing
      if (!hasInsert) return result
      await this.createTable(tableName)
    }

    const sqlBuilder = this.queryOps.sqlBuilderFor(tableName)

    const statements: { sql: string; values: any[] }[] = []
    for (const op of ops) {
      if ('insertOne' in op) {
        statements.push(
          sqlBuilder.buildInsertOneQuery(
            tableName,
            this.documentIds.ensure(op.insertOne.document)
          )
        )
      } else if ('updateOne' in op) {
        statements.push(
          await sqlBuilder.buildUpdateQuery(
            tableName,
            op.updateOne.filter,
            op.updateOne.update,
            true
          )
        )
      } else if ('updateMany' in op) {
        statements.push(
          await sqlBuilder.buildUpdateQuery(
            tableName,
            op.updateMany.filter,
            op.updateMany.update
          )
        )
      } else if ('deleteOne' in op) {
        statements.push(
          await sqlBuilder.buildDeleteQuery(
            tableName,
            op.deleteOne.filter,
            true
          )
        )
      } else if ('deleteMany' in op) {
        statements.push(
          await sqlBuilder.buildDeleteQuery(tableName, op.deleteMany.filter)
        )
      } else {
        throw new Error('Unsupported bulkWrite operation')
      }
    }

    // An update with nothing to set builds no SQL. Each remaining statement keeps the index of
    // its operation, so results still map back to the right one.
    const runnable = statements
      .map((statement, opIndex) => ({ ...statement, opIndex }))
      .filter((statement) => statement.sql)

    if (runnable.length === 0) {
      return result
    }

    const combinedSql = runnable.map((s) => s.sql).join('; ')
    const combinedValues = runnable.flatMap((s) => s.values)

    const bulkPool = this.getBulkPool()
    const conn = await bulkPool.getConnection()
    try {
      await conn.beginTransaction()
      let rawResults: MysqlBulkStatementResult | MysqlBulkStatementResult[]
      try {
        // mysql2's QueryResult union has no statement-indexed shape for multipleStatements
        // queries - cast at this driver boundary, same as the [{affectedRows,insertId}] casts
        // used by the singular insert/update/delete methods elsewhere in this file.
        const [queryResult] = (await conn.query(
          combinedSql,
          combinedValues
        )) as unknown as [
          MysqlBulkStatementResult | MysqlBulkStatementResult[],
          unknown,
        ]
        rawResults = queryResult
        await conn.commit()
      } catch (err) {
        // mysql2 aborts the whole multi-statement batch on the first error and does not
        // reliably expose which statement failed - callers needing that precision must fall
        // back to smaller batches or per-op calls.
        await conn.rollback()
        throw DuplicateKeyError.normalise(err)
      }

      // mysql2 unwraps the outer per-statement array when only one statement is executed
      const perStatementResults: MysqlBulkStatementResult[] =
        runnable.length === 1
          ? [rawResults as MysqlBulkStatementResult]
          : (rawResults as MysqlBulkStatementResult[])

      runnable.forEach(({ opIndex }, statementIndex) => {
        const op = ops[opIndex]
        const stmtResult = perStatementResults[statementIndex]
        if ('insertOne' in op) {
          result.insertedCount += stmtResult.affectedRows
          result.insertedIds[opIndex] = this.documentIds.idOf(
            op.insertOne.document
          )
        } else if ('updateOne' in op || 'updateMany' in op) {
          // MySQL's affectedRows conflates matched/modified (CLIENT_FOUND_ROWS not set)
          result.matchedCount += stmtResult.affectedRows
          result.modifiedCount += stmtResult.affectedRows
        } else if ('deleteOne' in op || 'deleteMany' in op) {
          result.deletedCount += stmtResult.affectedRows
        }
      })

      return result
    } finally {
      conn.release()
    }
  }

  // Same config as the main pool, plus multipleStatements - isolated to this dedicated pool so
  // the shared `this.pool` used by every other query is never exposed to stacked-query injection
  // risk. Created once and cached (not per-call) to avoid the cost of establishing and tearing
  // down a pool on every bulkWrite call; closed alongside the main pool in close(). This also
  // means bulkWrite never participates in an already-open transactionStart()/transactionCommit()
  // pair - it is always its own atomic unit on its own connection, on both DataSourceMysql and
  // any MysqlTransactionLease (which delegates bulkWrite straight back to this method).
  private getBulkPool(): Pool {
    if (!this.bulkPool) {
      this.bulkPool = createPool({
        ...this.toPoolOptions(this.config),
        multipleStatements: true,
      })
    }
    return this.bulkPool
  }

  async drop(tableName: string): Promise<any> {
    const sql = this.sqlBuilder.buildDropTableQuery(tableName)
    await this.query(sql)
    this.schemaManager.clearCaches()
  }

  async columnExists(tableName: string, columnName: string): Promise<boolean> {
    return this.schemaManager.columnExists(tableName, columnName)
  }

  async isPreciseDateColumn(
    tableName: string,
    columnName: string
  ): Promise<boolean> {
    return this.schemaManager.isPreciseDateColumn(tableName, columnName)
  }

  /**
   * Redefines generated date columns made by older versions to hold milliseconds, in one table or
   * in all of them, keeping their indexes. Returns how many it changed. Each table is copied, and
   * takes no writes while it is. Only run it once nothing that cuts date filters to whole seconds
   * still uses the database: that is, @datacapy/om 2.0.4 or earlier.
   */
  async upgradeDateColumns(tableName?: string): Promise<number> {
    return this.schemaManager.upgradeDateColumns(tableName)
  }

  private async indexExists(
    tableName: string,
    indexName: string
  ): Promise<boolean> {
    return this.schemaManager.indexExists(tableName, indexName)
  }

  async createIndex(
    tableName: string,
    indexSpec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    return this.schemaManager.createIndex(tableName, indexSpec, options)
  }

  async dropIndex(tableName: string, indexName: string): Promise<any> {
    const result = await this.schemaManager.dropIndex(tableName, indexName)
    this.schemaManager.clearCaches()
    return result
  }

  async dropIndexes(tableName: string): Promise<any> {
    const result = await this.schemaManager.dropIndexes(tableName)
    this.schemaManager.clearCaches()
    return result
  }

  clearSchemaCaches(): void {
    this.schemaManager.clearCaches()
  }

  async tableExists(tableName: string): Promise<boolean> {
    return this.schemaManager.tableExists(tableName)
  }

  async createTable(tableName: string): Promise<void> {
    return this.schemaManager.createTable(tableName)
  }

  async close(): Promise<void> {
    await this.pool.end()
    if (this.bulkPool) {
      await this.bulkPool.end()
      this.bulkPool = null
    }
  }

  // Atomic increment-and-read counter. Routed around MysqlQueryOperations/deps.query because it
  // needs both statements to run on the same connection: LAST_INSERT_ID() with no argument is
  // session-scoped, so it must be read back on the exact connection that staged it via the
  // INSERT...ON DUPLICATE KEY UPDATE below. A dedicated connection is leased from the pool for
  // the duration of the two statements and released immediately after - this is a short-lived
  // connection lease, not a transaction, so it never conflicts with an already-open
  // MysqlTransactionLease (which implements the same two statements against its own connection).
  async incrementCounter(
    tableName: string,
    counterName: string,
    options?: any
  ): Promise<number> {
    if (!(await this.tableExists(tableName))) {
      await this.createTable(tableName)
    }
    const { upsertSql, upsertValues, selectSql } =
      this.sqlBuilder.buildIncrementCounterQuery(tableName, counterName)
    const connection = await this.pool.getConnection()
    try {
      await connection.query(upsertSql, upsertValues)
      const [rows] = await connection.query(selectSql)
      return (rows as { seq: number }[])[0].seq
    } finally {
      connection.release()
    }
  }

  // Acquires a dedicated PoolConnection and returns an exclusive MysqlTransactionLease bound to
  // it. Unlike the previous single shared `this.connection` field, concurrent callers each get
  // their own independent lease - no "Transaction already in progress" guard is needed here
  // because there is no shared transaction state left to guard.
  async transactionStart(): Promise<DataSourceInterface> {
    const connection = await this.pool.getConnection()
    await connection.beginTransaction()
    this.activeLeaseCount++
    return new MysqlTransactionLease(this, connection)
  }

  async transactionCommit(): Promise<void> {
    throw new Error(
      'No transaction in progress on this datasource. transactionStart() returns a dedicated ' +
        'lease - call transactionCommit() on that lease, not on the shared datasource instance.'
    )
  }

  async transactionRollback(): Promise<void> {
    throw new Error(
      'No transaction in progress on this datasource. transactionStart() returns a dedicated ' +
        'lease - call transactionRollback() on that lease, not on the shared datasource instance.'
    )
  }

  hasActiveLeases(): boolean {
    return this.activeLeaseCount > 0
  }

  // Called by MysqlTransactionLease on commit/rollback. Not part of DataSourceInterface -
  // internal bookkeeping only, exposed publicly because TypeScript has no "friend class"
  // mechanism to share it privately between DataSourceMysql and MysqlTransactionLease.
  releaseLease(): void {
    this.activeLeaseCount = Math.max(0, this.activeLeaseCount - 1)
  }

  private async query(sql: string, values?: any[]): Promise<any> {
    try {
      return await this.pool.query(sql, values)
    } catch (error) {
      throw DuplicateKeyError.normalise(error)
    }
  }

  // Strips config keys that DataSourceMysql itself consumes (e.g. ensureDatabase) but that
  // mysql2's createPool() does not recognise - see the CUSTOM_CONFIG_KEYS comment above.
  private toPoolOptions(config: DataSourceMysqlConfig): PoolOptions {
    const poolConfig: DataSourceMysqlConfig = { ...config }
    for (const key of CUSTOM_CONFIG_KEYS) {
      delete poolConfig[key]
    }
    return poolConfig
  }
}

export default DataSourceMysql
