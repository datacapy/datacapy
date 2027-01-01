import clone = require('clone')
import { ModelManagerConfig, Logger } from 'model-manager'
import { DataSourceContext } from 'data-source/context'
import { DataSourceRegistry } from 'data-source/registry'
import {
  DataSourceInterface,
  QuerySelection,
  QuerySelectionOptions,
  QueryUpdate,
  QueryPersistResult,
  QueryPersistResultInsertMany,
  QueryPersistResultInsertOne,
  QueryPersistResultUpsert,
  QueryPersistResultBulk,
  BulkWriteOp,
  IndexSpec,
  IndexOptions,
} from 'data-source/interface'
import Schema, { SchemaSpec, ObjectPathAccessor } from '@datacapy/schema'
import Service from 'service'
import { RepoPopulator, RepoRelationConfig } from 'repo/populator'
import { RepoErrorValidation } from './error'
import { RepoIndexConfig } from './index-config'
import { RepoConfigBuilder } from './builder/builder-base'
import { RepoIndexBuilder } from './builder/index-builder'
import { RepoRelationBuilder } from './builder/relation-builder'
import { RepoQueryOptions } from './query-options'
import { RepoTransactionRunner } from './transaction-runner'
import { RepoQueryGuard } from './query-guard'
import { RepoWritePreparer } from './write-preparer'
import { TYPE_HINT_TIMESTAMP } from './type-hints'

export interface TransactionOptions {
  /** Total tries including the first. Default 3; 1 disables retry. */
  maxAttempts?: number
  /** Delay in ms before retry n (last value reused). Default is randomised 20-100ms scaled by attempt. */
  backoffMs?: number[]
}

export interface RepoConfig {
  model?: ModelManagerConfig
  /** Primary key field. Default `'_id'`. */
  pkey?: string
  /** Name used to register and look up the repo. */
  name?: string
  /**
   * Logical datasource role resolved against `ModelManager`'s configured datasources (directly or
   * through one `dataSourceAliases` hop). Unset uses `defaultDataSource`. An unresolved role throws
   * during `init()`.
   */
  dataSource?: string
  /** Collection or table name. Defaults to `name`. */
  collectionName?: string
  /** Schema every query and write is checked against. Build it with `SchemaBuilder`. */
  schema?: Schema | SchemaSpec
  /** Indexes keyed by name. Build them with `RepoIndexBuilder`. */
  indexes?: { [key: string]: RepoIndexConfig } | Array<RepoIndexConfig>
  /** Create the indexes during `init`. Default `true`. */
  autoIndex?: boolean
  /** Relations keyed by alias. Build them with `RepoRelationBuilder`. */
  relations?: { [key: string]: RepoRelationConfig }
  populator?: RepoPopulator
  constructors?: { [key: string]: Function } | Array<Function>
  schemas?: { [key: string]: Schema } | Array<Schema>
  repos?: { [key: string]: Repo<any> } | Array<Repo<any>>
  services?: { [key: string]: Service } | Array<Service>
  /**
   * Exclude documents with a non null `deletedAt` from find, count and update, and make deletes set it.
   * The schema must declare `deletedAt: sb.date().default(null)`.
   */
  softDelete?: boolean
  /** Top-level query keys that are not schema fields but are intended, so they are not reported as unknown. */
  allowedQueryFields?: string[]
  /**
   * What a query on a top-level key that is not a schema field does. `'warn'` (default) logs on
   * reads outside production. `'error'` throws `RepoErrorValidation` on reads, updates and deletes.
   */
  unknownQueryKeys?: 'warn' | 'error'
}

// What a repo accepts: `RepoConfig` with `repib` / `relb` builders allowed wherever the plain
// index or relation config is. The repo builds them in its constructor, so `repo.config` is a `RepoConfig`.
export interface RepoConfigInput extends Omit<
  RepoConfig,
  'indexes' | 'relations'
> {
  indexes?:
    | { [key: string]: RepoIndexConfig | RepoIndexBuilder }
    | Array<RepoIndexConfig | RepoIndexBuilder>
  relations?: { [key: string]: RepoRelationConfig | RepoRelationBuilder }
}

