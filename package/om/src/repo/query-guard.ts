import { QuerySelection } from 'data-source/interface'
import { SchemaUtility } from '@datacapy/schema'
import { RepoQueryOptions } from './query-options'
import { RepoErrorValidation } from './error'
// Type only: repo.ts imports this file, so a value import would be a cycle
import type { Repo } from './repo'

// Adjusts and checks the query of a repo operation: the soft-delete filter, the unknown-key
// warning and schema validation
export class RepoQueryGuard {
  constructor(private repo: Repo<any>) {}

  // Merges a `deletedAt` exclusion condition into `query` when this repo has soft delete enabled,
  // unless the caller passed `includeDeleted` or the query already targets `deletedAt` explicitly.
  // Merged as a sibling top-level key (implicit AND, matching both DataSourceMock and Mongo
  // query semantics) rather than wrapped in `$and` - DataSourceMock has no `$and` support.
  // Matches documents where `deletedAt` is explicitly null OR the field is entirely absent
  // (pre-existing documents from before soft delete was enabled on this repo). `$in: [null]`
  // looks equivalent but is NOT: the MySQL JSON datasource translates it to a JSON_TYPE check
  // that only matches an explicit null, not a missing key, which silently excludes every
  // pre-existing row the first time softDelete is turned on for a repo with existing data.
  applySoftDeleteFilter(
    query: QuerySelection,
    options?: RepoQueryOptions
  ): QuerySelection {
    if (!this.repo.config.softDelete || options?.includeDeleted) return query
    if (Object.prototype.hasOwnProperty.call(query, 'deletedAt')) return query

    const notDeletedFilter = {
      $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
    }

    if (Object.prototype.hasOwnProperty.call(query, '$or')) {
      // The caller's query already uses $or at the top level - spreading our
      // own $or in would silently overwrite theirs instead of combining the
      // two, so AND the caller's $or together with the not-deleted filter.
      const { $or, ...rest } = query
      return { ...rest, $and: [{ $or }, notDeletedFilter] }
    }

    return { ...query, ...notDeletedFilter }
  }

  // Reports a query that filters on a top-level key absent from the repo's schema - most often a
  // field left behind by a schema-field-removal refactor, which would otherwise silently zero-match
  // every document. Independent of `skipValidation`, since the call sites most likely to carry this
  // bug are the ones that pass it for performance. By default it only warns, outside production, on
  // reads. With `unknownQueryKeys: 'error'` it throws, in every environment.
  warnUnknownQueryKeys(query: QuerySelection): void {
    const strict = this.repo.config.unknownQueryKeys === 'error'
    if (!strict && process.env.NODE_ENV === 'production') return
    if (!this.repo.schema || typeof this.repo.schema.getSpec !== 'function')
      return

    const spec = this.repo.schema.getSpec()
    if (!spec || typeof spec !== 'object') return

    // A repo with no explicit schema (or one that only carries a $construct directive) falls
    // back to a field-free Schema() with an empty/meta-only spec - every key would look
    // "unknown" against it, which isn't the drift this warning is meant to catch. Only warn
    // when the schema actually declares at least one real field to compare against.
    const declaredFields = Object.keys(spec).filter(
      (key) => !key.startsWith('$')
    )
    if (declaredFields.length === 0) return

    const pkey = this.repo.config.pkey || '_id'

    for (const key of Object.keys(query)) {
      if (SchemaUtility.isOperator(key)) continue
      const rootField = key.split('.')[0]
      if (rootField === pkey) continue
      const isSchemaField = Object.prototype.hasOwnProperty.call(
        spec,
        rootField
      )
      const isAllowedField = (
        this.repo.config.allowedQueryFields || []
      ).includes(rootField)
      if (!isSchemaField && !isAllowedField) {
        if (strict) {
          throw new RepoErrorValidation({
            [key]: [`Query key "${key}" is not a schema field`],
          })
        }
        this.repo.logger?.warn?.(
          `Repo(${this.repo.config.name}): query key "${key}" is not a schema field on this repo - ` +
            `possible stale filter left over from a schema change`
        )
      }
    }
  }

  // Writes and grouped reads are only checked in strict mode, so warn mode behaves as before
  rejectUnknownQueryKeys(query: QuerySelection): void {
    if (this.repo.config.unknownQueryKeys === 'error') {
      this.warnUnknownQueryKeys(query)
    }
  }

  async validateQuery(query?: QuerySelection, options?: RepoQueryOptions) {
    let errors
    query = query ? query : {}

    if (!options?.skipValidation && this.repo.schema) {
      const validateResult = await this.repo.schema.validateQuery(query)
      if (!validateResult.isValid) {
        errors = validateResult.errors
      }
    }

    return errors
  }
}
