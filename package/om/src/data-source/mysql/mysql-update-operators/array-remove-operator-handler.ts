// cspell:ignore ARRAYAGG elem
import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import { sanitizeJsonPathKey, stripWhitespace } from '../mysql-sql-utils'
import { UpdateOperatorHandler, UpdateOperatorResult } from './types'

/**
 * Handles the operators that remove array elements: $pop, $pull and $pullAll.
 */
export class ArrayRemoveOperatorHandler implements UpdateOperatorHandler {
  handle(operator: string, value: unknown): UpdateOperatorResult {
    if (operator === '$pop') return this.pop(value as object)
    if (operator === '$pull') return this.pull(value as object)
    return this.pullAll(value as object)
  }

  private pop(value: object): UpdateOperatorResult {
    const clauses = Object.entries(value).map(([field, direction]) => {
      if (direction !== 1 && direction !== -1) {
        throw new Error(
          `$pop value for field "${field}" must be 1 (remove last) or -1 (remove first).`
        )
      }
      const path = `'$.${sanitizeJsonPathKey(field)}'`
      const len = `JSON_LENGTH(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, ${path}))`
      const removeExpr =
        direction === 1
          ? stripWhitespace(`
              JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME},
                CONCAT('$.${sanitizeJsonPathKey(field)}[', ${len} - 1, ']'))
            `)
          : stripWhitespace(`
              JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME}, '$.${sanitizeJsonPathKey(field)}[0]')
            `)
      return stripWhitespace(`
        ${JSON_DOCUMENT_COLUMN_NAME} =
          IF(${len} > 0, ${removeExpr}, ${JSON_DOCUMENT_COLUMN_NAME})
      `)
    })
    return { clauses, params: [] }
  }

  private pull(value: object): UpdateOperatorResult {
    const clauses: string[] = []
    const params: any[] = []
    for (const [field, matchValue] of Object.entries(value)) {
      if (
        typeof matchValue === 'object' &&
        matchValue !== null &&
        !Array.isArray(matchValue)
      ) {
        throw new Error(
          `$pull with a query predicate is not supported for field "${field}". ` +
            `Only scalar values are supported.`
        )
      }
      clauses.push(
        this.filterArray(field, 'NOT JSON_CONTAINS(elem, CAST(? AS JSON))')
      )
      params.push(JSON.stringify(matchValue))
    }
    return { clauses, params }
  }

  private pullAll(value: object): UpdateOperatorResult {
    const clauses: string[] = []
    const params: any[] = []
    for (const [field, matchValues] of Object.entries(value)) {
      if (!Array.isArray(matchValues)) {
        throw new Error(`$pullAll value for field "${field}" must be an array.`)
      }
      clauses.push(
        this.filterArray(field, 'NOT (elem MEMBER OF (CAST(? AS JSON)))')
      )
      params.push(JSON.stringify(matchValues))
    }
    return { clauses, params }
  }

  // Rewrites an array field keeping only the elements that satisfy the condition
  private filterArray(field: string, keepCondition: string): string {
    const path = `'$.${sanitizeJsonPathKey(field)}'`
    const currentArray = `COALESCE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, ${path}), JSON_ARRAY())`
    return stripWhitespace(`
      ${JSON_DOCUMENT_COLUMN_NAME} =
        JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${path},
          COALESCE((
            SELECT JSON_ARRAYAGG(elem)
            FROM JSON_TABLE(${currentArray}, '$[*]' COLUMNS(elem JSON PATH '$')) t
            WHERE ${keepCondition}
          ), JSON_ARRAY()))
    `)
  }
}
