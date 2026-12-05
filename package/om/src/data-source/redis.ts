import {
  DataSourceInterface,
  QuerySelection,
  QuerySelectionOptions,
  QueryUpdate,
  IndexSpec,
  IndexOptions,
  QueryPersistResult,
  QueryPersistResultInsertMany,
  QueryPersistResultInsertOne,
  QueryPersistResultUpsert,
  BulkWriteOp,
  QueryPersistResultBulk,
} from './interface'
import { RedisQueryMatcher } from './redis/redis-query-matcher'
import { RedisUpdateApplier } from './redis/redis-update-applier'
import { RedisTransactionLease } from './redis/redis-transaction-lease'

export interface DataSourceRedisConfig {
  url?: string
  host?: string
  port?: number
  password?: string
  db?: number
  keyPrefix?: string
  options?: Record<string, any>
  /**
   * When false, the per-collection ids SET ({collection}:ids) is not maintained.
   * All write operations still work, but collection-scan queries (find/count/etc.
   * without an _id filter) return empty results, and drop() uses SCAN instead of
   * smembers. Use false for id-only lookup caches to avoid accumulating stale ids.
   * Defaults to true.
   */
  trackIds?: boolean
}

export interface DataSourceRedisStats {
  connected: boolean
  keys: number
  memory: string
}

type Redis = any

export class DataSourceRedis implements DataSourceInterface {
  protected config: DataSourceRedisConfig
  private client: Redis
  private subscriber: Redis | null = null
  private duplicates: Set<Redis> = new Set()
  public connected: boolean = false
  // Count of currently outstanding RedisTransactionLease instances issued by
  // transactionStart(). Mirrors DataSourceMysql.activeLeaseCount - see mysql.ts.
  private activeLeaseCount = 0
  private readonly matcher = new RedisQueryMatcher()
  private readonly updateApplier = new RedisUpdateApplier(this.matcher)

  constructor(config: DataSourceRedisConfig) {
    this.config = config ?? {}
    this.client = null
  }

  async connect(): Promise<DataSourceInterface> {
    try {
      require.resolve('ioredis')
    } catch (e) {
      console.error('DataSourceRedis requires "ioredis" module to be installed')
      process.exit()
    }

    const IORedis = require('ioredis')
    // Exclude trackIds — it is not an ioredis option
    const {
      url,
      options: extraOptions,
      keyPrefix,
      trackIds: _trackIds,
      ...rest
    } = this.config
    const connectOptions = {
      keyPrefix,
      ...extraOptions,
      ...(url ? {} : rest),
    }

    this.client = url
      ? new IORedis(url, connectOptions)
      : new IORedis(connectOptions)

    this.client.on('ready', () => {
      this.connected = true
    })
    this.client.on('error', () => {
      this.connected = false
    })
    this.client.on('close', () => {
      this.connected = false
    })

    return this
  }

  // ─── Key helpers ──────────────────────────────────────────────────────────

  private docKey(collectionName: string, id: string | number): string {
    return `${collectionName}:doc:${id}`
  }

  private idsKey(collectionName: string): string {
    return `${collectionName}:ids`
  }

  // ─── Document loading ─────────────────────────────────────────────────────

  private async loadDocs(
    collectionName: string,
    query?: QuerySelection
  ): Promise<Record<string, any>[]> {
    const targetIds = this.matcher.extractIdFilter(query)

    // When id tracking is disabled, full-collection scans are not supported
    if (!targetIds && this.config.trackIds === false) return []

    const ids: (string | number)[] = targetIds
      ? targetIds
      : await this.client.smembers(this.idsKey(collectionName))

    if (ids.length === 0) return []

    const keys = ids.map((id) => this.docKey(collectionName, id))
    const raw: (string | null)[] = await this.client.mget(...keys)

    const docs: Record<string, any>[] = []
    for (const str of raw) {
      if (str !== null) docs.push(JSON.parse(str))
    }
    return docs
  }

  // ─── Read operations ──────────────────────────────────────────────────────