/**
 * Stores and queries the documents of one collection. Every read and write is checked against the schema.
 *
 * Subclass it and pass the config to `super`. Register the instance with `ModelManager`, which injects the
 * datasource, schemas and other repos; a repo cannot query before that.
 *
 * ```ts
 * import { Repo, SchemaBuilder as sb, RepoIndexBuilder as repib, RepoRelationBuilder as relb } from '@datacapy/om'
 *
 * class RepoBook extends Repo<Book> {
 *   constructor() {
 *     super({
 *       name: 'book',
 *       dataSource: 'db',
 *       schema: sb.schema('book').shape({
 *         authorId: sb.string().required(),
 *         publishedAt: sb.date().required(),
 *       }),
 *       indexes: { publishedAt: repib.asc('publishedAt').timestamp() },
 *       relations: { author: relb.belongsToOne('author').key('authorId') },
 *     })
 *   }
 * }
 * ```
 *
 * Traps:
 * - Relations do not load unless asked for: pass `{ populate: { author: true } }` or declare `.autoPopulate()`.
 * - Reads return private fields unless you pass `{ filterPrivate: true }`.
 * - Encrypted fields stay ciphertext unless you pass `{ decrypt: true }`.
 */
export class Repo<T> {
  initialised: boolean
  config: RepoConfig
  name: string
  dataSource?: DataSourceInterface
  schema?: Schema
  populator?: RepoPopulator
  schemas: Record<string, Schema | any>
  repos: Record<string, Repo<any>>
  constructors: Record<string, Function>
  services: Record<string, Service>
  relationPaths: Array<string>
  logger: Logger
  modelManager?: any // ModelManager instance for dynamic datasource resolution
  private readonly transactionRunner = new RepoTransactionRunner(this)
  private readonly queryGuard = new RepoQueryGuard(this)
  private readonly writePreparer = new RepoWritePreparer(this, this.queryGuard)

  constructor(options?: RepoConfigInput) {
    this.initialised = false

    this.config = (options ? options : {}) as RepoConfig
    this.config.model = this.config.model ? this.config.model : {} // The main config is injected here
    this.config.pkey = this.config.pkey ? this.config.pkey : '_id'
    this.config.name = this.config.name ? this.config.name : ''
    this.config.dataSource = this.config.dataSource
      ? this.config.dataSource
      : ''
    this.config.collectionName = this.config.collectionName
      ? this.config.collectionName
      : this.config.name
    this.config.schema = this.config.schema ? this.config.schema : {}
    this.config.indexes = this.config.indexes ? this.config.indexes : []
    this.config.autoIndex =
      this.config.autoIndex !== undefined ? this.config.autoIndex : true
    this.config.relations = this.config.relations ? this.config.relations : {}
    this.config.schemas = this.config.schemas ? this.config.schemas : {}
    this.config.repos = this.config.repos ? this.config.repos : {}
    this.config.constructors = this.config.constructors
      ? this.config.constructors
      : {}
    this.config.services = this.config.services ? this.config.services : {}
    this.config.softDelete = this.config.softDelete
      ? this.config.softDelete
      : false
    this.buildConfigBuilders()

    this.logger = console

    this.name = this.config.name ? this.config.name : this.constructor.name

    this.populator = this.config.populator

    this.schemas = {}
    this.repos = {}
    this.constructors = {}
    this.services = {}

    if (this.config.schemas) this.addSchemas(this.config.schemas)
    if (this.config.repos) this.addRepos(this.config.repos)
    if (this.config.constructors) this.addConstructors(this.config.constructors)
    if (this.config.services) this.addServices(this.config.services)

    // Compile an array of relation aliases which can be used to strip relations of populated docs before saving
    this.relationPaths = []
    this.compileRelationPaths()
  }

  // Replace any repib / relb builders in the config with the plain config they build
  private buildConfigBuilders() {
    const build = <C>(value: C | RepoConfigBuilder<C>): C =>
      value instanceof RepoConfigBuilder ? value.build() : value
    const { indexes, relations } = this.config
    if (Array.isArray(indexes)) {
      this.config.indexes = indexes.map(build)
    } else if (indexes) {
      for (const key of Object.keys(indexes)) indexes[key] = build(indexes[key])
    }
    if (relations) {
      for (const key of Object.keys(relations))
        relations[key] = build(relations[key])
    }
  }

  /** Replaces the logger. `ModelManager` calls this during init. */
  setLogger<T extends Logger>(logger: T) {
    this.logger = logger
  }

