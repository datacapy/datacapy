import {
  DataSourceInterface,
  QuerySelection,
  QuerySelectionOptions,
  QueryUpdate,
  QueryPersistResult,
  QueryPersistResultInsertMany,
  QueryPersistResultInsertOne,
  QueryPersistResultUpsert,
} from '../interface'
import type { MysqlQueryOperations } from './mysql-query-operations'

// The read and write methods shared by DataSourceMysql and MysqlTransactionLease. This base is
// MySQL only: leases in other drivers follow their own driver rather than a common base class.
// The methods are async so that a failed assertOpen() rejects instead of throwing synchronously.
export abstract class MysqlForwardingDataSource implements Pick<
  DataSourceInterface,
  | 'find'
  | 'findOne'
  | 'count'
  | 'insertMany'
  | 'insertOne'
  | 'updateMany'
  | 'updateOne'
  | 'upsertMany'
  | 'upsertOne'
  | 'deleteMany'
  | 'deleteOne'
  | 'findGroup'
  | 'groupCount'
> {
  protected abstract queryOps: MysqlQueryOperations

  protected assertOpen(): void {}

  async find<Type>(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type[]> {
    this.assertOpen()
    return this.queryOps.find<Type>(tableName, query, options)
  }

  async findOne<Type>(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type | null> {
    this.assertOpen()
    return this.queryOps.findOne<Type>(tableName, query, options)
  }

  async count(
    tableName: string,
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<number> {
    this.assertOpen()
    return this.queryOps.count(tableName, query, options)
  }

  async insertMany<Type>(
    tableName: string,
    objects: Type[],
    options?: any
  ): Promise<QueryPersistResultInsertMany> {
    this.assertOpen()
    return this.queryOps.insertMany<Type>(tableName, objects, options)
  }

  async insertOne<Type>(
    tableName: string,
    object: Type,
    options?: any
  ): Promise<QueryPersistResultInsertOne> {
    this.assertOpen()
    return this.queryOps.insertOne<Type>(tableName, object, options)
  }

  async updateMany(
    tableName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.queryOps.updateMany(
      tableName,
      querySelect,
      queryUpdate,
      options
    )
  }

  async updateOne(
    tableName: string,
    querySelect: QuerySelection,
    queryUpdate: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.queryOps.updateOne(tableName, querySelect, queryUpdate, options)
  }

  async upsertMany(
    tableName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    this.assertOpen()
    return this.queryOps.upsertMany(tableName, filter, update, options)
  }

  async upsertOne(
    tableName: string,
    filter: QuerySelection,
    update: QueryUpdate,
    options?: any
  ): Promise<QueryPersistResultUpsert> {
    this.assertOpen()
    return this.queryOps.upsertOne(tableName, filter, update, options)
  }

  async deleteMany(
    tableName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.queryOps.deleteMany(tableName, query, options)
  }

  async deleteOne(
    tableName: string,
    query: QuerySelection,
    options?: any
  ): Promise<QueryPersistResult> {
    this.assertOpen()
    return this.queryOps.deleteOne(tableName, query, options)
  }

  async findGroup<Type>(
    tableName: string,
    groupFields: string[],
    query?: QuerySelection,
    options?: QuerySelectionOptions
  ): Promise<Type[]> {
    this.assertOpen()
    return this.queryOps.findGroup<Type>(tableName, groupFields, query, options)
  }

  async groupCount(
    tableName: string,
    groupFields: string[],
    query?: QuerySelection
  ): Promise<Array<{ _id: any; count: number }>> {
    this.assertOpen()
    return this.queryOps.groupCount(tableName, groupFields, query)
  }
}