  async find(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string, any>[]> {
    const docs = await this.loadDocs(collectionName, query)
    const filtered = docs.filter((doc) => this.matcher.matchesQuery(doc, query))
    return this.matcher.applyOptions(filtered, options ?? {})
  }

  async findOne(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string, any>> {
    const results = await this.find(collectionName, query, {
      ...options,
      limit: 1,
    })
    return results[0] ?? null
  }

  async findGroup(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string, any>[]> {
    const docs = await this.find(collectionName, query, options)
    const seen = new Map<string, Record<string, any>>()
    for (const doc of docs) {
      const key = groupFields
        .map((f) => this.matcher.getNestedValue(doc, f))
        .join('::')
      if (!seen.has(key)) seen.set(key, doc)
    }
    return Array.from(seen.values())
  }

  async count(
    collectionName: string,
    query?: QuerySelection,
    _options?: QuerySelectionOptions
  ): Promise<number> {
    const docs = await this.loadDocs(collectionName, query)
    return docs.filter((doc) => this.matcher.matchesQuery(doc, query)).length
  }

  async groupCount(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    const docs = await this.loadDocs(collectionName, query)
    const filtered = docs.filter((doc) => this.matcher.matchesQuery(doc, query))
    const counts = new Map<
      string,
      { _id: Record<string, any>; count: number }
    >()
    for (const doc of filtered) {
      const id: Record<string, any> = {}
      for (const f of groupFields) id[f] = this.matcher.getNestedValue(doc, f)
      const key = JSON.stringify(id)
      if (counts.has(key)) {
        counts.get(key).count++
      } else {
        counts.set(key, { _id: id, count: 1 })
      }
    }
    return Array.from(counts.values())
  }

  // ─── Write operations ─────────────────────────────────────────────────────

  private getWriter(writer?: Redis): Redis {
    return writer ?? this.client
  }

  async insertMany(
    collectionName: string,
    docs: any[],
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResultInsertMany> {
    const w = this.getWriter(writer)
    const ids: Record<number, any> = {}
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i]
      const id = doc._id
      ids[i] = id
      w.set(this.docKey(collectionName, id), JSON.stringify(doc))
      if (this.config.trackIds !== false) {
        w.sadd(this.idsKey(collectionName), String(id))
      }
      this.applyTtlIfConfigured(w, collectionName, id)
    }
    return { count: docs.length, ids }
  }

  async insertOne(
    collectionName: string,
    doc: any,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResultInsertOne> {
    const id = doc._id
    const w = this.getWriter(writer)
    w.set(this.docKey(collectionName, id), JSON.stringify(doc))
    if (this.config.trackIds !== false) {
      w.sadd(this.idsKey(collectionName), String(id))
    }
    this.applyTtlIfConfigured(w, collectionName, id)
    return { count: 1, id }
  }

  async updateMany(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResult> {
    const docs = await this.loadDocs(collectionName, querySelect)
    const matching = docs.filter((doc) =>
      this.matcher.matchesQuery(doc, querySelect)
    )
    const w = this.getWriter(writer)
    for (const doc of matching) {
      this.updateApplier.applyUpdate(doc, queryUpdate)
      w.set(this.docKey(collectionName, doc._id), JSON.stringify(doc))
      this.applyTtlIfConfigured(w, collectionName, doc._id)
    }
    return { count: matching.length }
  }

  async updateOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResult> {
    const docs = await this.loadDocs(collectionName, querySelect)
    const match = docs.find((doc) =>
      this.matcher.matchesQuery(doc, querySelect)
    )
    if (!match) return { count: 0 }
    this.updateApplier.applyUpdate(match, queryUpdate)
    const w = this.getWriter(writer)
    w.set(this.docKey(collectionName, match._id), JSON.stringify(match))
    this.applyTtlIfConfigured(w, collectionName, match._id)
    return { count: 1 }
  }

  async upsertMany(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResultUpsert> {
    const docs = await this.loadDocs(collectionName, filter)
    const matching = docs.filter((doc) =>
      this.matcher.matchesQuery(doc, filter)
    )
    if (matching.length > 0) {
      const w = this.getWriter(writer)
      for (const doc of matching) {
        this.updateApplier.applyUpdate(doc, update)
        w.set(this.docKey(collectionName, doc._id), JSON.stringify(doc))
        this.applyTtlIfConfigured(w, collectionName, doc._id)
      }
      return { count: matching.length, upsertedCount: 0 }
    }
    const insertDoc = {
      ...this._extractEqualityFields(filter),
      ...(update.$set ?? {}),
      ...(update.$setOnInsert ?? {}),
    }
    const insertResult = await this.insertOne(
      collectionName,
      insertDoc,
      _options,
      writer
    )
    return {
      count: insertResult.count,
      upsertedCount: insertResult.count,
      upsertedId: insertResult.id,
    }
  }

  async upsertOne(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResultUpsert> {
    const docs = await this.loadDocs(collectionName, filter)
    const match = docs.find((doc) => this.matcher.matchesQuery(doc, filter))
    if (match) {
      this.updateApplier.applyUpdate(match, update)
      const w = this.getWriter(writer)
      w.set(this.docKey(collectionName, match._id), JSON.stringify(match))
      this.applyTtlIfConfigured(w, collectionName, match._id)
      return { count: 1, upsertedCount: 0 }
    }
    const insertDoc = {
      ...this._extractEqualityFields(filter),
      ...(update.$set ?? {}),
      ...(update.$setOnInsert ?? {}),
    }
    const insertResult = await this.insertOne(
      collectionName,
      insertDoc,
      _options,
      writer
    )
    return {
      count: insertResult.count,
      upsertedCount: insertResult.count,
      upsertedId: insertResult.id,
    }
  }

  // Counters are stored as raw Redis integer strings under docKey(collectionName, counterName),
  // not as JSON documents like every other collection here - INCR requires that. Always runs
  // against the real client (this.client), never a pipeline: INCR queued on a pipeline returns a
  // ChainableCommander, not the incremented value, so it cannot honour this method's contract of
  // returning the new number - see RedisTransactionLease.incrementCounter.
  async incrementCounter(
    collectionName: string,
    counterName: string,
    _options?: any
  ): Promise<number> {
    return this.client.incr(this.docKey(collectionName, counterName))
  }

  private _extractEqualityFields(filter: QuerySelection): Record<string, any> {
    const doc: Record<string, any> = {}
    for (const [key, val] of Object.entries(filter)) {
      // Logical operators such as $or are conditions, not fields of the new document
      if (key.startsWith('$')) continue
      if (val !== null && typeof val === 'object' && !Array.isArray(val))
        continue
      doc[key] = val
    }
    return doc
  }

  async deleteMany(
    collectionName: string,
    query: QuerySelection,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResult> {
    const docs = await this.loadDocs(collectionName, query)
    const matching = docs.filter((doc) => this.matcher.matchesQuery(doc, query))
    const w = this.getWriter(writer)
    for (const doc of matching) {
      w.del(this.docKey(collectionName, doc._id))
      if (this.config.trackIds !== false) {
        w.srem(this.idsKey(collectionName), String(doc._id))
      }
    }
    return { count: matching.length }
  }

  async deleteOne(
    collectionName: string,
    query: QuerySelection,
    _options?: any,
    writer?: Redis
  ): Promise<QueryPersistResult> {
    const docs = await this.loadDocs(collectionName, query)
    const match = docs.find((doc) => this.matcher.matchesQuery(doc, query))
    if (!match) return { count: 0 }
    const w = this.getWriter(writer)
    w.del(this.docKey(collectionName, match._id))
    if (this.config.trackIds !== false) {
      w.srem(this.idsKey(collectionName), String(match._id))
    }
    return { count: 1 }
  }

  // Always opens and owns its own transaction lease for the duration of the call - unlike the
  // previous ambient-pipeline design, DataSourceRedis never has an already-open transaction on
  // itself (transactionStart() now always returns a distinct RedisTransactionLease instead of
  // mutating `this`), so "does a transaction already exist on me?" has a structural answer:
  // no, never. The op-loop itself lives on RedisTransactionLease.bulkWrite() so it is not
  // duplicated between this method and the lease.
  // Caveat (pre-existing, not new to this refactor): loadDocs() inside updateOne/updateMany/
  // deleteOne/deleteMany/upsert* reads via this.client, not the pending pipeline, so a later op
  // in the same batch will not see an earlier op's write until after EXEC.
  async bulkWrite(
    collectionName: string,
    ops: BulkWriteOp[],
    options?: any
  ): Promise<QueryPersistResultBulk> {
    const lease = (await this.transactionStart()) as RedisTransactionLease
    try {
      const result = await lease.bulkWrite(collectionName, ops, options)
      await lease.transactionCommit()
      return result
    } catch (err) {
      await lease.transactionRollback()
      throw err
    }
  }

  // ─── Collection operations ────────────────────────────────────────────────

  async drop(collectionName: string): Promise<any> {
    if (this.config.trackIds === false) {
      // ids SET not maintained — find doc keys via SCAN instead
      const keys = await this.scanKeys(`${collectionName}:doc:*`)
      if (keys.length > 0) await this.client.del(...keys)
      return
    }
    const ids: string[] = await this.client.smembers(
      this.idsKey(collectionName)
    )
    if (ids.length > 0) {
      const keys = ids.map((id) => this.docKey(collectionName, id))
      await this.client.del(...keys)
    }
    await this.client.del(this.idsKey(collectionName))
  }

  /**
   * Scans for all Redis keys matching `pattern` (without keyPrefix).
   * Handles keyPrefix transparently: prepends it to the MATCH argument and
   * strips it from returned keys so callers can pass unprefixed patterns and
   * receive unprefixed keys suitable for subsequent client calls.
   */
  private async scanKeys(pattern: string): Promise<string[]> {
    const prefix: string = this.client.options?.keyPrefix ?? ''
    const scanPattern = `${prefix}${pattern}`
    const keys: string[] = []
    let cursor = '0'
    do {
      const result: [string, string[]] = await this.client.scan(
        cursor,
        'MATCH',
        scanPattern,
        'COUNT',
        100
      )
      cursor = result[0]
      for (const key of result[1]) {
        keys.push(
          prefix && key.startsWith(prefix) ? key.slice(prefix.length) : key
        )
      }
    } while (cursor !== '0')
    return keys
  }

  // ─── Index operations ─────────────────────────────────────────────────────
  //
  // Redis has no native document indexes. We honour expireAfterSeconds by
  // recording the TTL and applying it to each document key on insert/update.
  // Other index options are accepted but ignored.

  private ttlByCollection = new Map<string, number>()

  async createIndex(
    collectionName: string,
    _spec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    if (options?.expireAfterSeconds !== undefined) {
      this.ttlByCollection.set(collectionName, options.expireAfterSeconds)
    }
  }

  async dropIndex(_collectionName: string, _indexName: string): Promise<any> {}

  async dropIndexes(collectionName: string): Promise<any> {
    this.ttlByCollection.delete(collectionName)
  }

  private applyTtlIfConfigured(
    writer: Redis,
    collectionName: string,
    id: string | number
  ): void {
    const ttl = this.ttlByCollection.get(collectionName)
    if (ttl !== undefined) {
      writer.expire(this.docKey(collectionName, id), ttl)
    }
  }

  // ─── Stats ────────────────────────────────────────────────────────────────

  async getStats(): Promise<DataSourceRedisStats> {
    try {
      const memory: string = await this.client.info('memory')
      const memMatch = memory.match(/used_memory_human:(.+)/)
      const memUsed = memMatch ? memMatch[1].trim() : 'unknown'
      const keys = await this.scanKeys('*')
      return { connected: this.connected, keys: keys.length, memory: memUsed }
    } catch {
      return { connected: this.connected, keys: 0, memory: 'unknown' }
    }
  }

  // ─── Raw client access ────────────────────────────────────────────────────

  /**
   * Runs a Lua script against the underlying ioredis client via EVAL.
   * Exposed for callers that need atomic multi-command operations (e.g. rate
   * limiting) that this data source's document API does not model.
   */
  async eval(script: string, numKeys: number, ...args: string[]): Promise<any> {
    return this.client.eval(script, numKeys, ...args)
  }

  // ─── Pub / Sub ────────────────────────────────────────────────────────────

  async publish(channel: string, message: any): Promise<void> {
    await this.client.publish(channel, JSON.stringify(message))
  }

  /**
   * Subscribes to a Redis pub/sub channel. Creates a dedicated subscriber
   * connection on first call (ioredis connections in subscriber mode cannot
   * issue other commands).
   */
  async subscribe(
    channel: string,
    callback: (message: any) => void
  ): Promise<void> {
    if (!this.subscriber) {
      const IORedis = require('ioredis')
      // Exclude DataSourceRedis-specific fields before passing to ioredis
      const {
        url,
        options: extraOptions,
        keyPrefix,
        trackIds: _trackIds,
        ...rest
      } = this.config
      const connectOptions = {
        keyPrefix,
        ...extraOptions,
        ...(url ? {} : rest),
      }
      this.subscriber = url
        ? new IORedis(url, connectOptions)
        : new IORedis(connectOptions)
    }
    await this.subscriber.subscribe(channel)
    this.subscriber.on('message', (ch: string, msg: string) => {
      if (ch === channel) {
        try {
          callback(JSON.parse(msg))
        } catch {
          // ignore malformed messages
        }
      }
    })
  }

  /**
   * Returns a new ioredis connection built from this datasource's options.
   * `overrides` are merged over those options (e.g. `{ keyPrefix: undefined }`
   * or subscriber-friendly settings). The datasource tracks the connection and
   * quits it in close(). Requires connect() to have been called.
   */
  duplicate(overrides: Record<string, any> = {}): import('ioredis').Redis {
    const IORedis = require('ioredis')
    const {
      url,
      options: extraOptions,
      keyPrefix,
      trackIds: _trackIds,
      ...rest
    } = this.config
    const connectOptions = {
      keyPrefix,
      ...extraOptions,
      ...(url ? {} : rest),
      ...overrides,
    }
    const connection = url
      ? new IORedis(url, connectOptions)
      : new IORedis(connectOptions)
    this.duplicates.add(connection)
    return connection
  }

  // ─── Database-level operations (no-op for Redis) ──────────────────────────

  async createDatabase(_databaseName: string): Promise<void> {}

  async dropDatabase(_databaseName: string): Promise<void> {}

  // ─── Transactions ─────────────────────────────────────────────────────────

  // Every concurrent caller gets its own dedicated RedisTransactionLease bound to its own
  // pipeline - no "Transaction already in progress" guard is needed here because there is no
  // shared pipeline state left to guard. Mirrors DataSourceMysql.transactionStart().
  async transactionStart(): Promise<DataSourceInterface> {
    const pipeline = this.client.multi()
    this.activeLeaseCount++
    return new RedisTransactionLease(this, pipeline)
  }

  async transactionCommit(): Promise<void> {
    throw new Error(
      'No transaction in progress on this datasource. transactionStart() returns a dedicated ' +
        'lease - call transactionCommit() on that lease, not on the shared datasource instance.'
    )
  }

  async transactionRollback(): Promise<void> {
    throw new Error(
      'No transaction in progress on this datasource. transactionStart() returns a dedicated ' +
        'lease - call transactionRollback() on that lease, not on the shared datasource instance.'
    )
  }

  hasActiveLeases(): boolean {
    return this.activeLeaseCount > 0
  }

  // Called by RedisTransactionLease on commit/rollback. Not part of DataSourceInterface -
  // internal bookkeeping only, exposed publicly because TypeScript has no "friend class"
  // mechanism to share it privately between DataSourceRedis and RedisTransactionLease.
  releaseLease(): void {
    this.activeLeaseCount = Math.max(0, this.activeLeaseCount - 1)
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async close(): Promise<void> {
    if (this.client) {
      await this.client.quit()
      this.client = null
    }
    if (this.subscriber) {
      await this.subscriber.quit()
      this.subscriber = null
    }
    for (const connection of this.duplicates) {
      await connection.quit().catch(() => undefined)
    }
    this.duplicates.clear()
  }
}

export default DataSourceRedis