  /** Builds the schema and, when `autoIndex` is on (the default), creates the declared indexes. */
  async init(context?: import('data-source/context').DataSourceContext) {
    if (!this.initialised) {
      var promises: Promise<any>[] = []
      if (!this.schema) {
        this.initSchema()
        if (this.config.autoIndex && this.hasIndexes())
          promises.push(this.createIndexes(context))
      }
      await Promise.all(promises)
      this.initialised = true
    }
  }

  compileRelationPaths() {
    const relations =
      typeof this.config.relations == 'object' ? this.config.relations : {}
    Object.keys(relations).forEach((alias) => {
      if (typeof this.config.relations == 'object') {
        let relation = this.config.relations[alias]
        // set 'alias' in the relation config if not set
        // - the alias name is usually defined by the relation config as a the config element key but the alias value
        // - needs to be available within the relation config itself so it can be passed around
        if (relation.alias == undefined)
          this.config.relations[alias].alias = alias
        let docPath = relation.docPath ? relation.docPath : null
        let aliasPath = docPath
          ? docPath + '.' + relation.alias
          : relation.alias
        if (aliasPath !== undefined) {
          this.relationPaths.push(aliasPath)
        }
      }
    })
  }

  initSchema() {
    if (!this.schema) {
      const repoName =
        this.config.name != undefined ? this.config.name : this.constructor.name
      if (this.config.schema instanceof Schema) {
        this.schema = this.config.schema
      } else if (this.config.schema && Object.keys(this.config.schema).length) {
        this.schema = new Schema(this.config.schema)
      } else if (this.schemas[repoName]) {
        // If schema is not specified explicitly use the schema with the same name from the schema list
        this.schema = this.schemas[repoName]
      } else {
        // No schema defined - use empty schema
        this.schema = new Schema()
      }
      if (this.schema) {
        this.schema.addConstructors(this.constructors)
        this.schema.addSchemas(this.schemas)
      }
    }
  }

  /** The name other repos, services and relations use to look this repo up. */
  getName(): string {
    // If repo name == 'Repo' then we are most likely using the name of the default repo constructor.
    // This can cause problems because repositories are referred to by name in the model and if we have multiple
    // repositories named 'Repo' we could not be sure which one we are working with
    // For this reason we do not permit a repository to be named 'Repo'
    if (this.name == 'Repo')
      throw new Error(
        'Repo name not configured - ' +
          'you must specify a repo name when using the default repo constructor'
      )
    return this.name
  }

  getPopulator() {
    return this.populator
      ? this.populator
      : (this.populator = new RepoPopulator())
  }

  setPopulator(populator: RepoPopulator) {
    this.populator = populator
  }

  setModelManager(modelManager: any) {
    this.modelManager = modelManager
  }

  addConstructor<T extends Function>(value: T) {
    this.constructors[value.name] = value
  }

  getConstructor(constructorName: string): Function | null {
    return this.constructors[constructorName]
      ? this.constructors[constructorName]
      : null
  }

  addConstructors<T extends Function>(
    constructors: Array<T> | Record<string, T>
  ) {
    // could be an array of constructor functions or a object map
    var constructorsArray = Array.isArray(constructors)
      ? constructors
      : Object.values(constructors)
    constructorsArray.forEach((construct) => this.addConstructor(construct))
  }

  addSchema<T extends Schema>(schema: T) {
    this.schemas[schema.getName()] = schema
  }

  getSchema<T extends Schema>(name: string): T | null {
    return this.schemas[name] ? this.schemas[name] : null
  }

  addSchemas(schemas: Array<Schema> | { [key: string]: Schema }) {
    // could be an array of schema docs functions or a object map
    var schemasArray = Array.isArray(schemas) ? schemas : Object.values(schemas)
    schemasArray.forEach((schema) => this.addSchema(schema))
  }

  addRepo<T extends Repo<any>>(repo: T) {
    this.repos[repo.getName()] = repo
  }

  /** Returns a registered repo by name, or `undefined` if none has that name. */
  getRepo<T extends Repo<any>>(name: string): T {
    return this.repos[name] as T
  }

  addRepos<T extends Object>(repos: Array<Repo<T>> | Record<string, Repo<T>>) {
    // could be an array of repo docs or a object map
    var reposArray = Array.isArray(repos) ? repos : Object.values(repos)
    reposArray.forEach((repo) => this.addRepo(repo))
  }

  addService(service: Service) {
    this.services[service.getName()] = service
  }

