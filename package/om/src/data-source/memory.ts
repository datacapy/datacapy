import genUniqueId from '@datacapy/id'
import clone = require('clone')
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
import { QueryValidator } from './query-validator'
import { UpsertFilter } from './upsert-filter'
import { DuplicateKeyError } from './errors'
import { DocumentPath } from './document-path'
import { DocumentGrouper } from './document-grouper'
import { MemoryQueryEngine } from './memory/memory-query-engine'
import { MemoryTransactionLease } from './memory/memory-transaction-lease'

export interface DataSourceMemoryOptions {
  /** Entries kept in `dataInsert` and `dataUpdate`. Default 1000; 0 disables history. */
  historyLimit?: number
  /** Documents allowed per collection. Default 100000; Infinity disables the limit. */
  maxDocuments?: number
}

export interface DataSourceMemoryIndex {
  name: string
  fields: string[]
  unique: boolean
  sparse: boolean
}

export interface MemoryStateSnapshot {
  data: Record<string, Record<string, any>[]>
  indexes: Record<string, DataSourceMemoryIndex[]>
  counters: Map<string, number>
}

/**
 * A stateful in-memory datasource (`type: 'memory'`), for tests and local development.
 *
 * Reads and writes behave like the document contract: filters use the query operators, writes
 * apply in place, `_id` and unique indexes are enforced, and reads return copies so caller
 * mutation never reaches stored data. State is bounded by `historyLimit` and `maxDocuments`, and
 * `close()` releases all of it. Transactions keep a snapshot for rollback; concurrent
 * transactions have no isolation, so the last commit or rollback wins.
 */
export class DataSourceMemory implements DataSourceInterface {
  data: Record<string, Record<string, any>[]>
  indexes: Record<string, DataSourceMemoryIndex[]> = {}
  dataInsert: any[] = []
  dataUpdate: any[] = []
  queryCount = 0
  private counters: Map<string, number> = new Map()
  private readonly queryValidator = new QueryValidator()
  private readonly engine = new MemoryQueryEngine()
  private readonly grouper = new DocumentGrouper()
  private readonly historyLimit: number
  private readonly maxDocuments: number
  private closed = false
  private openLeases: Set<MemoryTransactionLease> = new Set()

