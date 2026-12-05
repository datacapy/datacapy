import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import { sanitizeJsonPathKey, stripWhitespace } from '../mysql-sql-utils'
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
    const clauses = Object.keys(value).map((field) =>
      stripWhitespace(`
        ${JSON_DOCUMENT_COLUMN_NAME} =
          JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME}, '$.${sanitizeJsonPathKey(field)}')
      `)
    )
    return { clauses, params: [] }
  }

  private inc(value: object): UpdateOperatorResult {
    const clauses: string[] = []
    const params: any[] = []
    for (const [field, increment] of Object.entries(value)) {
      const path = `'$.${sanitizeJsonPathKey(field)}'`
      // JSON_UNQUOTE(JSON_EXTRACT(...)) (the ->> operator) turns a stored JSON null
      // into the literal text 'null' rather than SQL NULL, so COALESCE(...,0) leaves
      // it untouched and the arithmetic below fails with "Truncated incorrect DOUBLE
      // value: 'null'". Checking JSON_TYPE instead treats anything that isn't
      // actually numeric (missing path, JSON null, or a stray non-numeric string) as 0.
      const currentValue = `JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, ${path})`
      clauses.push(
        stripWhitespace(`
          ${JSON_DOCUMENT_COLUMN_NAME} =
           JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${path},
            (CASE WHEN JSON_TYPE(${currentValue}) IN ('INTEGER', 'DOUBLE', 'DECIMAL')
              THEN ${currentValue} + 0 ELSE 0 END) + ?)
        `)
      )
      params.push(increment)
    }
    return { clauses, params }
  }

  private rename(value: Record<string, string>): UpdateOperatorResult {
    const clauses = Object.entries(value).map(([oldField, newField]) => {
      const oldPath = `'$.${sanitizeJsonPathKey(oldField)}'`
      const newPath = `'$.${sanitizeJsonPathKey(newField)}'`
      return stripWhitespace(`
        ${JSON_DOCUMENT_COLUMN_NAME} =
          IF(
            JSON_CONTAINS_PATH(${JSON_DOCUMENT_COLUMN_NAME}, 'one', ${oldPath}),
            JSON_REMOVE(
              JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${newPath},
                JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, ${oldPath})),
              ${oldPath}),
            ${JSON_DOCUMENT_COLUMN_NAME})
      `)
    })
    return { clauses, params: [] }
  }
}
