// cspell:ignore elemMatch
import clone = require('clone')
import {
  QuerySelection,
  QuerySelectionOptions,
  QueryUpdate,
} from '../interface'
import { DocumentPath } from '../document-path'

const LOGICAL_OPERATORS = ['$and', '$or', '$nor', '$not']
const FIELD_OPERATORS = [
  '$eq',
  '$ne',
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$in',
  '$nin',
  '$exists',
  '$regex',
  '$options',
  '$like',
  '$elemMatch',
  '$type',
  '$not',
]
const UPDATE_OPERATORS = [
  '$set',
  '$setOnInsert',
  '$unset',
  '$inc',
  '$mul',
  '$min',
  '$max',
  '$push',
  '$addToSet',
  '$pop',
  '$pull',
  '$pullAll',
  '$rename',
]

/**
 * The in-memory query and update engine behind `DataSourceMemory`.
 *
 * Matching, sorting, projection and update operators live here so the datasource owns storage
 * and lifecycle while the engine owns document rules. Unsupported operators and options throw
 * rather than widening a query or being silently ignored.
 */
export class MemoryQueryEngine {
  matches(doc: Record<string, any>, query?: QuerySelection): boolean {
    if (query === undefined || query === null) return true
    const entries = Object.entries(query)
    if (entries.length === 0) return true
    for (const [key, clause] of entries) {
      if (key.startsWith('$')) {
        if (!LOGICAL_OPERATORS.includes(key)) {
          this.invalidQueryOperator(key, key)
        }
        switch (key) {
          case '$and':
            if (
              !(clause as QuerySelection[]).every((member) =>
                this.matches(doc, member)
              )
            ) {
              return false
            }
            break
          case '$or':
            if (
              !(clause as QuerySelection[]).some((member) =>
                this.matches(doc, member)
              )
            ) {
              return false
            }
            break
          case '$nor':
            if (
              (clause as QuerySelection[]).some((member) =>
                this.matches(doc, member)
              )
            ) {
              return false
            }
            break
          case '$not':
            if (this.matches(doc, clause as QuerySelection)) return false
            break
        }
        continue
      }

      const lookup = DocumentPath.read(doc, key)
      const fieldValue = lookup.found ? lookup.value : undefined
      if (this.isOperatorObject(clause)) {
        if (!this.matchOperators(fieldValue, lookup.found, clause, key)) {
          return false
        }
      } else if (!this.fieldEquals(fieldValue, clause, lookup.found)) {
        return false
      }
    }
    return true
  }

  assertValidQuery(query?: QuerySelection): void {
    if (query === undefined || query === null) return
    if (!this.isPlainObject(query)) {
      throw new Error('Invalid query at "": must be an object')
    }
    for (const [key, value] of Object.entries(query)) {
      if (key.startsWith('$')) {
        if (!LOGICAL_OPERATORS.includes(key)) {
          this.invalidQueryOperator(key, key)
        }
        if (key === '$not') {
          this.assertValidQuery(value as QuerySelection)
        } else {
          for (const member of value as QuerySelection[]) {
            this.assertValidQuery(member)
          }
        }
        continue
      }
      if (this.isOperatorObject(value)) {
        this.assertValidOperators(value, key)
      }
    }
  }

