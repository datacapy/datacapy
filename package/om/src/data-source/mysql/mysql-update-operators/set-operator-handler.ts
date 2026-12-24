import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import { MysqlJsonPath } from '../mysql-json-path'
import { stripWhitespace } from '../mysql-sql-utils'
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
      const path = new MysqlJsonPath(field)
      let placeholder = '?'
      if (typeof fieldValue === 'object' && fieldValue !== null) {
        placeholder = 'CAST(? AS JSON)'
        params.push(JSON.stringify(fieldValue))
      } else if (fieldValue === null) {
        // Inject NULL directly to avoid string conversion
        placeholder = 'NULL'
      } else {
        params.push(fieldValue)
      }
      const write = `JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${path.sql}, ${placeholder})`
      clauses.push(`${JSON_DOCUMENT_COLUMN_NAME} = ${path.guardWrite(write)}`)
    }

    return { clauses, params }
  }
}
