import { IndexOptions, TypeHintValue } from 'data-source/interface'
import { RepoIndexConfig } from '../index-config'
import { TYPE_HINT_TIMESTAMP } from '../type-hints'
import { RepoConfigBuilder } from './builder-base'

/**
 * Builds a `RepoIndexConfig`. The index name is the key the builder is stored under in the
 * repo's `indexes` config, so it is not set here.
 *
 *   import { RepoIndexBuilder as repib } from '@datacapy/server'
 *
 *   indexes: {
 *     createdAt: repib.desc('createdAt').timestamp(),
 *     email: repib.asc('email').unique(),
 *   }
 */
export class RepoIndexBuilder extends RepoConfigBuilder<RepoIndexConfig> {
  private spec: { [field: string]: number | string } = {}
  private options: IndexOptions = {}

  /** Adds an ascending field. Chain it for a composite index. */
  static asc(field: string): RepoIndexBuilder {
    return new RepoIndexBuilder().asc(field)
  }

  /** Adds a descending field. Chain it for a composite index. */
  static desc(field: string): RepoIndexBuilder {
    return new RepoIndexBuilder().desc(field)
  }

  /** Adds a text index field (MongoDB index type). */
  static text(field: string): RepoIndexBuilder {
    return new RepoIndexBuilder().text(field)
  }

  /** Adds a 2dsphere geospatial field (MongoDB index type). */
  static geo2dsphere(field: string): RepoIndexBuilder {
    return new RepoIndexBuilder().geo2dsphere(field)
  }

  /** Adds an ascending field. Chain it for a composite index. */
  asc(field: string): this {
    this.spec[field] = 1
    return this
  }

  /** Adds a descending field. Chain it for a composite index. */
  desc(field: string): this {
    this.spec[field] = -1
    return this
  }

  /** Adds a text index field (MongoDB index type). */
  text(field: string): this {
    this.spec[field] = 'text'
    return this
  }

  /** Adds a 2dsphere geospatial field (MongoDB index type). */
  geo2dsphere(field: string): this {
    this.spec[field] = '2dsphere'
    return this
  }

  /** Reject duplicates. The mock datasource creates no indexes, so tests against it will not catch duplicates. */
  unique(): this {
    this.options.unique = true
    return this
  }

  /** Skip documents that lack the field. */
  sparse(): this {
    this.options.sparse = true
    return this
  }

  /** Expire documents this long after the indexed date (MongoDB TTL index). */
  expireAfterSeconds(seconds: number): this {
    this.options.expireAfterSeconds = seconds
    return this
  }

  /** Index a lowercased copy of the value. */
  lowercase(): this {
    this.options.lowercase = true
    return this
  }

  /**
   * Without fields the hint applies to every indexed field. With fields it applies to just
   * those, and repeated calls accumulate into the per-field map.
   */
  typeHint(hint: TypeHintValue, ...fields: string[]): this {
    if (fields.length === 0) {
      this.options.typeHint = hint
      return this
    }
    const current = this.options.typeHint
    const perField = typeof current === 'object' && current ? current : {}
    for (const field of fields) perField[field] = hint
    this.options.typeHint = perField
    return this
  }

  /**
   * Index as a timestamp on MySQL. The repo already does this for fields its schema types as `Date`,
   * so it is only needed for dates the schema does not declare, such as inside an array or `$or`.
   */
  timestamp(...fields: string[]): this {
    return this.typeHint(TYPE_HINT_TIMESTAMP, ...fields)
  }

  /** The plain config. Not needed in a repo config, which accepts the builder. */
  build(): RepoIndexConfig {
    const config: RepoIndexConfig = { spec: { ...this.spec } }
    if (Object.keys(this.options).length > 0)
      config.options = { ...this.options }
    return config
  }
}
