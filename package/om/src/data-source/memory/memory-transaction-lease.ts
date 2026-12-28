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
} from '../interface'
import type { DataSourceMemory, MemoryStateSnapshot } from '../memory'

/**
 * Transaction lease for `DataSourceMemory`.
 *
 * The lease works against the parent's working state and keeps a snapshot taken at start.
 * Commit discards the snapshot; rollback restores it. Concurrent transactions share the parent
 * state and have no isolation, so the last commit or rollback wins.
 */
export class MemoryTransactionLease implements DataSourceInterface {
  private closed = false
  private closedByParent = false
  private snapshot: MemoryStateSnapshot | null
  private parent: DataSourceMemory | null

  constructor(parent: DataSourceMemory, snapshot: MemoryStateSnapshot) {
    this.parent = parent
    this.snapshot = snapshot
    parent.registerLease(this)
  }

  private assertOpen(): void {
    if (this.closedByParent) throw new Error('DataSourceMemory is closed')
    if (this.closed) {
      throw new Error(
        'This transaction lease has already been committed or rolled back'
      )
    }
  }

  private parentOrThrow(): DataSourceMemory {
    this.assertOpen()
    return this.parent!
  }

  closeFromParent(): void {
    this.closed = true
    this.closedByParent = true
    this.snapshot = null
    this.parent = null
  }

  hasActiveLeases(): boolean {
    return !this.closed && !this.closedByParent
  }

  async connect(): Promise<DataSourceInterface> {
    return this
  }

  async createDatabase(databaseName: string, options?: any): Promise<void> {
    return this.parentOrThrow().createDatabase(databaseName, options)
  }

  async dropDatabase(databaseName: string, options?: any): Promise<void> {
    return this.parentOrThrow().dropDatabase(databaseName, options)
  }

  async find(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string | number, any>[]> {
    return this.parentOrThrow().find(collectionName, query, options)
  }

  async findOne(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string | number, any>> {
    return this.parentOrThrow().findOne(collectionName, query, options)
  }

  async findGroup(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string | number, any>[]> {
    return this.parentOrThrow().findGroup(
      collectionName,
      groupFields,
      query,
      options
    )
  }

  async count(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<number> {
    return this.parentOrThrow().count(collectionName, query, options)
  }

  async groupCount(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    return this.parentOrThrow().groupCount(collectionName, groupFields, query)
  }

  async insertMany<T>(
    collectionName: string,
    docs: T[],
    options?: any
  ): Promise<QueryPersistResultInsertMany> {
    return this.parentOrThrow().insertMany(collectionName, docs, options)
  }

  async insertOne<T>(
    collectionName: string,
    doc: T,
    options?: any
  ): Promise<QueryPersistResultInsertOne> {
    return this.parentOrThrow().insertOne(collectionName, doc, options)
  }

  async updateMany(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    return this.parentOrThrow().updateMany(
      collectionName,
      querySelect,
      queryUpdate,
      options
    )
  }

  async updateOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    return this.parentOrThrow().updateOne(
      collectionName,
      querySelect,
      queryUpdate,
      options
    )
  }

  async upsertMany(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    return this.parentOrThrow().upsertMany(
      collectionName,
      filter,
      update,
      options
    )
  }

  async upsertOne(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    return this.parentOrThrow().upsertOne(
      collectionName,
      filter,
      update,
      options
    )
  }

  async incrementCounter(
    collectionName: string,
    counterName: string,
    options?: any
  ): Promise<number> {
    return this.parentOrThrow().incrementCounter(
      collectionName,
      counterName,
      options
    )
  }

  async deleteMany(
    collectionName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    return this.parentOrThrow().deleteMany(collectionName, query, options)
  }

  async deleteOne(
    collectionName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    return this.parentOrThrow().deleteOne(collectionName, query, options)
  }

  async bulkWrite(
    collectionName: string,
    ops: BulkWriteOp[],
    options?: any
  ): Promise<QueryPersistResultBulk> {
    return this.parentOrThrow().bulkWrite(collectionName, ops, options)
  }

  async drop(collectionName: string): Promise<any> {
    return this.parentOrThrow().drop(collectionName)
  }

  async createIndex(
    collectionName: string,
    spec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    return this.parentOrThrow().createIndex(collectionName, spec, options)
  }

  async dropIndex(collectionName: string, indexName: string): Promise<any> {
    return this.parentOrThrow().dropIndex(collectionName, indexName)
  }

  async dropIndexes(collectionName: string): Promise<any> {
    return this.parentOrThrow().dropIndexes(collectionName)
  }

  async transactionStart(): Promise<DataSourceInterface> {
    throw new Error(
      'This datasource instance is already a transaction lease - nested transactions are not supported'
    )
  }

  async transactionCommit(): Promise<void> {
    const parent = this.parentOrThrow()
    parent.releaseLease(this)
    this.snapshot = null
    this.closed = true
    this.parent = null
  }

  async transactionRollback(): Promise<void> {
    const parent = this.parentOrThrow()
    if (this.snapshot) parent.restoreSnapshot(this.snapshot)
    parent.releaseLease(this)
    this.snapshot = null
    this.closed = true
    this.parent = null
  }

  async close(): Promise<void> {
    console.warn(
      '[MemoryTransactionLease] close() called - leases are closed via transactionCommit()/' +
        'transactionRollback(). Ignoring.'
    )
  }
}

export default MemoryTransactionLease