  constructor(
    data: Record<string, any> = {},
    options: DataSourceMemoryOptions = {}
  ) {
    this.historyLimit = options.historyLimit ?? 1000
    this.maxDocuments = options.maxDocuments ?? 100000
    const seed = clone(data ?? {})
    this.data = {}
    for (const [collection, docs] of Object.entries(seed)) {
      this.data[collection] = Array.isArray(docs)
        ? docs.map((doc) => this.stripUndefined(doc))
        : []
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('DataSourceMemory is closed')
  }

  private assertValidQuery(query?: QuerySelection): void {
    this.queryValidator.assertValid(query)
    this.engine.assertValidQuery(query)
  }

  async connect(): Promise<DataSourceInterface> {
    this.assertOpen()
    return Promise.resolve(this)
  }

  async createDatabase(_databaseName: string, _options?: any): Promise<void> {
    this.assertOpen()
  }

  async dropDatabase(_databaseName: string, _options?: any): Promise<void> {
    this.assertOpen()
  }

  async find(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string | number, any>[]> {
    this.assertOpen()
    this.queryCount++
    this.assertValidQuery(query)
    const matched = this.matchingDocs(collectionName, query)
    const selected = this.engine.applyOptions(
      matched.map((doc) => clone(doc)),
      options
    )
    return selected
  }

  async findOne(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string | number, any>> {
    this.assertOpen()
    this.queryCount++
    this.assertValidQuery(query)
    const matched = this.matchingDocs(collectionName, query)
    const selected = this.engine.applyOptions(
      matched.map((doc) => clone(doc)),
      { ...options, limit: 1 }
    )
    return selected[0] ?? (null as any)
  }

  async findGroup(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string | number, any>[]> {
    this.assertOpen()
    this.queryCount++
    this.assertValidQuery(query)
    const matched = this.matchingDocs(collectionName, query).map((doc) =>
      clone(doc)
    )
    const selected = this.engine.applyOptions(matched, options)
    return this.grouper
      .findGroup(selected, groupFields)
      .map((doc) => clone(doc))
  }

  async count(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<number> {
    this.assertOpen()
    this.queryCount++
    this.assertValidQuery(query)
    const matched = this.matchingDocs(collectionName, query)
    if (options) {
      return this.engine.applyOptions(
        matched.map((doc) => clone(doc)),
        options
      ).length
    }
    return matched.length
  }

  async groupCount(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    this.assertOpen()
    this.queryCount++
    this.assertValidQuery(query)
    const matched = this.matchingDocs(collectionName, query)
    return clone(this.grouper.groupCount(matched, groupFields))
  }

  private matchingDocs(
    collectionName: string,
    query?: QuerySelection
  ): Record<string, any>[] {
    const docs = this.data[collectionName] ?? []
    return docs.filter((doc) => this.engine.matches(doc, query))
  }

  async insertMany<T>(
    collectionName: string,
    docs: T[],
    _options?: any
  ): Promise<QueryPersistResultInsertMany> {
    this.assertOpen()
    this.queryCount++
    const storedDocs = docs.map((doc) => this.prepareInsert(doc))
    this.assertDocumentLimit(collectionName, storedDocs.length)
    const existing = this.data[collectionName] ?? []
    const combined = [...existing]
    for (const doc of storedDocs) {
      this.assertUnique(collectionName, doc, combined)
      combined.push(doc)
    }
    if (storedDocs.length > 0) {
      this.data[collectionName] = combined
    }
    const ids: { [key: number]: any } = {}
    storedDocs.forEach((doc, index) => {
      ids[index] = doc._id
      this.recordInsert(doc)
    })
    return { count: storedDocs.length, ids }
  }

  async insertOne<T>(
    collectionName: string,
    doc: T,
    _options?: any
  ): Promise<QueryPersistResultInsertOne> {
    this.assertOpen()
    this.queryCount++
    const stored = this.prepareInsert(doc)
    this.assertDocumentLimit(collectionName, 1)
    const docs = this.data[collectionName] ?? []
    this.assertUnique(collectionName, stored, docs)
    if (!this.data[collectionName]) this.data[collectionName] = docs
    docs.push(stored)
    this.recordInsert(stored)
    return { count: 1, id: stored._id }
  }

  private prepareInsert<T>(doc: T): Record<string, any> {
    const stored = clone(doc) as Record<string, any>
    if (stored === null || typeof stored !== 'object') {
      throw new Error('Document must be an object')
    }
    if (stored._id === undefined || stored._id === null) {
      stored._id = genUniqueId()
    }
    return this.stripUndefined(stored)
  }

  private stripUndefined(value: any): any {
    if (Array.isArray(value)) {
      for (const item of value) this.stripUndefined(item)
      return value
    }
    if (value === null || typeof value !== 'object' || value instanceof Date) {
      return value
    }
    if (value instanceof RegExp) return value
    for (const key of Object.keys(value)) {
      if (value[key] === undefined) delete value[key]
      else this.stripUndefined(value[key])
    }
    return value
  }

  private assertDocumentLimit(collectionName: string, adding: number): void {
    const current = (this.data[collectionName] ?? []).length
    if (current + adding > this.maxDocuments) {
      throw new Error(
        `Collection "${collectionName}" would exceed maxDocuments limit of ${this.maxDocuments}`
      )
    }
  }

  async updateMany(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    _options?: any
  ): Promise<QueryPersistResult> {
    return this.update(collectionName, querySelect, queryUpdate, false)
  }

  async updateOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    _options?: any
  ): Promise<QueryPersistResult> {
    return this.update(collectionName, querySelect, queryUpdate, true)
  }

  private update(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    limitOne: boolean
  ): QueryPersistResult {
    this.assertOpen()
    this.assertValidQuery(querySelect)
    this.engine.assertValidUpdate(queryUpdate)
    this.queryCount++
    this.recordUpdate(queryUpdate)
    const docs = this.data[collectionName]
    if (!docs) return { count: 0 }
    let modified = 0
    for (let index = 0; index < docs.length; index++) {
      if (!this.engine.matches(docs[index], querySelect)) continue
      if (this.applyUpdateToDoc(collectionName, docs, index, queryUpdate)) {
        modified++
      }
      if (limitOne) break
    }
    return { count: modified }
  }

  private applyUpdateToDoc(
    collectionName: string,
    docs: Record<string, any>[],
    index: number,
    queryUpdate: QueryUpdate
  ): boolean {
    const original = docs[index]
    const working = clone(original)
    this.engine.applyUpdate(working, queryUpdate)
    this.stripUndefined(working)
    if (this.engine.valuesEqual(original, working)) return false
    this.assertUnique(collectionName, working, docs, index)
    docs[index] = working
    return true
  }

  async upsertMany(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    _options?: any
  ): Promise<QueryPersistResultUpsert> {
    return this.upsert(collectionName, querySelect, queryUpdate, false)
  }

  async upsertOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    _options?: any
  ): Promise<QueryPersistResultUpsert> {
    return this.upsert(collectionName, querySelect, queryUpdate, true)
  }

  private upsert(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    limitOne: boolean
  ): QueryPersistResultUpsert {
    this.assertOpen()
    this.assertValidQuery(filter)
    this.engine.assertValidUpdate(update)
    this.queryCount++
    this.recordUpdate(update)
    const docs = this.data[collectionName]
    let matched = 0
    let modified = 0
    if (docs) {
      for (let index = 0; index < docs.length; index++) {
        if (!this.engine.matches(docs[index], filter)) continue
        matched++
        if (this.applyUpdateToDoc(collectionName, docs, index, update)) {
          modified++
        }
        if (limitOne) break
      }
    }
    if (matched > 0) {
      return { count: modified, upsertedCount: 0 }
    }

    const insertDoc = UpsertFilter.insertDocument(filter, update)
    const stored = this.prepareInsert(insertDoc)
    this.assertDocumentLimit(collectionName, 1)
    const existing = this.data[collectionName] ?? []
    this.assertUnique(collectionName, stored, existing)
    if (!this.data[collectionName]) this.data[collectionName] = existing
    existing.push(stored)
    this.recordInsert(stored)
    return limitOne
      ? { count: 1, upsertedCount: 1, upsertedId: stored._id }
      : { count: 1, upsertedCount: 1 }
  }

  async incrementCounter(
    collectionName: string,
    counterName: string,
    _options?: any
  ): Promise<number> {
    this.assertOpen()
    this.queryCount++
    const key = `${collectionName}:${counterName}`
    const next = (this.counters.get(key) ?? 0) + 1
    this.counters.set(key, next)
    return next
  }

  async deleteMany(
    collectionName: string,
    query: QuerySelection,
    _options?: any
  ): Promise<QueryPersistResult> {
    return this.remove(collectionName, query, false)
  }

  async deleteOne(
    collectionName: string,
    query: QuerySelection,
    _options?: any
  ): Promise<QueryPersistResult> {
    return this.remove(collectionName, query, true)
  }

  private remove(
    collectionName: string,
    query: QuerySelection,
    limitOne: boolean
  ): QueryPersistResult {
    this.assertOpen()
    this.assertValidQuery(query)
    this.queryCount++
    const docs = this.data[collectionName]
    if (!docs) return { count: 0 }
    if (limitOne) {
      const index = docs.findIndex((doc) => this.engine.matches(doc, query))
      if (index === -1) return { count: 0 }
      docs.splice(index, 1)
      return { count: 1 }
    }
    let removed = 0
    for (let index = docs.length - 1; index >= 0; index--) {
      if (!this.engine.matches(docs[index], query)) continue
      docs.splice(index, 1)
      removed++
    }
    return { count: removed }
  }

  async bulkWrite(
    collectionName: string,
    ops: BulkWriteOp[],
    options?: any
  ): Promise<QueryPersistResultBulk> {
    this.assertOpen()
    const result: QueryPersistResultBulk = {
      insertedCount: 0,
      matchedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      upsertedCount: 0,
      insertedIds: {},
      upsertedIds: {},
    }

    for (let index = 0; index < ops.length; index++) {
      const op = ops[index]
      if ('insertOne' in op) {
        const r = await this.insertOne(
          collectionName,
          op.insertOne.document,
          options
        )
        result.insertedCount += r.count
        result.insertedIds[index] = r.id
      } else if ('updateOne' in op) {
        const r = await this.updateOne(
          collectionName,
          op.updateOne.filter,
          op.updateOne.update,
          options
        )
        result.matchedCount += r.count
        result.modifiedCount += r.count
      } else if ('updateMany' in op) {
        const r = await this.updateMany(
          collectionName,
          op.updateMany.filter,
          op.updateMany.update,
          options
        )
        result.matchedCount += r.count
        result.modifiedCount += r.count
      } else if ('deleteOne' in op) {
        const r = await this.deleteOne(collectionName, op.deleteOne.filter)
        result.deletedCount += r.count
      } else if ('deleteMany' in op) {
        const r = await this.deleteMany(collectionName, op.deleteMany.filter)
        result.deletedCount += r.count
      } else {
        throw new Error('Unsupported bulkWrite operation')
      }
    }

    return result
  }

  async drop(collectionName: string): Promise<any> {
    this.assertOpen()
    this.queryCount++
    delete this.data[collectionName]
    delete this.indexes[collectionName]
  }

  async createIndex(
    collectionName: string,
    indexSpec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    this.assertOpen()
    this.queryCount++
    const spec: IndexSpec =
      typeof indexSpec === 'string' ? { [indexSpec]: 1 } : indexSpec
    const fields = Object.keys(spec ?? {})
    if (fields.length === 0) {
      throw new Error(`Index for collection "${collectionName}" has no fields`)
    }
    const name =
      options?.name ??
      fields.map((field) => `${field}_${spec[field]}`).join('_')
    const record: DataSourceMemoryIndex = {
      name,
      fields,
      unique: !!options?.unique,
      sparse: !!options?.sparse,
    }
    const existing = this.indexes[collectionName] ?? []
    const list = existing.filter((index) => index.name !== name)
    list.push(record)
    if (record.unique) {
      this.assertIndexOnExisting(collectionName, record)
    }
    this.indexes[collectionName] = list
    return name
  }

  private assertIndexOnExisting(
    collectionName: string,
    index: DataSourceMemoryIndex
  ): void {
    const docs = this.data[collectionName] ?? []
    const seen = new Set<string>()
    for (const doc of docs) {
      const key = this.indexKey(doc, index)
      if (key === null) continue
      if (seen.has(key)) {
        throw new DuplicateKeyError(
          `Duplicate key error on index "${index.name}"`
        )
      }
      seen.add(key)
    }
  }

  private assertUnique(
    collectionName: string,
    candidate: Record<string, any>,
    existing: Record<string, any>[],
    ignoreIndex?: number
  ): void {
    const candidates = existing.filter((_, index) => index !== ignoreIndex)
    if (candidate._id !== undefined && candidate._id !== null) {
      const idKey = this.valueKey(candidate._id)
      for (const doc of candidates) {
        if (
          doc._id !== undefined &&
          doc._id !== null &&
          this.valueKey(doc._id) === idKey
        ) {
          throw new DuplicateKeyError('Duplicate key error on index "_id_"')
        }
      }
    }
    for (const index of this.indexes[collectionName] ?? []) {
      if (!index.unique) continue
      const key = this.indexKey(candidate, index)
      if (key === null) continue
      for (const doc of candidates) {
        const other = this.indexKey(doc, index)
        if (other !== null && other === key) {
          throw new DuplicateKeyError(
            `Duplicate key error on index "${index.name}"`
          )
        }
      }
    }
  }

  private indexKey(
    doc: Record<string, any>,
    index: DataSourceMemoryIndex
  ): string | null {
    const values: any[] = []
    for (const field of index.fields) {
      const lookup = DocumentPath.read(doc, field)
      const value = lookup.found ? lookup.value : null
      if (index.sparse && (!lookup.found || value === null)) return null
      values.push(value)
    }
    return JSON.stringify(values.map((value) => this.valueKey(value)))
  }

  private valueKey(value: any): string {
    if (value === null || value === undefined) return 'null'
    if (value instanceof Date) return `date:${value.getTime()}`
    if (value && typeof value === 'object') {
      if (typeof value.toHexString === 'function') {
        return `oid:${value.toHexString()}`
      }
      if (Array.isArray(value)) {
        return `array:[${value.map((item) => this.valueKey(item)).join(',')}]`
      }
      const keys = Object.keys(value).sort()
      return `object:{${keys
        .map((key) => `${JSON.stringify(key)}:${this.valueKey(value[key])}`)
        .join(',')}}`
    }
    return `${typeof value}:${JSON.stringify(value)}`
  }

  async dropIndex(_collectionName: string, _indexName: string): Promise<any> {
    this.assertOpen()
    const list = this.indexes[_collectionName]
    if (list) {
      this.indexes[_collectionName] = list.filter(
        (index) => index.name !== _indexName
      )
    }
    return true
  }

  async dropIndexes(collectionName: string): Promise<any> {
    this.assertOpen()
    delete this.indexes[collectionName]
    return true
  }

  async transactionStart(): Promise<DataSourceInterface> {
    this.assertOpen()
    const snapshot = this.takeSnapshot()
    return new MemoryTransactionLease(this, snapshot)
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
        'lease - call transactionCommit() on that lease, not on the shared datasource instance.'
    )
  }

  hasActiveLeases(): boolean {
    return this.openLeases.size > 0
  }

  takeSnapshot(): MemoryStateSnapshot {
    return {
      data: clone(this.data),
      indexes: clone(this.indexes),
      counters: new Map(this.counters),
    }
  }

  restoreSnapshot(snapshot: MemoryStateSnapshot): void {
    this.data = snapshot.data
    this.indexes = snapshot.indexes
    this.counters = snapshot.counters
  }

  registerLease(lease: MemoryTransactionLease): void {
    this.openLeases.add(lease)
  }

  releaseLease(lease: MemoryTransactionLease): void {
    this.openLeases.delete(lease)
  }

  async close(): Promise<any> {
    if (this.closed) return this
    this.queryCount++
    this.closed = true
    for (const lease of Array.from(this.openLeases)) {
      lease.closeFromParent()
    }
    this.openLeases.clear()
    this.data = {}
    this.indexes = {}
    this.counters.clear()
    this.dataInsert = []
    this.dataUpdate = []
    return this
  }

  private recordInsert(doc: Record<string, any>): void {
    if (this.historyLimit <= 0) return
    this.dataInsert.push(clone(doc))
    if (this.dataInsert.length > this.historyLimit) {
      this.dataInsert.splice(0, this.dataInsert.length - this.historyLimit)
    }
  }

  private recordUpdate(update: QueryUpdate): void {
    if (this.historyLimit <= 0) return
    this.dataUpdate.push(clone(update))
    if (this.dataUpdate.length > this.historyLimit) {
      this.dataUpdate.splice(0, this.dataUpdate.length - this.historyLimit)
    }
  }
}

export default DataSourceMemory
