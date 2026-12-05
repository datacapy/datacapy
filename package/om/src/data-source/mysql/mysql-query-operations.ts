import {
  QuerySelection,
  QuerySelectionOptions,
  QueryUpdate,
  QueryPersistResult,
  QueryPersistResultInsertMany,
  QueryPersistResultInsertOne,
  QueryPersistResultUpsert,
} from '../interface'
import { JSON_DOCUMENT_COLUMN_NAME } from './mysql-constants'
import { MysqlSqlBuilder } from './mysql-sql-builder'
import { ObjectPathAccessor } from '@datacapy/schema'

// Dependencies injected into MysqlQueryOperations so the same CRUD method bodies can run
// against either the shared pool (DataSourceMysql) or a single leased connection
// (MysqlTransactionLease). tableExists/columnExists/createTable are always delegated back to
// DataSourceMysql - table/column existence caches and CREATE TABLE (DDL, which MySQL commits
// implicitly regardless of any open transaction) are cheap-to-keep shared resources, not
// per-caller state.
export interface MysqlQueryOperationsDeps {
  query(sql: string, values?: any[]): Promise<any>
  tableExists(tableName: string): Promise<boolean>
  columnExists(tableName: string, columnName: string): Promise<boolean>
  createTable(tableName: string): Promise<void>
  sqlBuilder: MysqlSqlBuilder
}

// Holds the CRUD method bodies shared between DataSourceMysql (queries routed to the shared
// pool) and MysqlTransactionLease (queries routed to a single leased PoolConnection). Extracted
// so transaction leases do not duplicate this logic - see the "Checkout/Lease Semantics" design.
export class MysqlQueryOperations {
  constructor(private deps: MysqlQueryOperationsDeps) {}

  // A WHERE builder holds its table and column checker as state across awaits, so each query
  // that builds a WHERE clause needs its own: a shared one is retargeted by concurrent calls.
  sqlBuilderFor(tableName: string): MysqlSqlBuilder {
    const sqlBuilder = new MysqlSqlBuilder()
    sqlBuilder.setColumnExistsChecker(
      (table, column) => this.deps.columnExists(table, column),
      tableName
    )
    return sqlBuilder
  }