  private assertValidOperators(
    operators: Record<string, any>,
    path: string
  ): void {
    for (const [operator, operand] of Object.entries(operators)) {
      const at = `${path}.${operator}`
      if (!FIELD_OPERATORS.includes(operator)) {
        this.invalidQueryOperator(operator, at)
      }
      switch (operator) {
        case '$in':
        case '$nin':
          if (!Array.isArray(operand)) {
            throw new Error(
              `Operand for ${operator} at "${at}" must be an array`
            )
          }
          break
        case '$exists':
          if (typeof operand !== 'boolean') {
            throw new Error(`Operand for $exists at "${at}" must be a boolean`)
          }
          break
        case '$regex':
          if (typeof operand !== 'string' && !(operand instanceof RegExp)) {
            throw new Error(
              `Operand for $regex at "${at}" must be a string or RegExp`
            )
          }
          break
        case '$options': {
          if (typeof operand !== 'string') {
            throw new Error(`Operand for $options at "${at}" must be a string`)
          }
          for (const flag of operand) {
            if (!'ims'.includes(flag)) {
              throw new Error(`Unsupported $options flag "${flag}" at "${at}"`)
            }
          }
          break
        }
        case '$like':
          if (typeof operand !== 'string') {
            throw new Error(`Operand for $like at "${at}" must be a string`)
          }
          break
        case '$type':
          if (typeof operand !== 'string') {
            throw new Error(`Operand for $type at "${at}" must be a string`)
          }
          this.assertSupportedType(operand, at)
          break
        case '$not':
          if (!this.isPlainObject(operand)) {
            throw new Error(`Operand for $not at "${at}" must be an object`)
          }
          this.assertValidOperators(operand, at)
          break
        case '$elemMatch':
          if (!this.isPlainObject(operand)) {
            throw new Error(
              `Operand for $elemMatch at "${at}" must be an object`
            )
          }
          if (
            Object.keys(operand).length > 0 &&
            Object.keys(operand).some((key) => key.startsWith('$'))
          ) {
            this.assertValidOperators(operand, at)
          } else {
            this.assertValidQuery(operand as QuerySelection)
          }
          break
      }
    }
  }

  private assertSupportedType(type: string, path: string): void {
    const supported = [
      'string',
      'number',
      'double',
      'int',
      'integer',
      'long',
      'bool',
      'boolean',
      'array',
      'object',
      'null',
      'date',
    ]
    if (!supported.includes(type.toLowerCase())) {
      throw new Error(`Invalid $type "${type}" at "${path}"`)
    }
  }

  private matchOperators(
    value: any,
    found: boolean,
    operators: Record<string, any>,
    path: string
  ): boolean {
    for (const [operator, operand] of Object.entries(operators)) {
      if (operator === '$options') continue
      switch (operator) {
        case '$eq':
          if (!this.fieldEquals(value, operand, found)) return false
          break
        case '$ne':
          if (this.fieldEquals(value, operand, found)) return false
          break
        case '$gt':
          if (!this.compareField(value, operand, '$gt')) return false
          break
        case '$gte':
          if (!this.compareField(value, operand, '$gte')) return false
          break
        case '$lt':
          if (!this.compareField(value, operand, '$lt')) return false
          break
        case '$lte':
          if (!this.compareField(value, operand, '$lte')) return false
          break
        case '$in':
          if (
            !(operand as any[]).some((item) =>
              this.fieldEquals(value, item, found)
            )
          ) {
            return false
          }
          break
        case '$nin':
          if (
            (operand as any[]).some((item) =>
              this.fieldEquals(value, item, found)
            )
          ) {
            return false
          }
          break
        case '$exists':
          if (!!operand !== found) return false
          break
        case '$regex':
          if (
            !this.matchRegex(
              value,
              operand,
              operators.$options as string | undefined,
              path
            )
          ) {
            return false
          }
          break
        case '$like':
          if (!this.matchLike(value, operand)) return false
          break
        case '$elemMatch':
          if (!this.matchElemMatch(value, operand, path)) return false
          break
        case '$type':
          if (!this.matchType(value, found, operand)) return false
          break
        case '$not':
          if (this.matchOperators(value, found, operand, `${path}.$not`)) {
            return false
          }
          break
        default:
          this.invalidQueryOperator(operator, `${path}.${operator}`)
      }
    }
    return true
  }

  private fieldEquals(value: any, operand: any, found: boolean): boolean {
    if (!found) return operand === null || operand === undefined
    if (
      Array.isArray(value) &&
      !Array.isArray(operand) &&
      !(operand instanceof Date)
    ) {
      return value.some((item) => this.valuesEqual(item, operand))
    }
    return this.valuesEqual(value, operand)
  }

