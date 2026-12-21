import {
  QuerySelection,
  QuerySelectionOptions,
  QueryUpdate,
  TypeHintValue,
} from '../interface'

import {
  JSON_DOCUMENT_COLUMN_NAME,
  GENERATED_COLUMN_PREFIX,
} from './mysql-constants'

import {
  convertValue,
  formatNestedColumnName,
  sanitizeIdentifier,
  sanitizeJsonPathKey,
  stripWhitespace,
} from './mysql-sql-utils'

import {
  MysqlWhereBuilder,
  ColumnExistsChecker,
  PreciseDateColumnChecker,
} from './mysql-where-builder'

import { MysqlDdlBuilder } from './mysql-ddl-builder'

import { UpdateOperatorRegistry } from './mysql-update-operators'

/**
 * Main SQL builder class that orchestrates different builder modules
 */
export class MysqlSqlBuilder {
  private whereBuilder = new MysqlWhereBuilder()
  private ddlBuilder = new MysqlDdlBuilder()
  private updateOperatorRegistry = new UpdateOperatorRegistry()
  private preciseDateColumnChecker?: PreciseDateColumnChecker
  private tableName?: string

  setColumnExistsChecker(checker: ColumnExistsChecker, tableName: string) {
    this.whereBuilder.setColumnExistsChecker(checker, tableName)
  }

  setPreciseDateColumnChecker(
    checker: PreciseDateColumnChecker,
    tableName: string
  ) {
    this.preciseDateColumnChecker = checker
    this.tableName = tableName
    this.whereBuilder.setPreciseDateColumnChecker(checker)
  }

  /**
   * The expression to ORDER BY for a field: the JSON value itself (`->`), never the text
   * extraction `->>`, because MySQL compares JSON numbers numerically while the extracted text
   * would sort '60' before '9'.
   *
   * A promoted field's generated column is only used when it is a millisecond DATETIME(3), which
   * holds everything the JSON date does and lets an index serve the sort. Other columns can be
   * narrower than the stored value: `date` keeps the day, `datetime` and `timestamp` columns made by
   * createIndex keep the whole second, and `int` and `decimal` round.
   */
  private async buildSortExpression(field: string): Promise<string> {
    const sanitizedField = sanitizeJsonPathKey(field)
    const column = GENERATED_COLUMN_PREFIX + formatNestedColumnName(field)
    if (
      this.tableName &&
      (await this.preciseDateColumnChecker?.(this.tableName, column))
    ) {
      return `\`${sanitizeIdentifier(column)}\``
    }
    return `${JSON_DOCUMENT_COLUMN_NAME}->'$.${sanitizedField}'`
  }

  async buildSelectQuery(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)
    const sanitizedColumnName = sanitizeIdentifier(
      JSON_DOCUMENT_COLUMN_NAME,
      true
    )

    let whereClause = ''
    const values: any[] = []

    if (query) {
      const { clause, params } = await this.whereBuilder.buildWhereClause(query)
      if (clause) {
        // Check if clause is not empty
        whereClause = `WHERE ${clause}`
        values.push(...params)
      }
    }

    let orderByClause = ''
    if (options?.sort) {
      const sortFields = await Promise.all(
        Object.entries(options.sort).map(
          async ([field, order]) =>
            `${await this.buildSortExpression(field)} ${order === 1 ? 'ASC' : 'DESC'}`
        )
      )
      orderByClause = `ORDER BY ${sortFields.join(', ')}`
    }

    let limitClause = ''
    if (options?.limit || options?.skip) {
      const limit = options.limit ?? Number.MAX_SAFE_INTEGER
      limitClause = `LIMIT ${limit}`
      if (options.skip) {
        limitClause += ` OFFSET ${options.skip}`
      }
    }

    const sql = stripWhitespace(`
      SELECT ${sanitizedColumnName}
      FROM ${sanitizedTableName}
      ${whereClause} ${orderByClause} ${limitClause}
    `)