  /** Returns a registered service by name, or `undefined` if none has that name. */
  getService(name): Service {
    return this.services[name]
  }

  addServices(services: Array<Service> | { [key: string]: Service }) {
    // could be an array of repo docs or a object map
    var servicesArray = Array.isArray(services)
      ? services
      : Object.values(services)
    servicesArray.forEach((service) => this.addService(service))
  }

  /** Drops the whole collection. This deletes every document, including soft-deleted ones. */
  async drop(context?: import('data-source/context').DataSourceContext) {
    if (!this.config.collectionName) return
    return this.withDataSource(context, (dataSource) =>
      dataSource.drop(this.config.collectionName)
    )
  }

  /**
   * Get datasource with dynamic resolution support. Prefer `withDataSource`: each call here must be
   * paired with `releaseDataSource` in a `finally` block.
   * Resolves datasource based on config and optional context.
   *
   * @param context - Optional context for dynamic resolution
   * @returns DataSource instance
   */
  async getDataSource(
    context?: import('data-source/context').DataSourceContext
  ): Promise<DataSourceInterface> {
    // An active datasource (typically a transaction lease bound via transaction()) always
    // takes precedence - this is what lets every nested repo.xxx({ context }) call within one
    // transaction resolve the same lease, bypassing the registry entirely and with no extra
    // ref-count churn.
    const activeDataSource = context?.getActiveDataSource?.(
      this.config.dataSource
    )
    if (activeDataSource) {
      return activeDataSource
    }

    const isDynamic = this.dataSource?.isDynamic?.()

    // Static route: not a dynamic datasource
    if (!isDynamic) {
      if (this.dataSource) {
        return this.dataSource
      }
      throw new Error(
        `No static datasource configured for repo: ${this.getName()}. ` +
          'Register the repo with ModelManager and await init() before using it'
      )
    }

    // Dynamic route: datasource is dynamic
    if (!this.modelManager) {
      throw new Error(
        `ModelManager not set for dynamic datasource resolution in repo: ${this.getName()}`
      )
    }

    // Get context entry for this specific datasource
    const dataSourceName = this.config.dataSource
    const entry = context?.getForDataSource(dataSourceName)

    if (!entry?.lookupKey && !entry?.dataSourceKey) {
      throw new Error(
        `No datasource context provided for dynamic repo: ${this.getName()}. ` +
          `Provide context with lookupKey or dataSourceKey in query options.`
      )
    }

    return await this.modelManager.getDataSourceDynamic(dataSourceName, entry)
  }

  /**
   * Release a registry reference acquired via getDataSource(), if this repo's datasource is
   * dynamic. Safe to call unconditionally after every CRUD call and from transaction()'s
   * cleanup - it is a no-op for static (non-registry) datasources.
   */
  releaseDataSource(
    context?: import('data-source/context').DataSourceContext
  ): void {
    if (!this.dataSource?.isDynamic?.()) return
    // getDataSource() hands back an active lease without taking a ref, so there is none to release
    if (context?.getActiveDataSource?.(this.config.dataSource)) return
    const lookupKey = context?.getForDataSource?.(
      this.config.dataSource
    )?.lookupKey
    if (lookupKey) {
      this.modelManager?.dataSourceRegistry?.release(
        DataSourceRegistry.makeKey(this.config.dataSource, lookupKey)
      )
    }
  }

  /**
   * Runs `fn` with this repo's datasource and releases it afterwards, even when `fn` throws. Use it
   * for anything the repo has no method for, such as raw SQL.
   *
   * ```ts
   * await repo.withDataSource(context, (dataSource) => dataSource.drop('old_collection'))
   * ```
   *
   * Prefer this to `getDataSource`, which leaks a dynamic datasource unless paired with
   * `releaseDataSource`.
   */
  async withDataSource<R>(
    context: DataSourceContext | undefined,
    fn: (dataSource: DataSourceInterface) => Promise<R>
  ): Promise<R> {
    const dataSource = await this.getDataSource(context)
    try {
      return await fn(dataSource)
    } finally {
      this.releaseDataSource(context)
    }
  }

