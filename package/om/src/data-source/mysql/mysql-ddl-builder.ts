// cspell:ignore IFNULL
import { TypeHintValue } from '../interface'
import {
  JSON_DOCUMENT_COLUMN_NAME,
  GENERATED_COLUMN_PREFIX,
} from './mysql-constants'
import {
  sanitizeIdentifier,
  stripWhitespace,
  jsonValue,
  jsonExtract,
  jsonUnquote,
  left,
  strToDate,
} from './mysql-sql-utils'

const DATE_COLUMN_TYPE = 'DATETIME(3)'

/**
 * DDL (Data Definition Language) operations for MySQL
 * Handles CREATE/DROP operations for tables, columns, and indexes
 */
export class MysqlDdlBuilder {
  /**
   * Builds CREATE TABLE SQL
   */
  buildCreateTableQuery(
    tableName: string,
    idProp: string,
    idSize: number
  ): string {
    return stripWhitespace(`
      CREATE TABLE ${sanitizeIdentifier(tableName, true)}
        (
          ${GENERATED_COLUMN_PREFIX + idProp} CHAR(${idSize})
          CHARACTER SET ascii COLLATE ascii_bin GENERATED ALWAYS
          AS (${jsonUnquote(
            jsonExtract(JSON_DOCUMENT_COLUMN_NAME, `'$.${idProp}'`)
          )}) STORED PRIMARY KEY,
          ${JSON_DOCUMENT_COLUMN_NAME} JSON
        )
    `)
  }

  /**
   * Builds DROP TABLE SQL
   */
  buildDropTableQuery(tableName: string): string {
    return `DROP TABLE IF EXISTS ${sanitizeIdentifier(tableName, true)}`
  }

  /**
   * Builds query to check if a column exists
   */
  buildColumnExistsQuery(): string {
    return stripWhitespace(`
      SELECT COUNT(*) as count
      FROM information_schema.COLUMNS
      WHERE
        TABLE_NAME = ?
        AND COLUMN_NAME = ?
        AND TABLE_SCHEMA = DATABASE()
    `)
  }

  /**
   * Builds query to get the type of a column
   */
  buildColumnTypeQuery(): string {
    return stripWhitespace(`
      SELECT DATA_TYPE as dataType, DATETIME_PRECISION as datetimePrecision
      FROM information_schema.COLUMNS
      WHERE
        TABLE_NAME = ?
        AND COLUMN_NAME = ?
        AND TABLE_SCHEMA = DATABASE()
    `)
  }

  /**
   * Builds query to check if an index exists
   */
  buildIndexExistsQuery(): string {
    return stripWhitespace(`
      SELECT COUNT(*) as count
      FROM information_schema.STATISTICS
      WHERE
        TABLE_NAME = ?
        AND INDEX_NAME = ?
        AND TABLE_SCHEMA = DATABASE()
    `)
  }

  /**
   * Builds query to check if a table exists
   */
  buildTableExistsQuery(): string {
    return stripWhitespace(`
      SELECT COUNT(*) as count
      FROM information_schema.TABLES
      WHERE TABLE_NAME = ?
      AND TABLE_SCHEMA = DATABASE()
    `)
  }

  /**
   * The value of a `datetime` or `timestamp` column: the ISO date to the millisecond. The pattern
   * drops the zone, which CAST would otherwise apply. A value it does not match is cast as it is,
   * so that junk still fails the write.
   */
  private dateTimeExpression(value: string): string {
    const pattern =
      '^[0-9]{4}-[0-9]{2}-[0-9]{2}' +
      '([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,3})?)?)?'
    return `CAST(IFNULL(REGEXP_SUBSTR(${value}, '${pattern}'), ${value}) AS ${DATE_COLUMN_TYPE})`
  }

  /**
   * Builds query for the generated date columns that do not hold milliseconds
   */
  buildOldDateColumnsQuery(tableName?: string): string {
    return stripWhitespace(`
      SELECT TABLE_NAME as tableName, COLUMN_NAME as columnName,
        GENERATION_EXPRESSION as expression
      FROM information_schema.COLUMNS
      WHERE
        TABLE_SCHEMA = DATABASE()
        AND GENERATION_EXPRESSION != ''
        AND DATA_TYPE IN ('datetime', 'timestamp')
        AND NOT (DATA_TYPE = 'datetime' AND DATETIME_PRECISION = 3)
        ${tableName ? 'AND TABLE_NAME = ?' : ''}
      ORDER BY TABLE_NAME, ORDINAL_POSITION
    `)
  }

