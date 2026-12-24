import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import { MysqlJsonPath } from '../mysql-json-path'
import { stripWhitespace } from '../mysql-sql-utils'
import { UpdateOperatorHandler, UpdateOperatorResult } from './types'

/**
 * Handles the operators that remove, increment or rename a field: $unset, $inc and $rename.
 */
export class FieldOperatorHandler implements UpdateOperatorHandler {
  handle(operator: string, value: unknown): UpdateOperatorResult {
    if (operator === '$unset') return this.unset(value as object)
    if (operator === '$inc') return this.inc(value as object)
    return this.rename(value as Record<string, string>)
  }

  private unset(value: object): UpdateOperatorResult {
    const clauses = Object.keys(value).map((field) => {
      const path = new MysqlJsonPath(field)
      const remove = `JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME}, ${path.sql})`
      const isArrayElement = path.isArrayElement()
      // MongoDB leaves a null in an array element's place, so later elements keep their index
      const expr = isArrayElement
        ? `IF(${isArrayElement}, JSON_REPLACE(${JSON_DOCUMENT_COLUMN_NAME}, ${path.sql}, NULL), ${remove})`
        : remove
      return `${JSON_DOCUMENT_COLUMN_NAME} = ${expr}`
    })
    return { clauses, params: [] }
  }

  private inc(value: object): UpdateOperatorResult {
    const clauses: string[] = []
    const params: any[] = []
    for (const [field, increment] of Object.entries(value)) {
      const path = new MysqlJsonPath(field)
      // JSON_UNQUOTE(JSON_EXTRACT(...)) (the ->> operator) turns a stored JSON null
      // into the literal text 'null' rather than SQL NULL, so COALESCE(...,0) leaves
      // it untouched and the arithmetic below fails with "Truncated incorrect DOUBLE
      // value: 'null'". Checking JSON_TYPE instead treats anything that isn't
      // actually numeric (missing path, JSON null, or a stray non-numeric string) as 0.
      const currentValue = path.extract()
      const write = stripWhitespace(`
        JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${path.sql},
          (CASE WHEN JSON_TYPE(${currentValue}) IN ('INTEGER', 'DOUBLE', 'DECIMAL')
            THEN ${currentValue} + 0 ELSE 0 END) + ?)
      `)
      clauses.push(`${JSON_DOCUMENT_COLUMN_NAME} = ${path.guardWrite(write)}`)
      params.push(increment)
    }
    return { clauses, params }
  }

  private rename(value: Record<string, string>): UpdateOperatorResult {
    const clauses = Object.entries(value).map(([oldField, newField]) => {
      const oldPath = new MysqlJsonPath(oldField)
      const newPath = new MysqlJsonPath(newField)
      const exists = `JSON_CONTAINS_PATH(${JSON_DOCUMENT_COLUMN_NAME}, 'one', ${oldPath.sql})`
      const move = stripWhitespace(`
        IF(
          ${exists},
          JSON_REMOVE(
            JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${newPath.sql}, ${oldPath.extract()}),
            ${oldPath.sql}),
          ${JSON_DOCUMENT_COLUMN_NAME})
      `)
      return `${JSON_DOCUMENT_COLUMN_NAME} = ${this.rejectArrays(oldPath, newPath, exists, move)}`
    })
    return { clauses, params: [] }
  }

  // MongoDB refuses to rename out of or into an array element. Only the row knows whether a path
  // meets an array, and SQL has no way to raise an error there, so this passes the reason to
  // UUID_TO_BIN, which fails and quotes it. NULL, for every other row, passes through.
  private rejectArrays(
    oldPath: MysqlJsonPath,
    newPath: MysqlJsonPath,
    exists: string,
    move: string
  ): string {
    const source = oldPath.traversesArray()
    const target = newPath.traversesArray()
    const tests = [source, target && `(${exists} AND (${target}))`].filter(
      Boolean
    )
    if (!tests.length) return move
    const reason = `IF(${tests.join(' OR ')}, 'cannot $rename through an array', NULL)`
    return `IF(UUID_TO_BIN(${reason}) IS NULL, ${move}, ${JSON_DOCUMENT_COLUMN_NAME})`
  }
}
