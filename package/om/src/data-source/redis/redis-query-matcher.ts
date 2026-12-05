import { QuerySelection, QuerySelectionOptions } from '../interface'

// The in-memory query engine behind DataSourceRedis: Redis stores documents as strings, so
// filtering, sorting and field selection happen here after they are loaded
export class RedisQueryMatcher {
  // ─── ID pre-filtering ─────────────────────────────────────────────────────

  /**
   * Attempts to extract a targeted set of IDs from the query so that we can
   * fetch only those documents rather than the entire collection.
   *
   * Returns an array of IDs when the query contains an _id equality/in
   * constraint that is reachable from the root by traversing $and only.
   * Because $and requires all conditions to be true, an _id constraint found
   * anywhere in the $and chain is a necessary condition — the result set is
   * always a subset of the matched IDs regardless of any sibling $or clauses.
   *
   * Returns null when no such optimisation is possible and a full collection
   * scan is required (e.g. _id is only reachable through $or, or is absent).
   */
  extractIdFilter(query?: QuerySelection): (string | number)[] | null {
    if (!query) return null
    return this.findRequiredIdConstraint(query)
  }

  /**
   * Recursively searches for an _id constraint by following $and edges only.
   * Never descends into $or — conditions inside $or are not guaranteed to hold.
   */
  private findRequiredIdConstraint(
    query: QuerySelection
  ): (string | number)[] | null {
    // Direct _id at this level
    const idClause = query['_id']
    if (idClause !== undefined) {
      if (
        idClause !== null &&
        typeof idClause === 'object' &&
        !Array.isArray(idClause)
      ) {
        if (Array.isArray(idClause['$in'])) return idClause['$in']
        if (idClause['$eq'] !== undefined) return [idClause['$eq']]
        return null
      }
      // bare value: { _id: 'abc' }
      return [idClause]
    }

    // Traverse $and — all members are required conditions
    if (Array.isArray(query['$and'])) {
      for (const clause of query['$and'] as QuerySelection[]) {
        const found = this.findRequiredIdConstraint(clause)
        if (found !== null) return found
      }
    }

    return null
  }

  // ─── In-memory query matching ─────────────────────────────────────────────

  matchesQuery(doc: Record<string, any>, query?: QuerySelection): boolean {
    if (!query) return true

    // Both operators are conditions alongside the other keys, so a pass carries on to them
    if (
      query['$or'] &&
      !(query['$or'] as QuerySelection[]).some((c) => this.matchesQuery(doc, c))
    ) {
      return false
    }

    if (
      query['$and'] &&
      !(query['$and'] as QuerySelection[]).every((c) =>
        this.matchesQuery(doc, c)
      )
    ) {
      return false
    }

    for (const key of Object.keys(query)) {
      if (key === '$or' || key === '$and') continue

      const clause = query[key]
      const docValue = this.getNestedValue(doc, key)

      if (
        clause !== null &&
        typeof clause === 'object' &&
        !Array.isArray(clause) &&
        !(clause instanceof Date)
      ) {
        if (!this.matchesOperators(docValue, clause)) return false
      } else {
        if (!this.isEqual(docValue, clause)) return false
      }
    }
    return true
  }

  getNestedValue(doc: Record<string, any>, path: string): any {
    return path.split('.').reduce((obj, key) => obj?.[key], doc)
  }

  private isEqual(value: any, operand: unknown): boolean {
    return this.toComparable(value, operand) === this.toPrimitive(operand)
  }

  // A Date operand is compared by time. Documents are stored as JSON, so the stored side is the
  // serialised string: only that exact form counts as a date, and any other string never matches.
  private toComparable(value: any, operand: unknown): any {
    if (!(operand instanceof Date) || value === undefined) return value
    if (value instanceof Date) return value.getTime()
    if (typeof value !== 'string') return NaN
    const date = new Date(value)
    return date.toJSON() === value ? date.getTime() : NaN
  }

  private toPrimitive(operand: unknown): any {
    return operand instanceof Date ? operand.getTime() : operand
  }

  private matchesOperators(
    value: any,
    operators: Record<string, any>
  ): boolean {
    for (const op of Object.keys(operators)) {
      const operand = operators[op]
      switch (op) {
        case '$eq':
          if (!this.isEqual(value, operand)) return false
          break
        case '$ne':
          if (this.isEqual(value, operand)) return false
          break
        case '$gt':
          if (!(this.toComparable(value, operand) > this.toPrimitive(operand)))
            return false
          break
        case '$gte':
          if (!(this.toComparable(value, operand) >= this.toPrimitive(operand)))
            return false
          break
        case '$lt':
          if (!(this.toComparable(value, operand) < this.toPrimitive(operand)))
            return false
          break
        case '$lte':
          if (!(this.toComparable(value, operand) <= this.toPrimitive(operand)))
            return false
          break
        case '$in':
          if (!(operand as unknown[]).some((item) => this.isEqual(value, item)))
            return false
          break
        case '$nin':
          if ((operand as unknown[]).some((item) => this.isEqual(value, item)))
            return false
          break
        case '$exists':
          if (operand && value === undefined) return false
          if (!operand && value !== undefined) return false
          break
        case '$like': {
          const pattern = (operand as string)
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replace(/%/g, '.*')
            .replace(/_/g, '.')
          if (!new RegExp(`^${pattern}$`, 'i').test(String(value ?? '')))
            return false
          break
        }
        case '$not':
          if (this.matchesOperators(value, operand)) return false
          break
        default:
          // Fail closed: skipping an unknown operator would match every document, including for
          // updates and deletes
          throw new Error(`Invalid query operator: ${op}`)
      }
    }
    return true
  }

  // ─── In-memory sort / skip / limit / fields ────────────────────────────────

  applyOptions(
    docs: Record<string, any>[],
    options: QuerySelectionOptions
  ): Record<string, any>[] {
    let result = docs

    if (options.sort) {
      const sortEntries = Object.entries(options.sort)
      result = [...result].sort((a, b) => {
        for (const [field, dir] of sortEntries) {
          const av = this.getNestedValue(a, field)
          const bv = this.getNestedValue(b, field)
          if (av < bv) return dir === 1 ? -1 : 1
          if (av > bv) return dir === 1 ? 1 : -1
        }
        return 0
      })
    }

    if (options.skip) result = result.slice(options.skip)
    if (options.limit) result = result.slice(0, options.limit)

    if (options.fields) {
      const include = Object.entries(options.fields)
        .filter(([, v]) => v === 1)
        .map(([k]) => k)
      const exclude = Object.entries(options.fields)
        .filter(([, v]) => v === 0)
        .map(([k]) => k)
      if (include.length > 0) {
        result = result.map((doc) => {
          const out: Record<string, any> = {}
          for (const f of include) out[f] = doc[f]
          return out
        })
      } else if (exclude.length > 0) {
        result = result.map((doc) => {
          const out = { ...doc }
          for (const f of exclude) delete out[f]
          return out
        })
      }
    }

    return result
  }
}
