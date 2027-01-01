import { PoolConnection } from 'mysql2/promise'

import {
  DataSourceInterface,
  IndexSpec,
  IndexOptions,
  BulkWriteOp,
  QueryPersistResultBulk,
} from '../interface'
import { MysqlSqlBuilder } from './mysql-sql-builder'
import { MysqlQueryOperations } from './mysql-query-operations'
import { MysqlForwardingDataSource } from './mysql-forwarding-data-source'
import { DuplicateKeyError } from '../errors'
// Type only: mysql.ts imports this file, so a value import would be a cycle
import type { DataSourceMysql } from '../mysql'

// Exclusive lease over a single PoolConnection with its own open transaction, issued by
// DataSourceMysql.transactionStart(). Every plain query issued through a lease routes onto that
// dedicated connection; concurrent callers on the same DataSourceMysql instance never see each
// other's transaction state (the bug this class exists to fix). Schema-existence caches and DDL
// (createTable/createIndex/etc) are delegated back to the parent - they are cheap-to-keep shared
// resources, and MySQL commits DDL implicitly regardless of any open application transaction.
export class MysqlTransactionLease
  extends MysqlForwardingDataSource
  implements DataSourceInterface
{
  private closed = false
  protected queryOps: MysqlQueryOperations
  private sqlBuilder = new MysqlSqlBuilder()

  constructor(
    private parent: DataSourceMysql,
    private connection: PoolConnection
  ) {
    super()
    this.queryOps = new MysqlQueryOperations({
      query: async (sql, values) => {
        try {
          return await connection.query(sql, values)
        } catch (error) {
          throw DuplicateKeyError.normalise(error)
        }
      },
      tableExists: (tableName) => parent.tableExists(tableName),
      columnExists: (tableName, columnName) =>
        parent.columnExists(tableName, columnName),
      isPreciseDateColumn: (tableName, columnName) =>
        parent.isPreciseDateColumn(tableName, columnName),
      createTable: (tableName) => parent.createTable(tableName),
      sqlBuilder: new MysqlSqlBuilder(),
    })
  }

  protected assertOpen(): void {
    if (this.closed) {
      throw new Error(
        'This transaction lease has already been committed or rolled back'
      )
    }
  }

  async connect(): Promise<DataSourceInterface> {
    return this
  }

  async createDatabase(databaseName: string, options?: any): Promise<void> {
    return this.parent.createDatabase(databaseName, options)
  }

  async dropDatabase(databaseName: string, options?: any): Promise<void> {
    return this.parent.dropDatabase(databaseName, options)
  }

  async execute(sql: string, values?: any[]): Promise<any> {
    this.assertOpen()
    const result = await this.connection.query(sql, values)
    if (/\b(?:ALTER|CREATE|DROP|RENAME|TRUNCATE)\b/i.test(sql)) {
      this.parent.clearSchemaCaches()
    }
    return result
  }

  // Runs both statements on this lease's own already-dedicated connection - no separate
  // getConnection()/release() needed since the lease owns the connection for its whole
  // lifetime. See DataSourceMysql.incrementCounter for why both statements must share a connection.
  async incrementCounter(
    tableName: string,
    counterName: string,
    options?: any
  ): Promise<number> {
    this.assertOpen()
    if (!(await this.parent.tableExists(tableName))) {
      await this.parent.createTable(tableName)
    }
    const { upsertSql, upsertValues, selectSql } =
      this.sqlBuilder.buildIncrementCounterQuery(tableName, counterName)
    await this.connection.query(upsertSql, upsertValues)
    const [rows] = await this.connection.query(selectSql)
    return (rows as { seq: number }[])[0].seq
  }

  async bulkWrite(
    tableName: string,
    ops: BulkWriteOp[],
    options?: any
  ): Promise<QueryPersistResultBulk> {
    // bulkWrite is always its own atomic unit on the dedicated bulkPool - see the comment on
    // DataSourceMysql.getBulkPool(). It never participates in this lease's transaction.
    return this.parent.bulkWrite(tableName, ops, options)
  }

  async drop(tableName: string): Promise<any> {
    return this.parent.drop(tableName)
  }

  async createIndex(
    tableName: string,
    indexSpec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    return this.parent.createIndex(tableName, indexSpec, options)
  }

  async dropIndex(tableName: string, indexName: string): Promise<any> {
    return this.parent.dropIndex(tableName, indexName)
  }

  async dropIndexes(tableName: string): Promise<any> {
    return this.parent.dropIndexes(tableName)
  }

  async transactionStart(): Promise<DataSourceInterface> {
    throw new Error(
      'This datasource instance is already a transaction lease - nested transactions are not supported'
    )
  }

  async transactionCommit(): Promise<void> {
    this.assertOpen()
    await this.connection.commit()
    this.connection.release()
    this.closed = true
    this.parent.releaseLease()
  }

  async transactionRollback(): Promise<void> {
    this.assertOpen()
    await this.connection.rollback()
    this.connection.release()
    this.closed = true
    this.parent.releaseLease()
  }

  async close(): Promise<void> {
    // Some generic code paths call close() defensively on any DataSourceInterface. A lease is
    // closed via transactionCommit()/transactionRollback(), not close() - warn rather than throw
    // so those defensive callers don't blow up.
    console.warn(
      '[MysqlTransactionLease] close() called - leases are closed via transactionCommit()/' +
        'transactionRollback(). Ignoring.'
    )
  }
}
