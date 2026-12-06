import { QuerySelection } from './interface'

// Builds the starting document for an upsert that found no match
export class UpsertFilter {
  /**
   * The filter's equality fields. A value is kept unless it is a match pattern (`RegExp`) or a
   * plain object (an operator object such as `{ $gt: 1 }`, or a nested document), so a `Date`,
   * array or any other value type survives. Keys starting with `$` are conditions, not fields.
   */
  static equalityFields(filter: QuerySelection): Record<string, any> {
    const doc: Record<string, any> = {}
    for (const [key, val] of Object.entries(filter)) {
      if (key.startsWith('$')) continue
      if (val instanceof RegExp || UpsertFilter.isPlainObject(val)) continue
      doc[key] = val
    }
    return doc
  }

  private static isPlainObject(val: unknown): boolean {
    if (val === null || typeof val !== 'object') return false
    const proto = Object.getPrototypeOf(val)
    return proto === Object.prototype || proto === null
  }
}
