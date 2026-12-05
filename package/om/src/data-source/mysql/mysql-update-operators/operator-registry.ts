import { UpdateOperatorHandler } from './types'
import { SetOperatorHandler } from './set-operator-handler'
import { FieldOperatorHandler } from './field-operator-handler'
import { ArrayAddOperatorHandler } from './array-add-operator-handler'
import { ArrayRemoveOperatorHandler } from './array-remove-operator-handler'

/**
 * Registry for update operator handlers.
 * Maps operator names to their handler instances.
 */
export class UpdateOperatorRegistry {
  private handlers: Map<string, UpdateOperatorHandler>

  constructor() {
    const set = new SetOperatorHandler()
    const field = new FieldOperatorHandler()
    const arrayAdd = new ArrayAddOperatorHandler()
    const arrayRemove = new ArrayRemoveOperatorHandler()

    // The order here is the order operators are listed in the unsupported operator error
    this.handlers = new Map<string, UpdateOperatorHandler>([
      ['$set', set],
      ['$setOnInsert', set],
      ['$unset', field],
      ['$inc', field],
      ['$push', arrayAdd],
      ['$addToSet', arrayAdd],
      ['$pop', arrayRemove],
      ['$pull', arrayRemove],
      ['$pullAll', arrayRemove],
      ['$rename', field],
    ])
  }

  getHandler(operator: string): UpdateOperatorHandler | undefined {
    return this.handlers.get(operator)
  }

  getSupportedOperators(): string[] {
    return [...this.handlers.keys()]
  }
}
