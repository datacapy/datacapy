import { IndexSpec, IndexOptions } from '../interface'
import {
  GENERATED_COLUMN_PREFIX,
  GENERATED_COLUMN_LOWERCASE_SUFFIX,
  JDOC_ID_PROP,
  JDOC_ID_SIZE,
  COLUMN_SIZE_DEFAULT,
} from './mysql-constants'
import { MysqlSqlBuilder } from './mysql-sql-builder'

// tableExists, columnExists, indexExists and createTable point at the datasource's own methods,
// which delegate here. Calls between them go that way so an override of the datasource method
// still applies.
export interface MysqlSchemaManagerDeps {
  query(sql: string, values?: any[]): Promise<any>
  tableExists(tableName: string): Promise<boolean>
  columnExists(tableName: string, columnName: string): Promise<boolean>
  indexExists(tableName: string, indexName: string): Promise<boolean>
  createTable(tableName: string): Promise<void>
  sqlBuilder: MysqlSqlBuilder
}

// Table, column and index existence checks (with their caches) and the DDL that creates them
export class MysqlSchemaManager {
  private columnExistsCache: Map<string, boolean> = new Map()
  private preciseDateColumnCache: Map<string, boolean> = new Map()
  private indexExistsCache: Map<string, boolean> = new Map()
  private tableExistsCache: Map<string, boolean> = new Map()

  constructor(private deps: MysqlSchemaManagerDeps) {}

  clearCaches(): void {
    this.columnExistsCache.clear()
    this.preciseDateColumnCache.clear()
    this.indexExistsCache.clear()
    this.tableExistsCache.clear()
  }

  formatNestedColumnName(field: string): string {
    return field.replace(/\./g, '_')
  }

  async columnExists(tableName: string, columnName: string): Promise<boolean> {
    const cacheKey = `${tableName}.${columnName}`
    if (this.columnExistsCache.has(cacheKey)) {
      return this.columnExistsCache.get(cacheKey)!
    }
    const query = this.deps.sqlBuilder.buildColumnExistsQuery()
    const [rows] = await this.deps.query(query, [tableName, columnName])
    const exists = rows[0].count > 0
    if (exists) this.columnExistsCache.set(cacheKey, exists)
    return exists
  }

  async isPreciseDateColumn(
    tableName: string,
    columnName: string
  ): Promise<boolean> {
    const cacheKey = `${tableName}.${columnName}`
    const cached = this.preciseDateColumnCache.get(cacheKey)
    if (cached !== undefined) return cached

    const query = this.deps.sqlBuilder.buildColumnTypeQuery()
    const [rows] = await this.deps.query(query, [tableName, columnName])
    if (!rows[0]) return false

    const { dataType, datetimePrecision } = rows[0]
    const precise = dataType === 'datetime' && datetimePrecision === 3
    // A whole-second date column can be rebuilt while this process runs, so that answer is asked
    // for again. Nothing else turns into a millisecond column.
    if (precise || (dataType !== 'datetime' && dataType !== 'timestamp')) {
      this.preciseDateColumnCache.set(cacheKey, precise)
    }
    return precise
  }

