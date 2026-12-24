import type { MysqlJsonPath } from '../mysql-json-path'
import { OperatorHandler, OperatorContext, OperatorResult } from './types'

/**
 * Handler for comparison operators: $eq, $ne, $gt, $gte, $lt, $lte
 */
export class ComparisonOperatorHandler implements OperatorHandler {
  readonly operators = ['$eq', '$ne', '$gt', '$gte', '$lt', '$lte']

  private readonly sqlOperatorMap: Record<string, string> = {
    $eq: '=',
    $ne: '!=',
    $gt: '>',
    $gte: '>=',
    $lt: '<',
    $lte: '<=',
  }

  async handle(
    operator: string,
    key: string,
    operand: any,
    context: OperatorContext
  ): Promise<OperatorResult> {
    const path = context.jsonPath(key)

    // Handle null values specially for $eq and $ne
    if (operand === null) {
      return this.handleNullComparison(operator, path)
    }

    // Handle boolean values specially for $eq and $ne
    if (typeof operand === 'boolean') {
      return this.handleBooleanComparison(operator, path, operand)
    }

    return context.buildComparison(key, this.sqlOperatorMap[operator], operand)
  }

  private handleNullComparison(
    operator: string,
    path: MysqlJsonPath
  ): OperatorResult {
    // Use JSON_TYPE to check for NULL because ->> returns string "null" not SQL NULL
    const jsonTypeCheck = `JSON_TYPE(${path.extract()})`

    if (operator === '$eq') {
      return { condition: `${jsonTypeCheck} = 'NULL'`, params: [] }
    } else if (operator === '$ne') {
      return { condition: `${jsonTypeCheck} != 'NULL'`, params: [] }
    }

    throw new Error(`Operator ${operator} not supported with null values`)
  }

  private handleBooleanComparison(
    operator: string,
    path: MysqlJsonPath,
    operand: boolean
  ): OperatorResult {
    // Handle boolean values - use JSON_EXTRACT to compare as JSON boolean
    const jsonExtract = path.extract()
    const sqlOperator = operator === '$eq' ? '=' : '!='

    return {
      condition: `${jsonExtract} ${sqlOperator} ?`,
      params: [operand],
    }
  }
}
