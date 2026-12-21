import type { ClientSession } from 'mongodb'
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
// Type only: mongodb.ts imports this file, so a value import would be a cycle
import type { DataSourceMongodb } from '../mongodb'

// Exclusive lease over a single ClientSession with its own open transaction, issued by
// DataSourceMongodb.transactionStart(). Every CRUD method issued through a lease threads its
// session into the parent's corresponding method, which passes it to the driver call; concurrent
// callers on the same DataSourceMongodb instance never see each other's transaction state.
// DDL (drop/createIndex/dropIndex/dropIndexes) is delegated straight back to the parent,
// unscoped - see the "DDL never participates in a transaction" rule shared with
// MysqlTransactionLease (mysql/mysql-transaction-lease.ts) and RedisTransactionLease (redis/redis-transaction-lease.ts).
export class MongodbTransactionLease implements DataSourceInterface {
  private closed = false

  constructor(
    private parent: DataSourceMongodb,
    private session: ClientSession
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

  async createDatabase(databaseName: string, options?: any): Promise<void> {
    return this.parent.createDatabase(databaseName, options)
  }

  async dropDatabase(databaseName: string, options?: any): Promise<void> {
    return this.parent.dropDatabase(databaseName, options)
  }

  async find<Type>(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type[]> {
    this.assertOpen()
    return this.parent.find<Type>(collectionName, query, options, this.session)
  }

  async findOne<Type>(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type> {
    this.assertOpen()
    return this.parent.findOne<Type>(
      collectionName,
      query,
      options,
      this.session
    )
  }

  async count(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<number> {
    this.assertOpen()
    return this.parent.count(collectionName, query, options, this.session)
  }

  async groupCount(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    this.assertOpen()
    return this.parent.groupCount(
      collectionName,
      groupFields,
      query,
      this.session
    )
  }

  async findGroup<Type>(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Type[]> {
    this.assertOpen()
    return this.parent.findGroup<Type>(
      collectionName,
      groupFields,
      query,
      this.session
    )
  }

  async insertMany<Type>(
    collectionName: string,
    objects: Type[],
    options?: any
  ): Promise<QueryPersistResultInsertMany> {
    this.assertOpen()
    return this.parent.insertMany<Type>(
      collectionName,
      objects,
      options,
      this.session
    )
  }

  async insertOne<Type>(
    collectionName: string,
    object: Type,
    options?: any
  ): Promise<QueryPersistResultInsertOne> {
    this.assertOpen()
    return this.parent.insertOne<Type>(
      collectionName,
      object,
      options,
      this.session
    )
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
      this.session
    )
  }

  async updateOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.updateOne(
      collectionName,
      querySelect,
      queryUpdate,
      options,
      this.session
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
      this.session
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
      this.session
    )
  }

  async incrementCounter(
    collectionName: string,
    counterName: string,
    options?: any
  ): Promise<number> {
    this.assertOpen()
    return this.parent.incrementCounter(
      collectionName,
      counterName,
      options,
      this.session
    )
  }

  async deleteMany(
    collectionName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.deleteMany(collectionName, query, options, this.session)
  }

  async deleteOne(
    collectionName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.parent.deleteOne(collectionName, query, options, this.session)
  }

  async bulkWrite(
    collectionName: string,
    ops: BulkWriteOp[],
    options?: any
  ): Promise<QueryPersistResultBulk> {
    this.assertOpen()
    return this.parent.bulkWrite(collectionName, ops, options, this.session)
  }

  async drop(collectionName: string): Promise<any> {
    return this.parent.drop(collectionName)
  }

  async createIndex(
    collectionName: string,
    indexSpec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    return this.parent.createIndex(collectionName, indexSpec, options)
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
    await this.session.commitTransaction()
    await this.session.endSession()
    this.closed = true
    this.parent.releaseLease()
  }

  async transactionRollback(): Promise<void> {
    this.assertOpen()
    await this.session.abortTransaction()
    await this.session.endSession()
    this.closed = true
    this.parent.releaseLease()
  }

  async close(): Promise<void> {
    // Some generic code paths call close() defensively on any DataSourceInterface. A lease is
    // closed via transactionCommit()/transactionRollback(), not close() - warn rather than throw
    // so those defensive callers don't blow up.
    console.warn(
      '[MongodbTransactionLease] close() called - leases are closed via transactionCommit()/' +
        'transactionRollback(). Ignoring.'
    )
  }
}
