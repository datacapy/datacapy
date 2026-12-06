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

  /**
   * The document an upsert inserts when nothing matched: the filter's equality fields, then
   * `$set`, then `$setOnInsert`, the later source winning per path. A dotted key such as
   * `'a.b'` expands into a nested document, as the matchers and the update path read it, and
   * paths under one parent merge rather than overwrite each other. A scalar at `'a'` together
   * with a path under it (`'a.b'`) is a conflict and throws, as MongoDB does.
   */
  static insertDocument(
    filter: QuerySelection,
    update: { $set?: Record<string, any>; $setOnInsert?: Record<string, any> }
  ): Record<string, any> {
    const doc: Record<string, any> = {}
    const assigned = new Set<string>()
    const sources = [
      UpsertFilter.equalityFields(filter),
      update.$set ?? {},
      update.$setOnInsert ?? {},
    ]
    for (const source of sources) {
      for (const [path, value] of Object.entries(source)) {
        UpsertFilter.assign(doc, assigned, path, value)
      }
    }
    return doc
  }

  private static assign(
    doc: Record<string, any>,
    assigned: Set<string>,
    path: string,
    value: any
  ): void {
    const parts = path.split('.')
    for (const part of parts) {
      if (
        part === '' ||
        part === '__proto__' ||
        part === 'constructor' ||
        part === 'prototype'
      ) {
        throw new Error(`Unsafe or empty path segment in upsert path: ${path}`)
      }
    }
    for (let i = 1; i < parts.length; i++) {
      if (assigned.has(parts.slice(0, i).join('.'))) {
        throw new Error(
          `Upsert path conflict: "${path}" is under a value set as a whole`
        )
      }
    }
    for (const other of assigned) {
      if (other.startsWith(path + '.')) {
        throw new Error(
          `Upsert path conflict: "${path}" is also set through "${other}"`
        )
      }
    }

    let node = doc
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]]
      node = node[parts[i]] =
        next !== null && typeof next === 'object' ? next : {}
    }
    node[parts[parts.length - 1]] = value
    assigned.add(path)
  }

  private static isPlainObject(val: unknown): boolean {
    if (val === null || typeof val !== 'object') return false
    const proto = Object.getPrototypeOf(val)
    return proto === Object.prototype || proto === null
  }
}