  /**
   * Runs `fn` inside a transaction on this repo's datasource, handling the full
   * acquire/lease/release/commit/rollback sequence in one place so no call site has to hand-roll
   * it:
   *
   * 1. Acquires the initial registry ref via getDataSource(context).
   * 2. Calls transactionStart() on it to obtain an exclusive lease, and derives a new context
   *    with that lease bound via context.withActiveDataSource() - the caller's own `context` is
   *    never mutated. `fn` is given this new context so every nested repo.xxx({ context }) call
   *    inside `fn` resolves the same lease (see getDataSource()), as long as it uses the context
   *    passed to `fn` rather than the outer one.
   * 3. Runs fn(txContext, lease).
   * 4. Commits on success; rolls back and rethrows on error.
   * 5. Always releases the initial registry ref in a finally block - regardless of whether
   *    fn/commit/rollback threw.
   *
   * On a MySQL deadlock (errno 1213) or lock wait timeout (1205) the whole of `fn` is re-run in a
   * fresh transaction, up to `options.maxAttempts` times (default 3), so `fn` must be safe to
   * re-run: keep side effects outside the database (email, files, events) until after it returns.
   */
  async transaction<R>(
    context: DataSourceContext,
    fn: (context: DataSourceContext, tx: DataSourceInterface) => Promise<R>,
    options: TransactionOptions = {}
  ): Promise<R> {
    return this.transactionRunner.run(context, fn, options)
  }

  /** Drops the collection, deleting every document, then recreates its indexes. */
  async reset(context?: import('data-source/context').DataSourceContext) {
    // This method drops the collection and re-creates it with indexes if any are defined
    await this.drop(context)
    if (this.config.autoIndex && this.hasIndexes()) {
      await this.createIndexes(context)
    }
  }

  hasIndexes(): boolean {
    return !!this.config.indexes && Object.keys(this.config.indexes).length > 0
  }

  /** Creates every index in the config. Throws if none are declared. */
  async createIndexes(
    context?: import('data-source/context').DataSourceContext
  ) {
    this.initSchema()
    if (!this.hasIndexes()) {
      throw new Error(
        `Repo "${this.config.collectionName}" has no indexes configured`
      )
    }
    for (let indexName in this.config.indexes) {
      var index = this.config.indexes[indexName]
      if (index.options == undefined) index.options = {}
      if (index.name) {
        index.options.name = index.name
      } else {
        index.options.name = indexName
      }
      await this.createIndex(
        index.spec,
        this.withDateTypeHints(index.spec, index.options),
        context
      )
    }
    return true
  }

  // Without a type hint MySQL indexes a date as text, and range queries compare it as text. Fields
  // the schema types as Date get the timestamp hint unless one is already set.
  private withDateTypeHints(
    spec: IndexSpec | string,
    options: IndexOptions
  ): IndexOptions {
    if (typeof options.typeHint === 'string') return options
    const fields = typeof spec === 'string' ? [spec] : Object.keys(spec)
    const dateFields = fields.filter(
      (field) => this.isDateField(field) && !options.typeHint?.[field]
    )
    if (dateFields.length === 0) return options
    const typeHint = { ...options.typeHint }
    for (const field of dateFields) typeHint[field] = TYPE_HINT_TIMESTAMP
    return { ...options, typeHint }
  }

  private isDateField(path: string): boolean {
    let node: any = this.schema?.getSpec()
    for (const part of path.split('.')) node = node?.[part]
    return node?.$type === Date
  }

  async createIndex(
    fieldOrSpec: IndexSpec | string,
    options?,
    context?: import('data-source/context').DataSourceContext
  ) {
    return this.withDataSource(context, async (dataSource) => {
      this.requireCollectionName()
      return dataSource.createIndex(
        this.config.collectionName,
        fieldOrSpec,
        options
      )
    })
  }

  async dropIndex(
    indexName: string,
    _options?,
    context?: import('data-source/context').DataSourceContext
  ) {
    return this.withDataSource(context, async (dataSource) => {
      this.requireCollectionName()
      return dataSource.dropIndex(this.config.collectionName, indexName)
    })
  }

  async dropIndexes(context?: import('data-source/context').DataSourceContext) {
    return this.withDataSource(context, async (dataSource) => {
      this.requireCollectionName()
      return dataSource.dropIndexes(this.config.collectionName)
    })
  }

