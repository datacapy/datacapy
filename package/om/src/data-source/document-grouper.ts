import { DocumentPath } from './document-path'

/**
 * Groups documents by a tuple of field paths for `findGroup` and `groupCount`.
 *
 * Missing fields and fields set to null are grouped together and reported as null, matching
 * MongoDB grouping. Groups keep the order in which they first appear.
 */
export class DocumentGrouper {
  findGroup(
    docs: Record<string, any>[],
    groupFields: string[]
  ): Record<string, any>[] {
    const seen = new Set<string>()
    const result: Record<string, any>[] = []
    for (const doc of docs) {
      const key = this.key(doc, groupFields)
      if (seen.has(key)) continue
      seen.add(key)
      result.push(doc)
    }
    return result
  }

  groupCount(
    docs: Record<string, any>[],
    groupFields: string[]
  ): Array<{ _id: Record<string, any>; count: number }> {
    const counts = new Map<
      string,
      { _id: Record<string, any>; count: number }
    >()
    for (const doc of docs) {
      const key = this.key(doc, groupFields)
      const existing = counts.get(key)
      if (existing) {
        existing.count++
        continue
      }
      const id: Record<string, any> = {}
      for (const field of groupFields) {
        id[field] = this.value(doc, field)
      }
      counts.set(key, { _id: id, count: 1 })
    }
    return Array.from(counts.values())
  }

  private key(doc: Record<string, any>, groupFields: string[]): string {
    return JSON.stringify(
      groupFields.map((field) => this.stableKey(this.value(doc, field)))
    )
  }

  private value(doc: Record<string, any>, field: string): any {
    const lookup = DocumentPath.read(doc, field)
    return lookup.found ? lookup.value : null
  }

  private stableKey(value: any): string {
    if (value === null || value === undefined) return 'null'
    if (value instanceof Date) return `date:${value.getTime()}`
    if (Array.isArray(value)) {
      return `array:[${value.map((item) => this.stableKey(item)).join(',')}]`
    }
    if (typeof value === 'object') {
      const keys = Object.keys(value).sort()
      return `object:{${keys
        .map((key) => `${JSON.stringify(key)}:${this.stableKey(value[key])}`)
        .join(',')}}`
    }
    return `${typeof value}:${JSON.stringify(value)}`
  }
}

export default DocumentGrouper
