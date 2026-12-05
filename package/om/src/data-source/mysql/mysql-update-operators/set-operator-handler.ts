import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import { sanitizeJsonPathKey, stripWhitespace } from '../mysql-sql-utils'
import { UpdateOperatorHandler, UpdateOperatorResult } from './types'

/**
 * Handles $set and $setOnInsert. $setOnInsert only applies to the document an upsert inserts,
 * so it produces no assignment.
 */
export class SetOperatorHandler implements UpdateOperatorHandler {
  handle(operator: string, value: unknown): UpdateOperatorResult {
    const clauses: string[] = []
    const params: any[] = []
    if (operator === '$setOnInsert') {
      return { clauses, params }
    }

    for (const [field, fieldValue] of Object.entries(value as object)) {
      if (typeof fieldValue === 'object' && fieldValue !== null) {
        // Handle array of primitives
        clauses.push(
          stripWhitespace(`
            ${JSON_DOCUMENT_COLUMN_NAME} =
              JSON_SET(${JSON_DOCUMENT_COLUMN_NAME},
              '$.${sanitizeJsonPathKey(field)}',
              CAST(? AS JSON))
          `)
        )
        params.push(JSON.stringify(fieldValue))
      } else if (fieldValue === null) {
        // Handle null values - inject NULL directly to avoid string conversion
        clauses.push(
          stripWhitespace(`
            ${JSON_DOCUMENT_COLUMN_NAME} =
              JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.${sanitizeJsonPathKey(field)}', NULL)
          `)
        )
      } else {
        // Handle primitive values
        clauses.push(
          stripWhitespace(`
            ${JSON_DOCUMENT_COLUMN_NAME} =
              JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.${sanitizeJsonPathKey(field)}', ?)
          `)
        )
        params.push(fieldValue)
      }
    }

    return { clauses, params }
  }
}
