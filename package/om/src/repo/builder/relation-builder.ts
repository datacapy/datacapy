import { RepoRelationConfig } from '../populator'
import { RepoConfigBuilder } from './builder-base'

/**
 * Builds a `RepoRelationConfig`. One static method per relation type, so the type string is
 * never written by hand. The alias defaults to the key the builder is stored under in the
 * repo's `relations` config.
 *
 *   import { RepoRelationBuilder as relb } from '@datacapy/server'
 *
 *   relations: {
 *     participant: relb.belongsToOne('surveyParticipant').key('participantId'),
 *     responses: relb.hasMany('surveyResponse').key('surveyId').autoPopulate(false),
 *   }
 */
export class RepoRelationBuilder extends RepoConfigBuilder<RepoRelationConfig> {
  private config: RepoRelationConfig

  private constructor(type: string, repo: string) {
    super()
    this.config = { repo, type }
  }

  /** One related document; this document holds its key: `belongsToOne('author').key('authorId')`. */
  static belongsToOne(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('belongsToOne', repo)
  }

  /** Many related documents; this document holds an array of their keys: `belongsToMany('tag').key('tagIds')`. */
  static belongsToMany(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('belongsToMany', repo)
  }

  /** One related document that holds this document's key: `hasOne('profile').key('authorId')`. */
  static hasOne(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('hasOne', repo)
  }

  /** Many related documents that hold this document's key: `hasMany('book').key('authorId')`. */
  static hasMany(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('hasMany', repo)
  }

  /** Like `hasMany`, but loads only the number of related documents. */
  static hasManyCount(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('hasManyCount', repo)
  }

  /** `belongsToOne` for related documents embedded inside one document of the named repo. */
  static embeddedBelongsToOne(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('embeddedBelongsToOne', repo)
  }

  /** `belongsToMany` for related documents embedded inside a document of the named repo. */
  static embeddedBelongsToMany(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('embeddedBelongsToMany', repo)
  }

  /** `hasOne` for related documents embedded inside a document of the named repo. */
  static embeddedHasOne(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('embeddedHasOne', repo)
  }

  /** `hasMany` for related documents embedded inside a document of the named repo. */
  static embeddedHasMany(repo: string): RepoRelationBuilder {
    return new RepoRelationBuilder('embeddedHasMany', repo)
  }

  /**
   * The field holding the link. On `belongsTo*` it is on this repo's documents; on `has*` it is on the
   * related documents. It points at the other side's `_id` unless `pkey` says otherwise.
   */
  key(key: string): this {
    this.config.key = key
    return this
  }

  /** Composite link, as `{ fieldOnThisDocument: fieldOnRelatedDocument }`. */
  keys(keys: { [sourceField: string]: string }): this {
    this.config.keys = keys
    return this
  }

  /** The field `key` points at. Default `'_id'`. */
  pkey(pkey: string): this {
    this.config.pkey = pkey
    return this
  }

  /** Field the result is written to. Defaults to the key the relation is declared under. */
  alias(alias: string): this {
    this.config.alias = alias
    return this
  }

  /** Path of the nested object(s) the relation is loaded onto. */
  docPath(docPath: string): this {
    this.config.docPath = docPath
    return this
  }

  /** Path to the related objects inside the related documents. */
  docPathRelated(docPathRelated: string): this {
    this.config.docPathRelated = docPathRelated
    return this
  }

  /** Extra filter applied to the related documents. */
  query(query: unknown): this {
    this.config.query = query
    return this
  }

  /** Projection for the related documents: `{ field: 1 }` to include or `{ field: 0 }` to exclude. */
  fields(fields: { [field: string]: number }): this {
    this.config.fields = fields
    return this
  }

  /** How many times this relation may repeat down a chain. Default 0. */
  recursion(recursion: number): this {
    this.config.recursion = recursion
    return this
  }

  /** Load on every read. Off unless declared: otherwise ask with `populate: { alias: true }`. */
  autoPopulate(autoPopulate: boolean = true): this {
    this.config.autoPopulate = autoPopulate
    return this
  }

  /** Strip private fields from the related documents. */
  filterPrivate(filterPrivate: boolean = true): this {
    this.config.filterPrivate = filterPrivate
    return this
  }

  /** Which of the related repo's own relations to load. */
  populate(populate: { [relation: string]: boolean } | boolean): this {
    this.config.populate = populate
    return this
  }

  /** Maximum related documents per parent. Populating a list then runs one query per parent. */
  limit(limit: number): this {
    this.config.limit = limit
    return this
  }

  /** Related documents to skip. */
  skip(skip: number): this {
    this.config.skip = skip
    return this
  }

  /** Order of the related documents, such as `{ publishedAt: -1 }`. */
  sort(sort: { [field: string]: number }): this {
    this.config.sort = sort
    return this
  }

  /** The plain config. Not needed in a repo config, which accepts the builder. */
  build(): RepoRelationConfig {
    return { ...this.config }
  }
}
