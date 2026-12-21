import { QuerySelection } from '../interface'
import { QueryValidator } from '../query-validator'

/**
 * Makes a filter mean the same on MongoDB as on every other datasource before it reaches the
 * driver.
 *
 * The portable `$regex` contract (see docs/query-surface.md) is that a string operand is a
 * literal substring, so untrusted input can never inject regex syntax, and a `RegExp` operand
 * is the explicit opt-in to a real pattern. MongoDB natively treats a string `$regex` as a
 * pattern, so a string operand is converted here to an escaped, unanchored `RegExp`. A sibling
 * `$options` containing `i` makes it case-insensitive; other flags have no meaning for a literal
 * and are dropped, as the MySQL datasource does.
 *
 * The input is never mutated.
 */
export class MongodbFilterNormaliser {
  private queryValidator = new QueryValidator()

  normalise(filter: QuerySelection): QuerySelection
  normalise(filter?: QuerySelection): QuerySelection | undefined
  normalise(filter?: QuerySelection): QuerySelection | undefined {
    this.queryValidator.assertValid(filter)
    return filter === undefined ? undefined : this.walk(filter)
  }

  private walk(value: any): any {
    if (Array.isArray(value)) {
      return value.map((item) => this.walk(item))
    }
    if (!this.isPlainObject(value)) {
      return value
    }

    const result: Record<string, any> = {}
    for (const [key, child] of Object.entries(value)) {
      if (key === '$options' && typeof value.$regex === 'string') {
        // Consumed by the `$regex` conversion below.
        continue
      }
      if (key === '$regex' && typeof child === 'string') {
        const flags =
          typeof value.$options === 'string' && value.$options.includes('i')
            ? 'i'
            : ''
        result[key] = new RegExp(this.escape(child), flags)
        continue
      }
      result[key] = this.walk(child)
    }
    return result
  }

  private isPlainObject(value: unknown): value is Record<string, any> {
    if (value === null || typeof value !== 'object') {
      return false
    }
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  }

  private escape(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
}
