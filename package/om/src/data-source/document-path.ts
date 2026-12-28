export interface PathLookup {
  found: boolean
  value: any
}

/**
 * Reads a dotted field path the way the query contract defines it.
 *
 * A digits-only segment indexes an array when its parent is an array, and is an object key
 * otherwise. A path never fans out across array elements: a non-numeric segment under an array
 * is absent. Missing fields and fields explicitly set to `undefined` are both absent.
 */
export class DocumentPath {
  static read(doc: any, path: string): PathLookup {
    const parts = path.split('.')
    let current = doc
    for (const part of parts) {
      if (current === null || current === undefined) {
        return { found: false, value: undefined }
      }
      if (Array.isArray(current)) {
        if (!/^\d+$/.test(part)) return { found: false, value: undefined }
        const index = Number(part)
        if (index >= current.length) return { found: false, value: undefined }
        current = current[index]
      } else if (typeof current === 'object') {
        if (!Object.prototype.hasOwnProperty.call(current, part)) {
          return { found: false, value: undefined }
        }
        current = current[part]
      } else {
        return { found: false, value: undefined }
      }
    }
    if (current === undefined) return { found: false, value: undefined }
    return { found: true, value: current }
  }

  static hasArraySegment(doc: any, path: string): boolean {
    const parts = path.split('.')
    let current = doc
    for (const part of parts) {
      if (Array.isArray(current)) return true
      if (current === null || typeof current !== 'object') return false
      if (!Object.prototype.hasOwnProperty.call(current, part)) return false
      current = current[part]
    }
    return false
  }

  static validatePath(path: string): string[] {
    const parts = path.split('.')
    for (const part of parts) {
      if (
        part === '' ||
        part === '__proto__' ||
        part === 'constructor' ||
        part === 'prototype'
      ) {
        throw new Error(`Unsafe or empty path segment in path: ${path}`)
      }
    }
    return parts
  }
}

export default DocumentPath