  /**
   * Returns every matching document. An empty query matches all of them.
   *
   * The query uses MongoDB style operators and is validated against the schema; failure throws
   * `RepoErrorValidation`. Options include `sort`, `limit`, `skip`, `populate`, `filterPrivate` and `decrypt`.
   *
   * ```ts
   * await repo.find(
   *   { publishedAt: { $gte: from, $lte: to } },
   *   { sort: { publishedAt: -1 }, limit: 20, populate: { author: true } }
   * )
   * ```
   */
  async find(query?: QuerySelection, options?: RepoQueryOptions): Promise<T[]> {
    this.initSchema()

    if (this.schema == undefined) {
      throw new Error('No data schema initialised')
    }
    this.requireCollectionName()

    const optionsAll = this.normalizeFindOptions(options ? options : {})
    const optionsPropagate = this.getPropagateOptions(optionsAll)

    const docs = await this.withDataSource(
      options?.context,
      async (dataSource) => {
        const optionsQuery = this.getQueryOptions(optionsAll)

        query = query ? query : {}
        query = this.queryGuard.applySoftDeleteFilter(query, options)
        this.queryGuard.warnUnknownQueryKeys(query)
        let errors = await this.validateQuery(query, options)
        if (errors) throw new RepoErrorValidation(errors)

        return dataSource.find(this.config.collectionName, query, optionsQuery)
      }
    )

    return this.findPopulate(docs, optionsPropagate)
  }

  /** Like `find`, but returns the first match, or nothing when there is none. It does not throw for a miss. */
  async findOne(
    query?: QuerySelection,
    options?: RepoQueryOptions
  ): Promise<T> {
    this.initSchema()

    this.requireCollectionName()

    const optionsAll = this.normalizeFindOptions(options ? options : {})
    const optionsPropagate = this.getPropagateOptions(optionsAll)

    const docs = await this.withDataSource(
      options?.context,
      async (dataSource) => {
        const optionsQuery = this.getQueryOptions(optionsAll)

        query = query ? query : {}
        query = this.queryGuard.applySoftDeleteFilter(query, options)
        this.queryGuard.warnUnknownQueryKeys(query)
        let errors = await this.validateQuery(query, options)
        if (errors) throw new RepoErrorValidation(errors)

        return dataSource.findOne(
          this.config.collectionName,
          query,
          optionsQuery
        )
      }
    )

    return this.findPopulate(docs, optionsPropagate)
  }