  async find<Type>(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type[]> {
    if (!(await this.deps.tableExists(tableName))) {
      return []
    }
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildSelectQuery(tableName, query, options)

    const [rows] = await this.deps.query(sql, values)
    let result = rows.map((row) => row[JSON_DOCUMENT_COLUMN_NAME]) as Type[]

    // Apply field filtering if options.fields is provided
    if (options?.fields) {
      result = result.map((row) => this.filterFields(row, options.fields))
    }

    return result
  }

  async findOne<Type>(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type | null> {
    if (!(await this.deps.tableExists(tableName))) {
      return null
    }
    const results = await this.find<Type>(tableName, query, {
      ...options,
      limit: 1,
    })

    if (results.length === 0) {
      return null
    }

    let result = results[0]
    return result
  }

  async count(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<number> {
    if (!(await this.deps.tableExists(tableName))) {
      return 0
    }
    const { sql, values } = await this.sqlBuilderFor(tableName).buildCountQuery(
      tableName,
      query
    )
    const [rows] = await this.deps.query(sql, values)
    return rows[0]?.count || 0
  }

  async insertMany<Type>(
    tableName: string,
    objects: Type[],
    options?: any
  ): Promise<QueryPersistResultInsertMany> {
    if (!(await this.deps.tableExists(tableName))) {
      await this.deps.createTable(tableName)
    }

    const { sql, values } = this.deps.sqlBuilder.buildInsertManyQuery(
      tableName,
      objects
    )

    const [result]: [{ affectedRows: number; insertId: number }] =
      await this.deps.query(sql, values)
    return {
      count: result.affectedRows,
      ids: result.insertId
        ? Array.from(
            { length: result.affectedRows },
            (_, i) => result.insertId + i
          )
        : [],
    }
  }

  async insertOne<Type>(
    tableName: string,
    object: Type,
    options?: any
  ): Promise<QueryPersistResultInsertOne> {
    if (!(await this.deps.tableExists(tableName))) {
      await this.deps.createTable(tableName)
    }

    const { sql, values } = this.deps.sqlBuilder.buildInsertOneQuery(
      tableName,
      object
    )

    const [result]: [{ affectedRows: number; insertId: number }] =
      await this.deps.query(sql, values)
    return {
      count: result.affectedRows,
      id: result.insertId,
    }
  }

  async updateMany(
    tableName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    return this.update(tableName, querySelect, queryUpdate, false)
  }

  async updateOne(
    tableName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    return this.update(tableName, querySelect, queryUpdate, true)
  }

  private async update(
    tableName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    limitOne: boolean
  ): Promise<QueryPersistResult> {
    if (!(await this.deps.tableExists(tableName))) {
      return { count: 0 }
    }
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildUpdateQuery(tableName, querySelect, queryUpdate, limitOne)
    if (!sql) {
      return { count: 0 }
    }
    const [result]: [{ affectedRows: number }] = await this.deps.query(
      sql,
      values
    )
    return { count: result.affectedRows }
  }

  async upsertMany(
    tableName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    return this.upsert(tableName, filter, update, false, options)
  }

  async upsertOne(
    tableName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    return this.upsert(tableName, filter, update, true, options)
  }

  private async upsert(
    tableName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    limitOne: boolean,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    if (!(await this.deps.tableExists(tableName))) {
      await this.deps.createTable(tableName)
    }
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildUpdateQuery(tableName, filter, update, limitOne)
    // With nothing to set there is no UPDATE to report a match, so look for one
    if (!sql) {
      if (await this.findOne(tableName, filter)) {
        return { count: 0, upsertedCount: 0 }
      }
    } else {
      const [updated] = await this.deps.query(sql, values)
      if (updated.affectedRows > 0) {
        return { count: updated.affectedRows, upsertedCount: 0 }
      }
    }
    const insertDoc = {
      ...this._extractEqualityFields(filter),
      ...(update.$set ?? {}),
      ...(update.$setOnInsert ?? {}),
    }
    const insertResult = await this.insertOne(tableName, insertDoc, options)
    return {
      count: insertResult.count,
      upsertedCount: insertResult.count,
      upsertedId: insertResult.id,
    }
  }

  async deleteMany(
    tableName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    if (!(await this.deps.tableExists(tableName))) {
      return { count: 0 }
    }
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildDeleteQuery(tableName, query)
    const [result]: [{ affectedRows: number }] = await this.deps.query(
      sql,
      values
    )
    return { count: result.affectedRows }
  }

  async deleteOne(
    tableName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    if (!(await this.deps.tableExists(tableName))) {
      return { count: 0 }
    }
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildDeleteQuery(tableName, query, true)
    const [result]: [{ affectedRows: number }] = await this.deps.query(
      sql,
      values
    )
    return { count: result.affectedRows }
  }

  async findGroup<Type>(
    tableName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Type[]> {
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildFindGroupQuery(tableName, groupFields, query)
    const [rows] = await this.deps.query(sql, values)
    return rows as Type[]
  }

  async groupCount(
    tableName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    const { sql, values } = await this.sqlBuilderFor(
      tableName
    ).buildGroupCountQuery(tableName, groupFields, query)
    const [rows] = await this.deps.query(sql, values)

    // Transform rows to include _id as an object with group fields
    const result = rows.map((row: any) => {
      const _id = groupFields.reduce((acc, field) => {
        acc[field] = row[field]
        return acc
      }, {} as any)
      return { _id, count: row.count }
    })

    return result
  }

  private _extractEqualityFields(filter: QuerySelection): Record<string, any> {
    const doc: Record<string, any> = {}
    for (const [key, val] of Object.entries(filter)) {
      // Logical operators such as $or are conditions, not fields of the new document
      if (key.startsWith('$')) continue
      if (val !== null && typeof val === 'object' && !Array.isArray(val))
        continue
      doc[key] = val
    }
    return doc
  }

  private filterFields(row: any, fields: Record<string, number>): any {
    const includeMode = Object.values(fields).some((v) => v === 1)
    const excludeMode = Object.values(fields).some((v) => v === 0)

    if (includeMode && excludeMode) {
      throw new Error('Cannot mix include (1) and exclude (0) in fields option')
    }

    const pathsToRemove: string[] = []

    if (includeMode) {
      // Convert include mode to exclude mode
      this.collectPathsToRemove(row, '', fields, pathsToRemove)
    } else {
      // Exclude mode: collect paths to remove
      for (const [path, exclude] of Object.entries(fields)) {
        if (exclude === 0) {
          pathsToRemove.push(path)
        }
      }
    }

    // Remove paths
    for (const path of pathsToRemove) {
      ObjectPathAccessor.unsetPath(path, row)
    }

    return row
  }

  private collectPathsToRemove(
    obj: any,
    currentPath: string,
    fields: Record<string, number>,
    pathsToRemove: string[]
  ): void {
    if (typeof obj !== 'object' || obj === null) {
      return
    }

    for (const key in obj) {
      const newPath = currentPath ? `${currentPath}.${key}` : key
      if (fields[newPath] !== 1) {
        pathsToRemove.push(newPath)
      } else if (typeof obj[key] === 'object') {
        this.collectPathsToRemove(obj[key], newPath, fields, pathsToRemove)
      }
    }
  }
}