  async upgradeDateColumns(tableName?: string): Promise<number> {
    const query = this.deps.sqlBuilder.buildOldDateColumnsQuery(tableName)
    const [rows] = await this.deps.query(query, tableName ? [tableName] : [])

    const tables = new Map<
      string,
      Array<{ columnName: string; field: string }>
    >()
    for (const { tableName: table, columnName, expression } of rows) {
      // The column name cannot tell `a.b` from `a_b`, so take the path from the definition
      const field = /\$\.([A-Za-z0-9_."]+?)\\?'/.exec(expression)?.[1]
      if (!field) {
        throw new Error(
          `Cannot tell which field column ${table}.${columnName} holds: ${expression}`
        )
      }
      tables.set(table, [...(tables.get(table) ?? []), { columnName, field }])
    }

    for (const [table, columns] of tables) {
      await this.deps.query(
        this.deps.sqlBuilder.buildUpgradeDateColumnsQuery(table, columns)
      )
    }
    return rows.length
  }

  async indexExists(tableName: string, indexName: string): Promise<boolean> {
    const cacheKey = `${tableName}.${indexName}`
    if (this.indexExistsCache.has(cacheKey)) {
      return true
    }

    const query = this.deps.sqlBuilder.buildIndexExistsQuery()
    const [rows] = await this.deps.query(query, [tableName, indexName])
    const exists = rows[0].count > 0
    if (exists) this.indexExistsCache.set(cacheKey, exists)
    return exists
  }

  async createIndex(
    tableName: string,
    indexSpec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    if (!(await this.deps.tableExists(tableName))) {
      await this.deps.createTable(tableName)
    }

    const sanitizedTableName =
      this.deps.sqlBuilder.sanitizeIdentifier(tableName)
    let indexName = options?.name || 'index_' + Date.now()

    if (typeof indexSpec === 'string') {
      indexSpec = { [indexSpec]: -1 }
    }

    let columns = {}
    for (const [field, order] of Object.entries(indexSpec)) {
      const formattedField = this.formatNestedColumnName(field)
      const sanitizedField =
        this.deps.sqlBuilder.sanitizeIdentifier(formattedField)
      const suffix = options?.lowercase ? GENERATED_COLUMN_LOWERCASE_SUFFIX : ''
      const generatedColumnName =
        GENERATED_COLUMN_PREFIX + sanitizedField + suffix

      columns[generatedColumnName] = order

      if (
        !(await this.deps.columnExists(sanitizedTableName, generatedColumnName))
      ) {
        const explicitTypeHint =
          typeof options?.typeHint === 'object'
            ? options.typeHint[field]
            : options?.typeHint
        // Fields ending in "id" default to the internal generated-id sizing, but an
        // explicit typeHint (e.g. for external ids like a Stripe customer id) opts out
        const isIdField = !explicitTypeHint && /id$/i.test(field)
        const size = isIdField ? JDOC_ID_SIZE : COLUMN_SIZE_DEFAULT
        const typeHint = isIdField ? 'char' : explicitTypeHint
        const collation = isIdField
          ? 'CHARACTER SET ascii COLLATE ascii_bin'
          : ''

        const createColumnText = this.deps.sqlBuilder.buildCreateColumnQuery(
          sanitizedTableName,
          generatedColumnName,
          field,
          size,
          collation,
          typeHint,
          options?.lowercase
        )
        await this.deps.query(createColumnText)
      }
    }
    const columnsSql = Object.keys(columns)
      .map((specColumn) => {
        const order = columns[specColumn] === -1 ? 'DESC' : 'ASC'
        return `${specColumn} ${order}`
      })
      .join(', ')

    if (!(await this.deps.indexExists(sanitizedTableName, indexName))) {
      const indexText = this.deps.sqlBuilder.buildCreateIndexQuery(
        sanitizedTableName,
        indexName,
        columnsSql,
        !!options?.unique
      )
      await this.deps.query(indexText)
    }
  }

  async dropIndex(tableName: string, indexName: string): Promise<any> {
    const sql = this.deps.sqlBuilder.buildDropIndexQuery(tableName, indexName)
    await this.deps.query(sql)
  }

  async dropIndexes(tableName: string): Promise<any> {
    const sanitizedTableName =
      this.deps.sqlBuilder.sanitizeIdentifier(tableName)

    const query = this.deps.sqlBuilder.buildGetIndexesQuery()
    const [rows] = await this.deps.query(query, [tableName])

    for (const row of rows) {
      const indexName = row.INDEX_NAME
      const dropIndexQuery = this.deps.sqlBuilder.buildDropIndexQuery(
        sanitizedTableName,
        indexName
      )
      await this.deps.query(dropIndexQuery)
    }
  }

  async tableExists(tableName: string): Promise<boolean> {
    if (this.tableExistsCache.has(tableName)) {
      return this.tableExistsCache.get(tableName)!
    }

    const query = this.deps.sqlBuilder.buildTableExistsQuery()
    const [rows] = await this.deps.query(query, [tableName])
    const exists = rows[0].count > 0
    if (exists) this.tableExistsCache.set(tableName, exists)
    return exists
  }

  async createTable(tableName: string): Promise<void> {
    if (await this.deps.tableExists(tableName)) {
      throw new Error(`Table ${tableName} already exists`)
    }

    const sql = this.deps.sqlBuilder.buildCreateTableQuery(
      tableName,
      JDOC_ID_PROP,
      JDOC_ID_SIZE
    )
    await this.deps.query(sql)

    this.tableExistsCache.set(tableName, true)
  }
}