  /** Counts matching documents. Soft-deleted documents are excluded unless `includeDeleted` is set. */
  async count(
    query?: QuerySelection,
    options?: RepoQueryOptions
  ): Promise<number> {
    this.initSchema()

    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      query = query ? query : {}
      query = this.queryGuard.applySoftDeleteFilter(query, options)
      this.queryGuard.warnUnknownQueryKeys(query)
      let errors = await this.validateQuery(query, options)
      if (errors) throw new RepoErrorValidation(errors)

      return dataSource.count(this.config.collectionName, query, options)
    })
  }

  /** Counts matching documents for each distinct combination of `groupFields`. The query is not validated. */
  async groupCount(
    groupFields: string[],
    query?: QuerySelection,
    options?: RepoQueryOptions
  ): Promise<Array<{ _id: any; count: number }>> {
    this.initSchema()

    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      query = query ? query : {}
      query = this.queryGuard.applySoftDeleteFilter(query, options)
      this.queryGuard.rejectUnknownQueryKeys(query)
      return dataSource.groupCount(
        this.config.collectionName,
        groupFields,
        query
      )
    })
  }

  /** Returns matching documents grouped by `groupFields`. The query is not validated. */
  async findGroup(
    groupFields: string[],
    query?: QuerySelection,
    options?: RepoQueryOptions
  ) {
    this.initSchema()

    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      query = query ? query : {}
      query = this.queryGuard.applySoftDeleteFilter(query, options)
      this.queryGuard.rejectUnknownQueryKeys(query)
      return dataSource.findGroup(
        this.config.collectionName,
        groupFields,
        query
      )
    })
  }

  private requireCollectionName() {
    if (this.config.collectionName == undefined) {
      throw new Error(
        `No collection name provided for repo: ${this.name}. Set \`name\` or \`collectionName\` in its config`
      )
    }
  }

  private normalizeFindOptions(options: RepoQueryOptions) {
    var options = options ? { ...options } : {}
    options.skipValidation =
      options.skipValidation !== undefined ? options.skipValidation : false
    options.filterPrivate =
      options.filterPrivate !== undefined ? options.filterPrivate : false
    options.populate =
      options.populate !== undefined ? options.populate : undefined
    return options
  }

  private getQueryOptions(options) {
    var queryOptions: QuerySelectionOptions = options ? { ...options } : {}
    if (queryOptions.filterPrivate !== undefined)
      delete queryOptions.filterPrivate
    if (queryOptions.populate !== undefined) delete queryOptions.populate
    if (queryOptions.decrypt !== undefined) delete queryOptions.decrypt
    return queryOptions
  }

  private getPropagateOptions(options) {
    // Get find options that should propagate (with query options removed)
    options = options ? options : {}
    return {
      filterPrivate: options.filterPrivate,
      populate: options.populate,
      decrypt: options.decrypt,
      context: options.context,
    }
  }

  private async findPopulate(docs: any, options: any) {
    if (options.filterPrivate && this.schema) {
      docs = this.schema.filterPrivate(docs, 'read')
    }
    docs = docs && this.schema ? this.schema.applyTransients(docs) : docs
    if (docs && this.schema) {
      docs = await this.schema.applyDecrypt(docs, {
        include: options.decrypt === true ? 'all' : 'eager',
      })
    }
    const populateResult =
      options.populate === false ? docs : this.populateAll(docs, options)
    return populateResult
  }

  /**
   * Decrypt every encrypted field of docs read without `decrypt: true`.
   * Safe on already decrypted docs: values that are not envelopes pass through.
   */
  async decrypt<D extends Partial<T> | Partial<T>[]>(docs: D): Promise<D> {
    this.initSchema()
    if (!docs || !this.schema) return docs
    return this.schema.applyDecrypt(docs, { include: 'all' })
  }

  /** Loads every relation that is `autoPopulate` or enabled in `options.populate`. Mutates `docs`. */
  async populateAll(docs: Partial<T>[], options?: RepoQueryOptions) {
    return this.getPopulator().populateAll(this, docs, options)
  }

  /** Loads one relation, by alias or config, onto documents you already have. Mutates them. */
  async populate(
    relation: RepoRelationConfig | string,
    docs?: Partial<T>[],
    options?: RepoQueryOptions
  ) {
    return this.getPopulator().populate(this, relation, docs, options)
  }

  /** Validates every document before writing any. Throws `RepoErrorValidation`. */
  async insertMany(
    docs: Partial<T>[],
    options?
  ): Promise<QueryPersistResultInsertMany> {
    this.initSchema()

    if (this.schema == undefined) {
      throw new Error('No schema provided')
    }
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      docs = Array.prototype.slice.call(docs) // We use Array.slice() to make a copy of the original args
      docs = this.stripTransients(docs)

      if (options && options.filterPrivate) {
        docs = this.schema.filterPrivate(docs, 'write')
      }

      docs = await this.schema.applyEncrypt(docs)

      var validateResult = await this.schema.validate(docs)
      if (!validateResult.isValid) {
        throw new RepoErrorValidation(validateResult.errors)
      }

      return dataSource.insertMany(this.config.collectionName, docs, options)
    })
  }

  /**
   * Validates and inserts one document. Throws `RepoErrorValidation`.
   *
   * Pass `{ filterPrivate: true }` when `doc` comes from a client, to strip fields it may not write.
   * The argument is copied, not mutated.
   */
  async insertOne(
    doc: Partial<T>,
    options?
  ): Promise<QueryPersistResultInsertOne> {
    this.initSchema()

    if (this.schema == undefined) {
      throw new Error('No schema provided')
    }
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      doc = await this._insertOnePrepare(doc, options)

      return dataSource.insertOne(this.config.collectionName, doc, options)
    })
  }

  async _insertOnePrepare(doc: Partial<T>, options?): Promise<Partial<T>> {
    return this.writePreparer.insertOne(doc, options)
  }

  async _updatePrepare(
    filter: QuerySelection,
    update: QueryUpdate,
    options?
  ): Promise<{
    f: QuerySelection
    u: QueryUpdate
    o?
  }> {
    return this.writePreparer.update(filter, update, options)
  }

  /** Applies `update` to every match. Takes update operators such as `{ $set: { title } }`, not a bare document. */
  async updateMany(
    filter: QuerySelection,
    update: QueryUpdate,
    options?
  ): Promise<QueryPersistResult> {
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const { f, u, o } = await this._updatePrepare(filter, update, options)
      return dataSource.updateMany(this.config.collectionName, f, u, o)
    })
  }

  /**
   * Applies `update` to the first match.
   *
   * Takes update operators, not a bare document: `updateOne({ _id }, { $set: { title } })`. The values in
   * `$set` and `$setOnInsert` are validated. Pass `{ filterPrivate: true }` for client input.
   */
  async updateOne(
    filter: QuerySelection,
    update: QueryUpdate,
    options?
  ): Promise<QueryPersistResult> {
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const { f, u, o } = await this._updatePrepare(filter, update, options)
      return dataSource.updateOne(this.config.collectionName, f, u, o)
    })
  }

  /** Like `updateMany`, but inserts a document when nothing matches. */
  async upsertMany(
    filter: QuerySelection,
    update: QueryUpdate,
    options?
  ): Promise<QueryPersistResultUpsert> {
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const { f, u, o } = await this._updatePrepare(filter, update, options)
      return dataSource.upsertMany(this.config.collectionName, f, u, o)
    })
  }

  /** Like `updateOne`, but inserts a document when nothing matches. */
  async upsertOne(
    filter: QuerySelection,
    update: QueryUpdate,
    options?
  ): Promise<QueryPersistResultUpsert> {
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const { f, u, o } = await this._updatePrepare(filter, update, options)
      return dataSource.upsertOne(this.config.collectionName, f, u, o)
    })
  }

  /** Atomically increments the named counter for this collection and returns the new value. */
  async incrementCounter(counterName: string, options?): Promise<number> {
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      return dataSource.incrementCounter(
        this.config.collectionName,
        counterName,
        options
      )
    })
  }

  async _deletePrepare(
    filter: QuerySelection,
    options?
  ): Promise<{ f: QuerySelection; o? }> {
    return this.writePreparer.delete(filter, options)
  }

  /** Deletes every match. With `softDelete` this sets `deletedAt` instead, unless `forceHardDelete` is set. */
  async deleteMany(
    filter: QuerySelection,
    options?
  ): Promise<QueryPersistResult> {
    if (this.config.softDelete && !options?.forceHardDelete) {
      return this.updateMany(
        filter,
        { $set: { deletedAt: new Date() } },
        options
      )
    }

    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const { f, o } = await this._deletePrepare(filter, options)
      return dataSource.deleteMany(this.config.collectionName, f, o)
    })
  }

  /** Deletes the first match. With `softDelete` this sets `deletedAt` instead, unless `forceHardDelete` is set. */
  async deleteOne(
    filter: QuerySelection,
    options?
  ): Promise<QueryPersistResult> {
    if (this.config.softDelete && !options?.forceHardDelete) {
      return this.updateOne(
        filter,
        { $set: { deletedAt: new Date() } },
        options
      )
    }

    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const { f, o } = await this._deletePrepare(filter, options)
      return dataSource.deleteOne(this.config.collectionName, f, o)
    })
  }

  async _bulkWritePrepare(
    ops: BulkWriteOp<Partial<T>>[],
    options?
  ): Promise<BulkWriteOp[]> {
    return this.writePreparer.bulkWrite(ops, options)
  }

  /** Runs several writes in one call. All operations are validated first, so one invalid op means none run. */
  async bulkWrite(
    ops: BulkWriteOp<Partial<T>>[],
    options?
  ): Promise<QueryPersistResultBulk> {
    this.requireCollectionName()

    return this.withDataSource(options?.context, async (dataSource) => {
      const preparedOps = await this._bulkWritePrepare(ops, options)

      return dataSource.bulkWrite(
        this.config.collectionName,
        preparedOps,
        options
      )
    })
  }

  /** Returns the validation errors for `query`, or `undefined` when it is valid. */
  async validateQuery(query?: QuerySelection, options?: RepoQueryOptions) {
    return this.queryGuard.validateQuery(query, options)
  }

  stripTransients(docs: Partial<T> | Partial<T>[], iteratorType?: string) {
    this.initSchema()

    if (this.schema) {
      iteratorType = iteratorType == 'iteratePaths' ? 'iteratePaths' : 'iterate'

      var newdocs = clone(docs) // We will be deleting relations so we need to work on a copy
      var isArray = Array.isArray(newdocs)
      var newdocs = isArray ? newdocs : [newdocs]

      this.relationPaths.forEach(function (relationPath) {
        ObjectPathAccessor.unsetPath('*.' + relationPath, newdocs)
      })

      newdocs = this.schema.stripTransients(newdocs, iteratorType)

      return isArray ? newdocs : newdocs.pop()
    }

    return docs
  }
}
