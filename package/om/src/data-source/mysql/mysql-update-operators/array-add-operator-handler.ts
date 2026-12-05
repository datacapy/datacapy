import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import { sanitizeJsonPathKey, stripWhitespace } from '../mysql-sql-utils'
import { UpdateOperatorHandler, UpdateOperatorResult } from './types'

/**
 * Handles the operators that add array elements: $push and $addToSet, each with $each.
 */
export class ArrayAddOperatorHandler implements UpdateOperatorHandler {
  handle(operator: string, value: unknown): UpdateOperatorResult {
    const clauses: string[] = []
    const params: any[] = []
    for (const [field, fieldValue] of Object.entries(value as object)) {
      const path = `'$.${sanitizeJsonPathKey(field)}'`
      const currentArray = `COALESCE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, ${path}), JSON_ARRAY())`
      const items = this.toItems(fieldValue)
      const expr =
        operator === '$push'
          ? this.push(currentArray, items, params)
          : this.addToSet(currentArray, items, params)
      clauses.push(
        stripWhitespace(`
          ${JSON_DOCUMENT_COLUMN_NAME} =
            JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, ${path}, ${expr})
        `)
      )
    }
    return { clauses, params }
  }

  private toItems(fieldValue: any): any[] {
    const isEach =
      typeof fieldValue === 'object' &&
      fieldValue !== null &&
      !Array.isArray(fieldValue) &&
      '$each' in fieldValue
    return isEach ? fieldValue.$each : [fieldValue]
  }

  private isObject(item: unknown): boolean {
    return typeof item === 'object' && item !== null
  }

  private push(currentArray: string, items: any[], params: any[]): string {
    const appendArgs = items
      .map((item) => `'$', ${this.isObject(item) ? 'CAST(? AS JSON)' : '?'}`)
      .join(', ')
    for (const item of items) {
      params.push(this.isObject(item) ? JSON.stringify(item) : item)
    }
    return `JSON_ARRAY_APPEND(${currentArray}, ${appendArgs})`
  }

  private addToSet(currentArray: string, items: any[], params: any[]): string {
    // Build nested IF expressions: each element only appended when not already contained
    // innermost starts with currentArray and wraps outward
    let expr = currentArray
    for (const item of items) {
      // JSON_CONTAINS check param is always JSON-encoded; append uses CAST for objects
      const appendPlaceholder = this.isObject(item) ? `CAST(? AS JSON)` : `?`
      expr = stripWhitespace(`
        IF(
          JSON_CONTAINS(${currentArray}, CAST(? AS JSON)),
          ${currentArray},
          JSON_ARRAY_APPEND(${expr}, '$', ${appendPlaceholder})
        )
      `)
      params.push(JSON.stringify(item))
      params.push(this.isObject(item) ? JSON.stringify(item) : item)
    }
    return expr
  }
}
