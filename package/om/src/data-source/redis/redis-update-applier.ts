import { QueryUpdate } from '../interface'
import { RedisQueryMatcher } from './redis-query-matcher'

// Applies update operators to a loaded document, in place
export class RedisUpdateApplier {
  constructor(private matcher: RedisQueryMatcher) {}

  applyUpdate(doc: Record<string, any>, queryUpdate: QueryUpdate): void {
    if (queryUpdate.$set) {
      for (const [path, value] of Object.entries(queryUpdate.$set)) {
        this.setNestedValue(doc, path, value)
      }
    }
    if (queryUpdate.$unset) {
      for (const path of Object.keys(queryUpdate.$unset)) {
        this.unsetNestedValue(doc, path)
      }
    }
    if (queryUpdate.$inc) {
      for (const [path, delta] of Object.entries(queryUpdate.$inc)) {
        const current = this.matcher.getNestedValue(doc, path) ?? 0
        this.setNestedValue(doc, path, current + delta)
      }
    }
    if (queryUpdate.$mul) {
      for (const [path, factor] of Object.entries(queryUpdate.$mul)) {
        const current = this.matcher.getNestedValue(doc, path) ?? 0
        this.setNestedValue(doc, path, current * factor)
      }
    }
    if (queryUpdate.$min) {
      for (const [path, value] of Object.entries(queryUpdate.$min)) {
        const current = this.matcher.getNestedValue(doc, path)
        if (current === undefined || value < current)
          this.setNestedValue(doc, path, value)
      }
    }
    if (queryUpdate.$max) {
      for (const [path, value] of Object.entries(queryUpdate.$max)) {
        const current = this.matcher.getNestedValue(doc, path)
        if (current === undefined || value > current)
          this.setNestedValue(doc, path, value)
      }
    }
  }

  private setNestedValue(
    doc: Record<string, any>,
    path: string,
    value: any
  ): void {
    const parts = path.split('.')
    let obj = doc
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i]
      if (key === '__proto__' || key === 'constructor' || key === 'prototype')
        throw new Error(`Unsafe path segment in update path: ${path}`)
      if (i === parts.length - 1) {
        obj[key] = value
      } else {
        if (obj[key] === undefined) obj[key] = {}
        obj = obj[key]
      }
    }
  }

  private unsetNestedValue(doc: Record<string, any>, path: string): void {
    const parts = path.split('.')
    let obj = doc
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i]
      if (key === '__proto__' || key === 'constructor' || key === 'prototype')
        return
      if (i === parts.length - 1) {
        delete obj[key]
      } else {
        if (obj[key] === undefined) return
        obj = obj[key]
      }
    }
  }
}
