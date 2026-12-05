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
// Type only: redis.ts imports this file, so a value import would be a cycle
import type { DataSourceRedis } from '../redis'

type Redis = any

// Exclusive lease over a single pipeline with its own open MULTI transaction, issued by
// DataSourceRedis.transactionStart(). Reads delegate straight through to the parent (nothing to
// isolate - loadDocs() always reads via this.client, never a pipeline, so concurrent leases'
// reads are already isolated with zero changes). Writes delegate to the parent's corresponding
// method with this lease's own pipeline passed as the explicit writer override. DDL
// (drop/createIndex/dropIndex/dropIndexes) is delegated straight back to the parent, unscoped -
// see the "DDL never participates in a transaction" rule shared with MysqlTransactionLease
// (mysql/mysql-transaction-lease.ts) and MongodbTransactionLease (mongodb/mongodb-transaction-lease.ts).
export class RedisTransactionLease implements DataSourceInterface {
  private closed = false

  constructor(
    private parent: DataSourceRedis,
    private pipeline: Redis
  ) {}

  private assertOpen(): void {
    if (this.closed) {
      throw new Error(
        'This transaction lease has already been committed or rolled back'
      )
    }
  }

  async connect(): Promise<DataSourceInterface> {
    return this
  }

  async createDatabase(databaseName: string): Promise<void> {
    return this.parent.createDatabase(databaseName)
  }

  async dropDatabase(databaseName: string): Promise<void> {
    return this.parent.dropDatabase(databaseName)
  }

  async find(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string, any>[]> {
    this.assertOpen()
    return this.parent.find(collectionName, query, options)
  }

  async findOne(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string, any>> {
    this.assertOpen()
    return this.parent.findOne(collectionName, query, options)
  }

  async findGroup(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Record<string, any>[]> {
    this.assertOpen()
    return this.parent.findGroup(collectionName, groupFields, query, options)
  }

  async count(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<number> {
    this.assertOpen()
    return this.parent.count(collectionName, query, options)
  }

  async groupCount(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    this.assertOpen()
    return this.parent.groupCount(collectionName, groupFields, query)
  }

  async insertMany(
    collectionName: string,
    docs: any[],
    options?: any
  ): Promise<QueryPersistResultInsertMany> {
    this.assertOpen()
    return this.parent.insertMany(collectionName, docs, options, this.pipeline)
  }

  async insertOne(
    collectionName: string,
    doc: any,
    options?: any
  ): Promise<QueryPersistResultInsertOne> {
    this.assertOpen()
    return this.parent.insertOne(collectionName, doc, options, this.pipeline)
  }

  async updateMany(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.updateMany(
      collectionName,
      querySelect,
      queryUpdate,
      options,
      this.pipeline
    )
  }

  async updateOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.updateOne(
      collectionName,
      querySelect,
      queryUpdate,
      options,
      this.pipeline
    )
  }

  async upsertMany(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    this.assertOpen()
    return this.parent.upsertMany(
      collectionName,
      filter,
      update,
      options,
      this.pipeline
    )
  }

  async upsertOne(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    this.assertOpen()
    return this.parent.upsertOne(
      collectionName,
      filter,
      update,
      options,
      this.pipeline
    )
  }

  // Cannot delegate to parent.incrementCounter(..., this.pipeline): INCR queued on a pipeline
  // returns a ChainableCommander, not the incremented value, until the pipeline commits - so
  // there is no way to honour this method's "return the new number" contract from inside an
  // open transaction lease. Call incrementCounter outside the transaction instead.
  async incrementCounter(
    collectionName: string,
    counterName: string,
    options?: any
  ): Promise<number> {
    this.assertOpen()
    throw new Error(
      'incrementCounter is not supported within a Redis transaction lease - INCR results are ' +
        'not available until the pipeline commits. Call incrementCounter outside the transaction.'
    )
  }

  async deleteMany(
    collectionName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.deleteMany(collectionName, query, options, this.pipeline)
  }

  async deleteOne(
    collectionName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.deleteOne(collectionName, query, options, this.pipeline)
  }

  // Holds the actual op-loop (queues each op onto this lease's own pipeline via its own
  // insertOne/updateOne/etc, which already thread this.pipeline as the writer). Never calls
  // commit/rollback itself - that stays the responsibility of whoever obtained the lease
  // (DataSourceRedis.bulkWrite() for the public entry point).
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
        const r = await this.deleteOne(
          collectionName,
          op.deleteOne.filter,
          options
        )
        result.deletedCount += r.count
      } else if ('deleteMany' in op) {
        const r = await this.deleteMany(
          collectionName,
          op.deleteMany.filter,
          options
        )
        result.deletedCount += r.count
      } else {
        throw new Error('Unsupported bulkWrite operation')
      }
    }

    return result
  }

  async drop(collectionName: string): Promise<any> {
    return this.parent.drop(collectionName)
  }

  async createIndex(
    collectionName: string,
    spec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    return this.parent.createIndex(collectionName, spec, options)
  }

  async dropIndex(collectionName: string, indexName: string): Promise<any> {
    return this.parent.dropIndex(collectionName, indexName)
  }

  async dropIndexes(collectionName: string): Promise<any> {
    return this.parent.dropIndexes(collectionName)
  }

  async transactionStart(): Promise<DataSourceInterface> {
    throw new Error(
      'This datasource instance is already a transaction lease - nested transactions are not supported'
    )
  }

  async transactionCommit(): Promise<void> {
    this.assertOpen()
    await this.pipeline.exec()
    this.closed = true
    this.parent.releaseLease()
  }

  async transactionRollback(): Promise<void> {
    this.assertOpen()
    await this.pipeline.discard()
    this.closed = true
    this.parent.releaseLease()
  }

  async close(): Promise<void> {
    // Some generic code paths call close() defensively on any DataSourceInterface. A lease is
    // closed via transactionCommit()/transactionRollback(), not close() - warn rather than throw
    // so those defensive callers don't blow up.
    console.warn(
      '[RedisTransactionLease] close() called - leases are closed via transactionCommit()/' +
        'transactionRollback(). Ignoring.'
    )
  }
}
