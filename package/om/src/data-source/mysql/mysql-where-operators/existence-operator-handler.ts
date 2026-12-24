import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'
import type { MysqlJsonPath } from '../mysql-json-path'
import { validateJsonType } from '../mysql-sql-utils'
import { OperatorHandler, OperatorContext, OperatorResult } from './types'

/**
 * Handler for existence and type checking operators: $exists, $type
 */
export class ExistenceOperatorHandler implements OperatorHandler {
  readonly operators = ['$exists', '$type']

  async handle(
    operator: string,
    key: string,
    operand: any,
    context: OperatorContext
  ): Promise<OperatorResult> {
    const path = context.jsonPath(key)

    if (operator === '$exists') {
      return this.handleExists(path, operand)
    }

    return this.handleType(path, operand)
  }

  private handleExists(path: MysqlJsonPath, operand: any): OperatorResult {
    if (typeof operand !== 'boolean') {
      throw new Error('Operand for $exists must be a boolean')
    }

    const containsPath = `JSON_CONTAINS_PATH(${JSON_DOCUMENT_COLUMN_NAME}, 'one', ${path.sql})`

    return {
      condition: operand ? containsPath : `NOT ${containsPath}`,
      params: [],
    }
  }

  private handleType(path: MysqlJsonPath, operand: any): OperatorResult {
    if (typeof operand !== 'string') {
      throw new Error('Operand for $type must be a string')
    }

    // Map MongoDB type names to MySQL JSON_TYPE values
    const typeMap: Record<string, string> = {
      date: 'DATETIME',
      string: 'STRING',
      number: 'INTEGER',
      double: 'DOUBLE',
      bool: 'BOOLEAN',
      boolean: 'BOOLEAN',
      array: 'ARRAY',
      object: 'OBJECT',
      null: 'NULL',
    }

    const mysqlType = typeMap[operand.toLowerCase()] || operand.toUpperCase()
    // Validate the type to prevent SQL injection
    const sanitizedType = validateJsonType(mysqlType)

    return {
      condition: `JSON_TYPE(${path.extract()}) = '${sanitizedType}'`,
      params: [],
    }
  }
}