  /**
   * Builds one ALTER TABLE that redefines date columns, keeping the indexes on them
   */
  buildUpgradeDateColumnsQuery(
    tableName: string,
    columns: Array<{ columnName: string; field: string }>
  ): string {
    const changes = columns.map(({ columnName, field }) => {
      const value = jsonValue(JSON_DOCUMENT_COLUMN_NAME, `'$.${field}'`)
      return `MODIFY COLUMN ${sanitizeIdentifier(columnName, true)}
        ${DATE_COLUMN_TYPE} GENERATED ALWAYS
        AS (${this.dateTimeExpression(value)}) STORED`
    })
    return stripWhitespace(
      `ALTER TABLE ${sanitizeIdentifier(tableName, true)} ${changes.join(', ')}`
    )
  }

  /**
   * Builds ADD COLUMN SQL for generated columns
   */
  buildCreateColumnQuery(
    tableName: string,
    columnName: string,
    field: string,
    size: number,
    collation: string,
    typeHint?: TypeHintValue,
    lowercase?: boolean
  ): string {
    let columnType: string
    let extractFunction: string

    const jsonValueFunc = jsonValue(JSON_DOCUMENT_COLUMN_NAME, `'$.${field}'`)

    switch (typeHint) {
      case 'int':
        columnType = 'INT'
        extractFunction = jsonValueFunc
        break
      case 'bigint':
        columnType = 'BIGINT'
        extractFunction = jsonValueFunc
        break
      case 'bigintUnsigned':
        columnType = 'BIGINT UNSIGNED'
        extractFunction = jsonValueFunc
        break
      case 'decimal':
        columnType = 'DECIMAL(14,2)'
        extractFunction = jsonValueFunc
        break
      case 'date':
        columnType = 'DATE'
        extractFunction = strToDate(left(jsonValueFunc, 10), '%Y-%m-%d')
        break
      case 'datetime':
      case 'timestamp':
        columnType = DATE_COLUMN_TYPE
        extractFunction = this.dateTimeExpression(jsonValueFunc)
        break
      case 'char':
        columnType = `CHAR(${size}) ${collation}`
        extractFunction = jsonValueFunc
        break
      case 'string':
      default:
        columnType = `VARCHAR(${size}) ${collation}`
        extractFunction = jsonValueFunc
    }

    if (lowercase) {
      extractFunction = `LOWER(${extractFunction})`
    }

    return stripWhitespace(`
      ALTER TABLE ${sanitizeIdentifier(tableName, true)}
        ADD COLUMN ${sanitizeIdentifier(columnName, true)}
        ${columnType} GENERATED ALWAYS
        AS (${extractFunction}) STORED
    `)
  }

  /**
   * Builds CREATE INDEX SQL
   */
  buildCreateIndexQuery(
    tableName: string,
    indexName: string,
    columnsSql: string,
    isUnique: boolean
  ): string {
    return stripWhitespace(`
      CREATE ${isUnique ? 'UNIQUE ' : ''}INDEX ${sanitizeIdentifier(indexName, true)}
      ON ${sanitizeIdentifier(tableName, true)} (${columnsSql})
    `)
  }

  /**
   * Builds DROP INDEX SQL
   */
  buildDropIndexQuery(tableName: string, indexName: string): string {
    return stripWhitespace(`
      DROP INDEX ${sanitizeIdentifier(indexName, true)}
      ON ${sanitizeIdentifier(tableName, true)}
    `)
  }

  /**
   * Builds query to get all indexes for a table
   */
  buildGetIndexesQuery(): string {
    return stripWhitespace(`
      SELECT INDEX_NAME
      FROM information_schema.STATISTICS
      WHERE
        TABLE_NAME = ?
        AND INDEX_NAME != 'PRIMARY'
        AND TABLE_SCHEMA = DATABASE()
    `)
  }
}