    return { sql, values }
  }

  buildInsertOneQuery<Type>(tableName: string, object: Type) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)
    const sql = stripWhitespace(`
      INSERT INTO
      ${sanitizedTableName} (${JSON_DOCUMENT_COLUMN_NAME})
      VALUES (CAST(? AS JSON))
    `)
    const values = [JSON.stringify(object)]
    return { sql, values }
  }

  // Builds the two statements needed for an atomic increment-and-read counter. Both must run on
  // the same connection: LAST_INSERT_ID() with no argument returns the session-local value set
  // by the immediately preceding statement, which is what lets the second statement read back
  // this caller's own increment even while other connections are concurrently incrementing the
  // same row. See DataSourceMysql.incrementCounter / MysqlTransactionLease.incrementCounter for
  // the connection-lifetime handling this depends on.
  buildIncrementCounterQuery(
    tableName: string,
    counterName: string
  ): { upsertSql: string; upsertValues: any[]; selectSql: string } {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)
    const sanitizedColumnName = sanitizeIdentifier(
      JSON_DOCUMENT_COLUMN_NAME,
      true
    )
    const upsertSql = stripWhitespace(`
      INSERT INTO ${sanitizedTableName} (${sanitizedColumnName})
      VALUES (JSON_OBJECT('_id', ?, 'seq', LAST_INSERT_ID(1)))
      ON DUPLICATE KEY UPDATE
        ${sanitizedColumnName} = JSON_SET(${sanitizedColumnName}, '$.seq',
          LAST_INSERT_ID(CAST(JSON_EXTRACT(${sanitizedColumnName}, '$.seq') AS UNSIGNED) + 1))
    `)
    const selectSql = 'SELECT LAST_INSERT_ID() AS seq'
    return { upsertSql, upsertValues: [counterName], selectSql }
  }

  async buildUpdateQuery(
    tableName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    limitOne: boolean = false
  ) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)

    const { clause, params: whereParams } =
      await this.whereBuilder.buildWhereClause(querySelect)
    const whereClause = clause ? `WHERE ${clause}` : ''
    const { clause: setClause, params: setParams } =
      this.buildSetClause(queryUpdate)

    if (!setClause) {
      // No operator in queryUpdate produced a SET assignment (e.g. an empty $set, or an
      // update consisting only of $setOnInsert, which is insert-only and never applies here).
      // Emitting UPDATE ... SET WHERE ... would be invalid SQL, so signal "nothing to do".
      return { sql: '', values: [] }
    }

    const sql = stripWhitespace(`
      UPDATE ${sanitizedTableName}
      SET ${setClause}
      ${whereClause}
      ${limitOne ? 'LIMIT 1' : ''}
    `)

    const values = [...setParams, ...whereParams]
    return { sql, values }
  }

  buildSetClause(queryUpdate: QueryUpdate): {
    clause: string
    params: any[]
  } {
    const setClauses: string[] = []
    const params: any[] = []

    for (const [operator, value] of Object.entries(queryUpdate)) {
      const handler = this.updateOperatorRegistry.getHandler(operator)
      if (!handler) {
        throw new Error(
          `Unsupported operator: ${operator}. Supported operators: ${this.updateOperatorRegistry.getSupportedOperators().join(', ')}.`
        )
      }
      const result = handler.handle(operator, value)
      setClauses.push(...result.clauses)
      params.push(...result.params)
    }

    return {
      clause: setClauses.join(', '),
      params,
    }
  }

  async buildDeleteQuery(
    tableName: string,
    query: QuerySelection,
    limitOne: boolean = false
  ) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)

    const { clause: whereClause, params } =
      await this.whereBuilder.buildWhereClause(query)

    const sql = stripWhitespace(`
      DELETE FROM ${sanitizedTableName}
      ${whereClause ? `WHERE ${whereClause}` : ''}
      ${limitOne ? 'LIMIT 1' : ''}
    `)

    return { sql, values: params }
  }

  async buildFindGroupQuery(
    tableName: string,
    groupFields: string[],
    query?: QuerySelection
  ) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)
    const sanitizedGroupFields = groupFields.map((value) =>
      sanitizeIdentifier(value)
    )

    let whereClause = ''
    const values: any[] = []

    if (query) {
      const { clause, params } = await this.whereBuilder.buildWhereClause(query)
      whereClause = clause ? `WHERE ${clause}` : ''
      values.push(...params)
    }

    const groupFieldsStr = sanitizedGroupFields.join(', ')
    const selectFields = sanitizedGroupFields
      .map(
        (field) =>
          `${JSON_DOCUMENT_COLUMN_NAME}->>'$.${sanitizeJsonPathKey(field)}' AS ${field}`
      )
      .join(', ')

    const sql = stripWhitespace(`
      SELECT
        ${selectFields},
        COUNT(*) AS count
      FROM ${sanitizedTableName}
      ${whereClause}
      GROUP BY ${groupFieldsStr}
    `)

    return { sql, values }
  }

  async buildGroupCountQuery(
    tableName: string,
    groupFields: string[],
    query?: QuerySelection
  ) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)
    const sanitizedGroupFields = groupFields.map((value) =>
      sanitizeIdentifier(value)
    )

    let whereClause = ''
    const values: any[] = []

    if (query) {
      const { clause, params } = await this.whereBuilder.buildWhereClause(query)
      if (clause != '') {
        whereClause = clause ? `WHERE ${clause}` : ''
        values.push(...params)
      }
    }

    const groupFieldsStr = sanitizedGroupFields.join(', ')
    const selectFields = sanitizedGroupFields
      .map(
        (field) =>
          `${JSON_DOCUMENT_COLUMN_NAME}->>'$.${sanitizeJsonPathKey(field)}' AS ${field}`
      )
      .join(', ')

    const sql = stripWhitespace(`
      SELECT
        ${selectFields},
        COUNT(*) AS count
      FROM ${sanitizedTableName}
      ${whereClause}
      GROUP BY ${groupFieldsStr}
    `)

    return { sql, values }
  }

  buildInsertManyQuery<Type>(tableName: string, objects: Type[]) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)

    if (objects.length === 0) {
      return { sql: '', values: [] }
    }

    const placeholders = objects.map(() => `(CAST(? AS JSON))`).join(', ')
    const values = objects.map((obj) => JSON.stringify(obj))

    const sql = stripWhitespace(`
      INSERT INTO
        ${sanitizedTableName}
        (${JSON_DOCUMENT_COLUMN_NAME})
        VALUES ${placeholders}
    `)

    return { sql, values }
  }

  async buildCountQuery(tableName: string, query?: QuerySelection) {
    const sanitizedTableName = sanitizeIdentifier(tableName, true)

    let whereClause = ''
    const values: any[] = []

    if (query) {
      const { clause, params } = await this.whereBuilder.buildWhereClause(query)
      whereClause = clause ? `WHERE ${clause}` : ''
      values.push(...params)
    }

    const sql = stripWhitespace(`
      SELECT COUNT(*) as count
      FROM ${sanitizedTableName} ${whereClause}
    `)

    return { sql, values }
  }

  // DDL (Data Definition Language) operations - delegate to DDL builder
  buildCreateTableQuery(
    tableName: string,
    idProp: string,
    idSize: number
  ): string {
    return this.ddlBuilder.buildCreateTableQuery(tableName, idProp, idSize)
  }

  buildDropTableQuery(tableName: string): string {
    return this.ddlBuilder.buildDropTableQuery(tableName)
  }

  buildColumnExistsQuery(): string {
    return this.ddlBuilder.buildColumnExistsQuery()
  }

  buildOldDateColumnsQuery(tableName?: string): string {
    return this.ddlBuilder.buildOldDateColumnsQuery(tableName)
  }

  buildUpgradeDateColumnsQuery(
    tableName: string,
    columns: Array<{ columnName: string; field: string }>
  ): string {
    return this.ddlBuilder.buildUpgradeDateColumnsQuery(tableName, columns)
  }

  buildColumnTypeQuery(): string {
    return this.ddlBuilder.buildColumnTypeQuery()
  }

  buildIndexExistsQuery(): string {
    return this.ddlBuilder.buildIndexExistsQuery()
  }

  buildTableExistsQuery(): string {
    return this.ddlBuilder.buildTableExistsQuery()
  }

  buildCreateColumnQuery(
    tableName: string,
    columnName: string,
    field: string,
    size: number,
    collation: string,
    typeHint?: TypeHintValue,
    lowercase?: boolean
  ): string {
    return this.ddlBuilder.buildCreateColumnQuery(
      tableName,
      columnName,
      field,
      size,
      collation,
      typeHint,
      lowercase
    )
  }

  buildCreateIndexQuery(
    tableName: string,
    indexName: string,
    columnsSql: string,
    isUnique: boolean
  ): string {
    return this.ddlBuilder.buildCreateIndexQuery(
      tableName,
      indexName,
      columnsSql,
      isUnique
    )
  }

  buildDropIndexQuery(tableName: string, indexName: string): string {
    return this.ddlBuilder.buildDropIndexQuery(tableName, indexName)
  }

  buildGetIndexesQuery(): string {
    return this.ddlBuilder.buildGetIndexesQuery()
  }

  // Expose WHERE clause building for tests and direct usage
  async buildWhereClause(query: QuerySelection): Promise<{
    clause: string
    params: any[]
  }> {
    return this.whereBuilder.buildWhereClause(query)
  }

  // Backward compatibility - expose utility functions
  dateToMysqlString(date: Date): string {
    return convertValue(date)
  }

  stripWhitespace(sql: string): string {
    return stripWhitespace(sql)
  }

  sanitizeIdentifier(identifier: string, quote = false): string {
    return sanitizeIdentifier(identifier, quote)
  }

  quoteIdentifier(identifier: string): string {
    return '`' + identifier + '`'
  }

  jsonExtract(doc: string, path: string): string {
    return `JSON_EXTRACT(${doc}, ${path})`
  }

  jsonUnquote(sql: string): string {
    return `JSON_UNQUOTE(${sql})`
  }

  left(sql: string, length: number): string {
    return `LEFT(${sql}, ${length})`
  }

  strTodate(date: string, format: string): string {
    return `STR_TO_DATE(${date}, '${format}')`
  }

  // Expose convert method for tests
  private convert(value: any): any {
    return convertValue(value)
  }
}
