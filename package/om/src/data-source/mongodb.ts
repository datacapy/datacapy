import { MongoClient, ClientSession } from 'mongodb'
import {
  DataSourceInterface,
  QueryPipeline,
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
import { MongodbFilterNormaliser } from './mongodb/mongodb-filter-normaliser'
import { MongodbTransactionLease } from './mongodb/mongodb-transaction-lease'

export interface DataSourceMongodbConfig {
  url: string
  options?: {
    ignoreUndefined?: boolean
    useNewUrlParser?: boolean
    useUnifiedTopology?: boolean
    [key: string]: any
  }
}

export class DataSourceMongodb implements DataSourceInterface {
  protected config: DataSourceMongodbConfig
  private filters = new MongodbFilterNormaliser()
  private client: MongoClient
  private db: any
  // Count of currently outstanding MongodbTransactionLease instances issued by
  // transactionStart(). Mirrors DataSourceMysql.activeLeaseCount - see mysql.ts.
  private activeLeaseCount = 0

  constructor(config: DataSourceMongodbConfig) {
    this.config = config ? config : { url: '' }
    this.client = null
    this.db = null
  }

  async connect(): Promise<DataSourceInterface> {
    try {
      require.resolve('mongodb')
    } catch (e) {
      console.error(
        'DataSourceMongodb requires "mongodb" module to be installed'
      )
      process.exit()
    }

    const mongodb = require('mongodb')

    const defaultOptions = {
      ignoreUndefined: true,
    }
    const url = this.config.url ? this.config.url : ''
    const customOptions = this.config.options ? this.config.options : {}
    const options = Object.assign({}, defaultOptions, customOptions)

    this.client = await mongodb.MongoClient.connect(url, options)
    this.db = this.client.db()
    return this
  }

  async createDatabase(databaseName: string, options?: any): Promise<void> {
    // MongoDB creates databases implicitly when you write to them
    // No explicit database creation needed
    return Promise.resolve()
  }

  async dropDatabase(databaseName: string, options?: any): Promise<void> {
    // MongoDB drops databases implicitly when all collections are removed
    // No explicit database deletion needed
    return Promise.resolve()
  }

  async find<Type>(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions,
    session?: ClientSession
  ): Promise<Type[]> {
    query = query ? query : {}
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    return collection
      .find(
        this.filters.normalise(query),
        this.sessionOptions(this._findOptionsNormalize(options), session)
      )
      .toArray()
  }

  findOne<Type>(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions,
    session?: ClientSession
  ): Promise<Type> {
    query = query ? query : {}
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    return collection.findOne(
      this.filters.normalise(query),
      this.sessionOptions(this._findOptionsNormalize(options), session)
    )
  }

  count(
    collectionName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions,
    session?: ClientSession
  ): Promise<number> {
    query = query ? query : {}
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    return collection.countDocuments(
      this.filters.normalise(query),
      this.sessionOptions(this._findOptionsNormalize(options), session)
    )
  }

  async groupCount(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection,
    session?: ClientSession
  ): Promise<Array<{ _id: any; count: number }>> {
    query = query ? query : {}
    let collection = this.getCollection(collectionName)

    /*
    var groupFields = ['width', 'height'];
    var docs = [
      {width: 10, height: 20},
      {width: 10, height: 20},
      {width: 10, height: 20},
      {width: 3, height: 5},
      {width: 3, height: 5},
    ];
    var result = [
      {_id: {width: 10, height: 20}, count: 3},
      {_id: {width: 3, height: 5}, count: 2}
    ];
    */
    let pipeline: QueryPipeline[] = []
    if (query) pipeline.push({ $match: this.filters.normalise(query) })
    let aggregateId = {}
    groupFields.forEach((field) => {
      aggregateId[field] = '$' + field
    })
    pipeline.push({
      $group: {
        _id: aggregateId,
        count: { $sum: 1 },
      },
    })
    pipeline.push({ $project: { count: 1 } })

    return await collection
      .aggregate(pipeline, this.sessionOptions({}, session))
      .toArray()
  }

  async findGroup<Type>(
    collectionName: string,
    groupFields: string[],
    query?: QuerySelection,
    session?: ClientSession
  ): Promise<Type[]> {
    query = query ? query : {}
    var collection = this.getCollection(collectionName)

    /*
    var groupFields = ['userId'];
    var docs = [
      {_id: 1, userId: 1, created: new ISODate("2020-01-01T00:00:00Z")},
      {_id: 2, userId: 1, created: new ISODate("2020-01-01T00:00:00Z")},
      {_id: 3, userId: 2, created: new ISODate("2020-01-01T00:00:00Z")},
      {_id: 4, userId: 2, created: new ISODate("2020-01-01T00:00:00Z")},
      {_id: 5, userId: 2, created: new ISODate("2020-01-01T00:00:00Z")},
    ];
    var result = [
      {_id: 1, userId: 1, created: new ISODate("2020-01-01T00:00:00Z")},
      {_id: 3, userId: 2, created: new ISODate("2020-01-01T00:00:00Z")}
    ];
    */

    var pipeline: QueryPipeline[] = []
    if (query) pipeline.push({ $match: this.filters.normalise(query) })
    var aggregateId = {}
    groupFields.forEach((field) => {
      aggregateId[field] = '$' + field
    })
    pipeline.push({
      $group: {
        _id: aggregateId,
        data: { $first: '$$ROOT' },
      },
    })
    pipeline.push({
      $replaceRoot: { newRoot: '$data' },
    })

    return await collection
      .aggregate(pipeline, this.sessionOptions({}, session))
      .toArray()
  }

  async insertMany<Type>(
    collectionName: string,
    objects: Type[],
    options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResultInsertMany> {
    options = options ? options : {}
    var collection = this.getCollection(collectionName)
    var response = await collection.insertMany(
      objects,
      this.sessionOptions(options, session)
    )
    return {
      count: response.insertedCount,
      ids: response.insertedIds,
    }
  }

  async insertOne<Type>(
    collectionName: string,
    object: Type,
    options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResultInsertOne> {
    options = options ? options : {}
    var collection = this.getCollection(collectionName)
    var response = await collection.insertOne(
      object,
      this.sessionOptions(options, session)
    )
    return {
      count: response.insertedCount,
      id: response.insertedId,
    }
  }

  async updateMany(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResult> {
    options = options ? options : {}
    var collection = this.getCollection(collectionName)
    var response = await collection.updateMany(
      this.filters.normalise(querySelect),
      queryUpdate,
      this.sessionOptions(options, session)
    )
    return { count: response.modifiedCount + response.upsertedCount }
  }

  async updateOne(
    collectionName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options: any,
    session?: ClientSession
  ): Promise<QueryPersistResult> {
    options = options ? options : {}
    var collection = this.getCollection(collectionName)
    var response = await collection.updateOne(
      this.filters.normalise(querySelect),
      queryUpdate,
      this.sessionOptions(options, session)
    )
    return { count: response.modifiedCount + response.upsertedCount }
  }

  async upsertMany(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResultUpsert> {
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    const response = await collection.updateMany(
      this.filters.normalise(filter),
      update,
      this.sessionOptions({ ...options, upsert: true }, session)
    )
    return {
      count: response.modifiedCount + response.upsertedCount,
      upsertedCount: response.upsertedCount,
      upsertedId: response.upsertedId ?? undefined,
    }
  }

  async upsertOne(
    collectionName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResultUpsert> {
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    const response = await collection.updateOne(
      this.filters.normalise(filter),
      update,
      this.sessionOptions({ ...options, upsert: true }, session)
    )
    return {
      count: response.modifiedCount + response.upsertedCount,
      upsertedCount: response.upsertedCount,
      upsertedId: response.upsertedId ?? undefined,
    }
  }

  async deleteMany(
    collectionName: string,
    query: QuerySelection,
    _options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResult> {
    var collection = this.getCollection(collectionName)
    var response = await collection.deleteMany(
      this.filters.normalise(query),
      this.sessionOptions({}, session)
    )
    return { count: response.deletedCount }
  }

  async deleteOne(
    collectionName: string,
    query: QuerySelection,
    _options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResult> {
    var collection = this.getCollection(collectionName)
    var response = await collection.deleteOne(
      this.filters.normalise(query),
      this.sessionOptions({}, session)
    )
    return { count: response.deletedCount }
  }

  async incrementCounter(
    collectionName: string,
    counterName: string,
    options?: any,
    session?: ClientSession
  ): Promise<number> {
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    const result = await collection.findOneAndUpdate(
      { _id: counterName },
      { $inc: { seq: 1 } },
      this.sessionOptions(
        { ...options, upsert: true, returnDocument: 'after' },
        session
      )
    )
    // Driver v6 returns the document directly by default; the `.value` fallback guards against
    // an `includeResultMetadata: true` caller-supplied option wrapping the response in
    // { value: <doc> }, matching how bulkWrite (above) normalizes driver-shape differences.
    return (result?.value ?? result).seq
  }

  async bulkWrite(
    collectionName: string,
    ops: BulkWriteOp[],
    options?: any,
    session?: ClientSession
  ): Promise<QueryPersistResultBulk> {
    options = options ? options : {}
    const collection = this.getCollection(collectionName)
    const driverOps = ops.map((op) => {
      if ('insertOne' in op) {
        return { insertOne: { document: op.insertOne.document } }
      } else if ('updateOne' in op) {
        return {
          updateOne: {
            filter: this.filters.normalise(op.updateOne.filter),
            update: op.updateOne.update,
          },
        }
      } else if ('updateMany' in op) {
        return {
          updateMany: {
            filter: this.filters.normalise(op.updateMany.filter),
            update: op.updateMany.update,
          },
        }
      } else if ('deleteOne' in op) {
        return {
          deleteOne: { filter: this.filters.normalise(op.deleteOne.filter) },
        }
      } else if ('deleteMany' in op) {
        return {
          deleteMany: { filter: this.filters.normalise(op.deleteMany.filter) },
        }
      } else {
        throw new Error('Unsupported bulkWrite operation')
      }
    })
    // ordered: true is forced (not left to caller override) to keep semantics uniform with the
    // other DataSourceInterface implementations, none of which expose an unordered mode
    const response = await collection.bulkWrite(
      driverOps,
      this.sessionOptions({ ...options, ordered: true }, session)
    )
    return {
      insertedCount: response.insertedCount,
      matchedCount: response.matchedCount,
      modifiedCount: response.modifiedCount,
      deletedCount: response.deletedCount,
      upsertedCount: response.upsertedCount,
      insertedIds: response.insertedIds,
      upsertedIds: response.upsertedIds,
    }
  }

  drop(collectionName: string): Promise<any> {
    return this.getCollection(collectionName)
      .drop()
      .catch((error) => {
        // Ignore error code 26 'ns not found'
        // - otherwise re-throw
        if (error.code != 26) throw error
      })
  }

  createIndex(
    collectionName: string,
    indexSpec: IndexSpec | string,
    options?: IndexOptions
  ): Promise<any> {
    var collection = this.getCollection(collectionName)
    return collection.createIndex(indexSpec, options)
  }

  dropIndex(collectionName: string, indexName: string): Promise<any> {
    var collection = this.getCollection(collectionName)
    return collection.dropIndex(indexName)
  }

  dropIndexes(collectionName: string): Promise<any> {
    var collection = this.getCollection(collectionName)
    return collection.dropIndexes.apply(collection)
  }

  async close(): Promise<any> {
    if (this.client) {
      await this.client.close(true)
    }
    return this
  }

  private _findOptionsNormalize(options) {
    options = options ? options : {}
    if (options.fields) {
      options.projection = options.fields
      delete options.fields
    }
    return options
  }

  private getCollection(collectionName: string) {
    return this.db.collection(collectionName)
  }

  // The driver joins an operation to a transaction through its `session` option. The key is only
  // added when there is a session, so calls outside a transaction send what the caller passed.
  private sessionOptions<Options extends object>(
    options: Options,
    session?: ClientSession
  ): Options & { session?: ClientSession } {
    return session ? { ...options, session } : options
  }

  // Every concurrent caller gets its own dedicated MongodbTransactionLease bound to its own
  // ClientSession - no "Transaction already in progress" guard is needed here because there is
  // no shared session state left to guard. Mirrors DataSourceMysql.transactionStart().
  async transactionStart(): Promise<DataSourceInterface> {
    const session = await this.client.startSession()
    session.startTransaction()
    this.activeLeaseCount++
    return new MongodbTransactionLease(this, session)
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

  // Called by MongodbTransactionLease on commit/rollback. Not part of DataSourceInterface -
  // internal bookkeeping only, exposed publicly because TypeScript has no "friend class"
  // mechanism to share it privately between DataSourceMongodb and MongodbTransactionLease.
  releaseLease(): void {
    this.activeLeaseCount = Math.max(0, this.activeLeaseCount - 1)
  }
}

export default DataSourceMongodb
