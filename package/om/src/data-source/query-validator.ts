import { QuerySelection } from './interface'

const LOGICAL_LISTS = ['$and', '$or', '$nor']

/**
 * Rejects a query that would silently lose a condition, such as `{ email: {} }`, which adds
 * nothing to a `WHERE` clause and so widens a read, update or delete to every row. Every
 * datasource runs it, so they all refuse the same queries. See docs/query-surface.md.
 *
 * The query is never changed, and errors name the field path but never the value.
 */
export class QueryValidator {
  assertValid(query?: QuerySelection): void {
    if (query === undefined || query === null) return
    if (!this.isDocument(query)) this.fail('', 'must be an object')
    this.assertClauses(query, '')
  }

  private assertClauses(query: QuerySelection, path: string): void {
    for (const [key, value] of Object.entries(query)) {
      const at = path ? `${path}.${key}` : key
      if (LOGICAL_LISTS.includes(key)) this.assertList(value, at)
      else if (key === '$not') this.assertMember(value, at)
      else this.assertValue(value, at)
    }
  }

  private assertList(value: unknown, path: string): void {
    if (!Array.isArray(value) || value.length === 0) {
      this.fail(path, 'must be a non-empty array')
    }
    value.forEach((member, index) =>
      this.assertMember(member, `${path}.${index}`)
    )
  }

  // A sub-query of a logical operator: unlike the query itself, it may not be empty
  private assertMember(value: unknown, path: string): void {
    if (!this.isDocument(value) || Object.keys(value).length === 0) {
      this.fail(path, 'must be a non-empty query')
    }
    this.assertClauses(value, path)
  }

  // A field's value: either something to compare with, or an object of operators
  private assertValue(value: unknown, path: string): void {
    if (typeof value !== 'object' || value === null) return
    if (Array.isArray(value) || value instanceof Date) return

    const operators = value as Record<string, unknown>
    if (Object.keys(operators).length === 0) {
      this.fail(path, 'has no operators')
    }
    if ('$options' in operators && !('$regex' in operators)) {
      this.fail(path, 'has $options without $regex')
    }
    if ('$not' in operators) {
      const negated = operators.$not
      if (!this.isDocument(negated)) {
        this.fail(`${path}.$not`, 'must be an object of operators')
      }
      this.assertValue(negated, `${path}.$not`)
    }
  }

  private isDocument(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null) return false
    if (Array.isArray(value)) return false
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) return true
    // Another kind of object is only readable as a query if it has keys of its own
    return Object.keys(value).length > 0
  }

  private fail(path: string, reason: string): never {
    throw new Error(`Invalid query at "${path}": ${reason}`)
  }
}