  valuesEqual(a: any, b: any): boolean {
    if (a === b) return true
    if (typeof a === 'number' && typeof b === 'number') {
      return Number.isNaN(a) && Number.isNaN(b)
    }
    if (a instanceof Date || b instanceof Date) {
      return (
        a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
      )
    }
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b)) return false
      return (
        a.length === b.length &&
        a.every((item, index) => this.valuesEqual(item, b[index]))
      )
    }
    if (this.isPlainObject(a) && this.isPlainObject(b)) {
      const aKeys = Object.keys(a)
      const bKeys = Object.keys(b)
      if (aKeys.length !== bKeys.length) return false
      return aKeys.every(
        (key) =>
          Object.prototype.hasOwnProperty.call(b, key) &&
          this.valuesEqual(a[key], b[key])
      )
    }
    return false
  }

  private compareField(value: any, operand: any, operator: string): boolean {
    if (Array.isArray(value) && !(operand instanceof Date)) {
      return value.some((item) => this.compareValue(item, operand, operator))
    }
    return this.compareValue(value, operand, operator)
  }

  private compareValue(value: any, operand: any, operator: string): boolean {
    const comparison = this.compareSameType(value, operand)
    if (comparison === null) return false
    switch (operator) {
      case '$gt':
        return comparison > 0
      case '$gte':
        return comparison >= 0
      case '$lt':
        return comparison < 0
      case '$lte':
        return comparison <= 0
      default:
        return false
    }
  }

  compareSameType(a: any, b: any): number | null {
    if (a === null || a === undefined || b === null || b === undefined) {
      return null
    }
    if (a instanceof Date || b instanceof Date) {
      if (!(a instanceof Date) || !(b instanceof Date)) return null
      return a.getTime() - b.getTime()
    }
    if (typeof a === 'number' && typeof b === 'number') {
      if (Number.isNaN(a) || Number.isNaN(b)) return null
      return a < b ? -1 : a > b ? 1 : 0
    }
    if (typeof a === 'string' && typeof b === 'string') {
      return Buffer.compare(Buffer.from(a), Buffer.from(b))
    }
    if (typeof a === 'boolean' && typeof b === 'boolean') {
      return Number(a) - Number(b)
    }
    return null
  }

  private matchRegex(
    value: any,
    operand: string | RegExp,
    options: string | undefined,
    path: string
  ): boolean {
    const optionFlags = options ?? ''
    let pattern: RegExp
    if (operand instanceof RegExp) {
      let flags = operand.flags.replace(/[gy]/g, '')
      if (optionFlags.includes('i') && !flags.includes('i')) flags += 'i'
      if (optionFlags.includes('m') && !flags.includes('m')) flags += 'm'
      if (optionFlags.includes('s') && !flags.includes('s')) flags += 's'
      pattern = new RegExp(operand.source, flags)
    } else if (typeof operand === 'string') {
      const flags = optionFlags.split('').filter((f) => 'ims'.includes(f))
      pattern = new RegExp(
        operand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        Array.from(new Set(flags)).join('')
      )
    } else {
      throw new Error(`Invalid operand for $regex at "${path}.$regex"`)
    }
    if (Array.isArray(value)) {
      return value.some(
        (item) => typeof item === 'string' && pattern.test(item)
      )
    }
    return typeof value === 'string' && pattern.test(value)
  }

  private matchLike(value: any, operand: string): boolean {
    const pattern = operand
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/%/g, '.*')
      .replace(/_/g, '.')
    const regex = new RegExp(`^${pattern}$`, 'i')
    if (Array.isArray(value)) {
      return value.some(
        (item) =>
          item !== null && item !== undefined && regex.test(String(item))
      )
    }
    if (value === null || value === undefined) return false
    return regex.test(String(value))
  }

  private matchElemMatch(value: any, operand: any, path: string): boolean {
    if (!Array.isArray(value)) return false
    const keys = Object.keys(operand)
    const isOperatorExpression = keys.some((key) => key.startsWith('$'))
    if (isOperatorExpression) {
      return value.some((item) =>
        this.matchOperators(item, true, operand, `${path}.$elemMatch`)
      )
    }
    return value.some(
      (item) =>
        this.isPlainObject(item) &&
        this.matches(item, operand as QuerySelection)
    )
  }

  private matchType(value: any, found: boolean, type: string): boolean {
    if (!found) return false
    const lower = type.toLowerCase()
    switch (lower) {
      case 'string':
        return typeof value === 'string'
      case 'number':
      case 'double':
        return typeof value === 'number'
      case 'int':
      case 'integer':
      case 'long':
        return typeof value === 'number' && Number.isInteger(value)
      case 'bool':
      case 'boolean':
        return typeof value === 'boolean'
      case 'array':
        return Array.isArray(value)
      case 'object':
        return this.isPlainObject(value)
      case 'null':
        return value === null
      case 'date':
        return value instanceof Date
      default:
        return false
    }
  }

  applyOptions(
    docs: Record<string, any>[],
    options?: QuerySelectionOptions
  ): Record<string, any>[] {
    if (!options) return docs
    const result = [...docs]

    if (options.sort !== undefined) {
      if (!this.isPlainObject(options.sort)) {
        throw new Error('Invalid find option "sort": must be an object')
      }
      const sortEntries = Object.entries(options.sort)
      for (const [field, direction] of sortEntries) {
        if (direction !== 1 && direction !== -1) {
          throw new Error(
            `Invalid sort direction at "${field}": must be 1 or -1`
          )
        }
      }
      result.sort((a, b) => {
        for (const [field, direction] of sortEntries) {
          const aLookup = DocumentPath.read(a, field)
          const bLookup = DocumentPath.read(b, field)
          const comparison = this.compareForSort(
            aLookup.found ? aLookup.value : null,
            bLookup.found ? bLookup.value : null
          )
          if (comparison !== 0) return comparison * direction
        }
        return 0
      })
    }

    let skipped = result
    if (options.skip !== undefined) {
      if (
        typeof options.skip !== 'number' ||
        !Number.isInteger(options.skip) ||
        options.skip < 0
      ) {
        throw new Error(
          'Invalid find option "skip": must be a non-negative integer'
        )
      }
      skipped = result.slice(options.skip)
    }

    let limited = skipped
    if (options.limit !== undefined) {
      if (
        typeof options.limit !== 'number' ||
        !Number.isInteger(options.limit) ||
        options.limit < 0
      ) {
        throw new Error(
          'Invalid find option "limit": must be a non-negative integer'
        )
      }
      limited = skipped.slice(0, options.limit)
    }

    if (options.fields !== undefined) {
      return limited.map((doc) => this.project(doc, options.fields))
    }
    return limited
  }

  private compareForSort(a: any, b: any): number {
    if (a === undefined) a = null
    if (b === undefined) b = null
    if (a === null && b === null) return 0
    if (a === null) return -1
    if (b === null) return 1
    const same = this.compareSameType(a, b)
    if (same !== null) return same
    const rank = (value: any) => {
      if (value instanceof Date) return 2
      if (typeof value === 'number') return 1
      if (typeof value === 'string') return 3
      if (typeof value === 'boolean') return 4
      if (Array.isArray(value)) return 5
      if (this.isPlainObject(value)) return 6
      return 7
    }
    const rankA = rank(a)
    const rankB = rank(b)
    if (rankA !== rankB) return rankA - rankB
    return Buffer.compare(
      Buffer.from(JSON.stringify(a)),
      Buffer.from(JSON.stringify(b))
    )
  }

  project(
    doc: Record<string, any>,
    fields: Record<string, number>
  ): Record<string, any> {
    if (!this.isPlainObject(fields)) {
      throw new Error('Invalid find option "fields": must be an object')
    }
    const entries = Object.entries(fields)
    const include = entries.filter(([, value]) => value === 1)
    const exclude = entries.filter(([, value]) => value === 0)
    if (include.length + exclude.length !== entries.length) {
      throw new Error(
        'Invalid find option "fields": values must be 1 (include) or 0 (exclude)'
      )
    }
    if (include.length > 0 && exclude.length > 0) {
      throw new Error('Cannot mix include (1) and exclude (0) in fields option')
    }
    if (include.length > 0) {
      const result: Record<string, any> = {}
      for (const [path] of include) {
        DocumentPath.validatePath(path)
        const lookup = DocumentPath.read(doc, path)
        if (lookup.found) {
          this.setPath(result, path, clone(lookup.value))
        }
      }
      return result
    }
    const result = clone(doc)
    for (const [path] of exclude) {
      DocumentPath.validatePath(path)
      this.unsetPath(result, path)
    }
    return result
  }

  assertValidUpdate(update: QueryUpdate): void {
    if (!this.isPlainObject(update)) {
      throw new Error('Invalid update: must be an object')
    }
    const keys = Object.keys(update)
    if (keys.length > 0 && keys.every((key) => !key.startsWith('$'))) {
      for (const path of keys) DocumentPath.validatePath(path)
      return
    }
    for (const [operator, operand] of Object.entries(update)) {
      if (!UPDATE_OPERATORS.includes(operator)) {
        throw new Error(
          `Unsupported update operator "${operator}" at "${operator}"`
        )
      }
      if (!this.isPlainObject(operand)) {
        throw new Error(
          `Operand for ${operator} at "${operator}" must be an object`
        )
      }
      for (const [path, value] of Object.entries(operand)) {
        DocumentPath.validatePath(path)
        this.assertValidUpdateOperand(operator, path, value)
      }
    }
  }

  private assertValidUpdateOperand(
    operator: string,
    path: string,
    value: any
  ): void {
    switch (operator) {
      case '$inc':
      case '$mul':
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(
            `Operand for ${operator} at "${path}" must be a number`
          )
        }
        break
      case '$push':
      case '$addToSet':
        if (
          this.isPlainObject(value) &&
          Object.prototype.hasOwnProperty.call(value, '$each')
        ) {
          const extraKeys = Object.keys(value).filter((key) => key !== '$each')
          for (const key of extraKeys) {
            throw new Error(
              `Unsupported modifier "${key}" for ${operator} at "${path}"`
            )
          }
          if (!Array.isArray(value.$each)) {
            throw new Error(
              `$each for ${operator} at "${path}" must be an array`
            )
          }
        }
        break
      case '$pop':
        if (value !== 1 && value !== -1) {
          throw new Error(
            `$pop value for field "${path}" must be 1 (remove last) or -1 (remove first).`
          )
        }
        break
      case '$pull':
        if (
          value !== null &&
          typeof value === 'object' &&
          !(value instanceof Date)
        ) {
          throw new Error(
            `$pull with a query predicate is not supported for field "${path}". ` +
              'Only scalar values are supported.'
          )
        }
        break
      case '$pullAll':
        if (!Array.isArray(value)) {
          throw new Error(
            `$pullAll value for field "${path}" must be an array.`
          )
        }
        break
      case '$rename':
        if (typeof value !== 'string') {
          throw new Error(`$rename target for field "${path}" must be a string`)
        }
        DocumentPath.validatePath(value)
        break
    }
  }

  applyUpdate(doc: Record<string, any>, update: QueryUpdate): void {
    this.assertValidUpdate(update)
    const keys = Object.keys(update)
    if (keys.length > 0 && keys.every((key) => !key.startsWith('$'))) {
      for (const [path, value] of Object.entries(update)) {
        this.setPath(doc, path, clone(value))
      }
      return
    }
    if (update.$set) {
      for (const [path, value] of Object.entries(update.$set)) {
        this.setPath(doc, path, clone(value))
      }
    }
    if (update.$unset) {
      for (const path of Object.keys(update.$unset)) {
        this.unsetPath(doc, path)
      }
    }
    if (update.$inc) {
      for (const [path, delta] of Object.entries(update.$inc)) {
        const lookup = DocumentPath.read(doc, path)
        if (lookup.found) {
          if (typeof lookup.value !== 'number') {
            throw new Error(
              `Cannot apply $inc to a non-numeric value at "${path}"`
            )
          }
          this.setPath(doc, path, lookup.value + delta)
        } else {
          this.setPath(doc, path, delta)
        }
      }
    }
    if (update.$mul) {
      for (const [path, factor] of Object.entries(update.$mul)) {
        const lookup = DocumentPath.read(doc, path)
        if (lookup.found) {
          if (typeof lookup.value !== 'number') {
            throw new Error(
              `Cannot apply $mul to a non-numeric value at "${path}"`
            )
          }
          this.setPath(doc, path, lookup.value * factor)
        } else {
          this.setPath(doc, path, 0)
        }
      }
    }
    if (update.$min) {
      for (const [path, value] of Object.entries(update.$min)) {
        const lookup = DocumentPath.read(doc, path)
        if (!lookup.found) {
          this.setPath(doc, path, clone(value))
        } else {
          const comparison = this.compareForMinMax(lookup.value, value)
          if (comparison > 0) this.setPath(doc, path, clone(value))
        }
      }
    }
    if (update.$max) {
      for (const [path, value] of Object.entries(update.$max)) {
        const lookup = DocumentPath.read(doc, path)
        if (!lookup.found) {
          this.setPath(doc, path, clone(value))
        } else {
          const comparison = this.compareForMinMax(lookup.value, value)
          if (comparison < 0) this.setPath(doc, path, clone(value))
        }
      }
    }
    if (update.$rename) {
      for (const [oldPath, newPath] of Object.entries(update.$rename)) {
        if (
          DocumentPath.hasArraySegment(doc, oldPath) ||
          DocumentPath.hasArraySegment(doc, newPath)
        ) {
          throw new Error(`Cannot $rename through an array at "${oldPath}"`)
        }
        if (oldPath === newPath) continue
        const lookup = DocumentPath.read(doc, oldPath)
        if (!lookup.found) continue
        const value = clone(lookup.value)
        this.unsetPath(doc, oldPath)
        this.setPath(doc, newPath, value)
      }
    }
    if (update.$push) {
      for (const [path, fieldValue] of Object.entries(update.$push)) {
        const items = this.arrayItems(fieldValue)
        const array = this.ensureArray(doc, path, '$push')
        for (const item of items) array.push(clone(item))
      }
    }
    if (update.$addToSet) {
      for (const [path, fieldValue] of Object.entries(update.$addToSet)) {
        const items = this.arrayItems(fieldValue)
        const array = this.ensureArray(doc, path, '$addToSet')
        for (const item of items) {
          if (!array.some((existing) => this.valuesEqual(existing, item))) {
            array.push(clone(item))
          }
        }
      }
    }
    if (update.$pop) {
      for (const [path, direction] of Object.entries(update.$pop)) {
        const lookup = DocumentPath.read(doc, path)
        if (!lookup.found) continue
        if (!Array.isArray(lookup.value)) {
          throw new Error(`$pop requires an array at "${path}"`)
        }
        if (lookup.value.length === 0) continue
        if (direction === 1) lookup.value.pop()
        else lookup.value.shift()
      }
    }
    if (update.$pull) {
      for (const [path, matchValue] of Object.entries(update.$pull)) {
        const lookup = DocumentPath.read(doc, path)
        if (!lookup.found) continue
        if (!Array.isArray(lookup.value)) {
          throw new Error(`$pull requires an array at "${path}"`)
        }
        const filtered = lookup.value.filter(
          (item: any) => !this.valuesEqual(item, matchValue)
        )
        if (filtered.length !== lookup.value.length) {
          this.setPath(doc, path, filtered)
        }
      }
    }
    if (update.$pullAll) {
      for (const [path, matchValues] of Object.entries(update.$pullAll)) {
        const lookup = DocumentPath.read(doc, path)
        if (!lookup.found) continue
        if (!Array.isArray(lookup.value)) {
          throw new Error(`$pullAll requires an array at "${path}"`)
        }
        const filtered = lookup.value.filter(
          (item: any) =>
            !matchValues.some((candidate: any) =>
              this.valuesEqual(item, candidate)
            )
        )
        if (filtered.length !== lookup.value.length) {
          this.setPath(doc, path, filtered)
        }
      }
    }
  }

  private arrayItems(fieldValue: any): any[] {
    if (
      this.isPlainObject(fieldValue) &&
      Object.prototype.hasOwnProperty.call(fieldValue, '$each')
    ) {
      return fieldValue.$each
    }
    return [fieldValue]
  }

  private ensureArray(
    doc: Record<string, any>,
    path: string,
    operator: string
  ): any[] {
    const lookup = DocumentPath.read(doc, path)
    if (!lookup.found) {
      const array: any[] = []
      this.setPath(doc, path, array)
      return array
    }
    if (!Array.isArray(lookup.value)) {
      throw new Error(`${operator} requires an array at "${path}"`)
    }
    return lookup.value
  }

  private compareForMinMax(current: any, value: any): number {
    if (current instanceof Date && value instanceof Date) {
      return current.getTime() - value.getTime()
    }
    if (typeof current === 'number' && typeof value === 'number') {
      return current - value
    }
    if (typeof current === 'string' && typeof value === 'string') {
      return Buffer.compare(Buffer.from(current), Buffer.from(value))
    }
    return this.compareForSort(current, value)
  }

  setPath(doc: Record<string, any>, path: string, value: any): void {
    const parts = DocumentPath.validatePath(path)
    let node: any = doc
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]
      const nextPart = parts[i + 1]
      if (Array.isArray(node)) {
        if (!/^\d+$/.test(part)) {
          throw new Error(
            `Cannot create field "${nextPart}" through array at "${path}"`
          )
        }
        const index = Number(part)
        if (index >= node.length) {
          while (node.length < index) node.push(null)
          node.push({})
        } else if (node[index] === undefined) {
          node[index] = {}
        } else if (node[index] === null || typeof node[index] !== 'object') {
          throw new Error(
            `Cannot create field "${nextPart}" in element at "${path}"`
          )
        }
        node = node[index]
      } else if (node !== null && typeof node === 'object') {
        if (node[part] === undefined) {
          node[part] = {}
        } else if (node[part] === null || typeof node[part] !== 'object') {
          throw new Error(
            `Cannot create field "${nextPart}" in element at "${path}"`
          )
        }
        node = node[part]
      } else {
        throw new Error(`Cannot create field "${nextPart}" at "${path}"`)
      }
    }

    const last = parts[parts.length - 1]
    if (Array.isArray(node)) {
      if (!/^\d+$/.test(last)) {
        throw new Error(
          `Cannot create field "${last}" through array at "${path}"`
        )
      }
      const index = Number(last)
      while (node.length <= index) node.push(null)
      node[index] = value
    } else if (node !== null && typeof node === 'object') {
      node[last] = value
    } else {
      throw new Error(`Cannot create field "${last}" at "${path}"`)
    }
  }

  unsetPath(doc: Record<string, any>, path: string): void {
    const parts = DocumentPath.validatePath(path)
    let node: any = doc
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]
      if (Array.isArray(node)) {
        if (!/^\d+$/.test(part)) return
        const index = Number(part)
        if (index >= node.length) return
        node = node[index]
      } else if (node !== null && typeof node === 'object') {
        if (!Object.prototype.hasOwnProperty.call(node, part)) return
        node = node[part]
      } else {
        return
      }
      if (node === null || typeof node !== 'object') return
    }

    const last = parts[parts.length - 1]
    if (Array.isArray(node)) {
      if (!/^\d+$/.test(last)) return
      const index = Number(last)
      if (index < node.length) node[index] = null
    } else if (node !== null && typeof node === 'object') {
      delete node[last]
    }
  }

  private isOperatorObject(value: any): value is Record<string, any> {
    if (!this.isPlainObject(value)) return false
    const keys = Object.keys(value)
    return keys.length > 0 && keys.some((key) => key.startsWith('$'))
  }

  private isPlainObject(value: any): value is Record<string, any> {
    if (value === null || typeof value !== 'object') return false
    if (
      Array.isArray(value) ||
      value instanceof Date ||
      value instanceof RegExp
    ) {
      return false
    }
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  }

  private invalidQueryOperator(operator: string, path: string): never {
    throw new Error(`Invalid query operator: "${operator}" at "${path}"`)
  }
}

export default MemoryQueryEngine
