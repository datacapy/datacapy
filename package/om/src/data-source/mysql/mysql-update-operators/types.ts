/**
 * SET assignments produced by an update operator, with their parameters in placeholder order.
 */
export interface UpdateOperatorResult {
  clauses: string[]
  params: any[]
}

/**
 * Handler for one or more update operators ($set, $inc, $push, etc.)
 */
export interface UpdateOperatorHandler {
  /**
   * Builds the SET assignments for an operator
   * @param operator The operator name (e.g., '$set', '$push')
   * @param value The operator's value: an object keyed by field
   */
  handle(operator: string, value: unknown): UpdateOperatorResult
}
