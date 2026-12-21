import { BAD_QUERIES, QUERY_CALLS } from '../test-utils/badQueries'
import DataSourceMongodb from 'data-source/mongodb'

function createMockSession() {
  return {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    abortTransaction: jest.fn().mockResolvedValue(undefined),
    endSession: jest.fn().mockResolvedValue(undefined),
  }
}

function createMockCollection() {
  const collection: any = {
    insertOne: jest
      .fn()
      .mockResolvedValue({ insertedCount: 1, insertedId: 'x1' }),
    find: jest
      .fn()
      .mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
    drop: jest.fn().mockResolvedValue(undefined),
    createIndex: jest.fn().mockResolvedValue(undefined),
    findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'invoice', seq: 3 }),
  }
  return collection
}

function buildDataSource() {
  const collection = createMockCollection()
  const startSession = jest.fn()
  const dataSource = new DataSourceMongodb({ url: '' })
  ;(dataSource as any).client = { startSession }
  ;(dataSource as any).db = {
    collection: jest.fn().mockReturnValue(collection),
  }
  return { dataSource, collection, startSession }
}

describe('DataSourceMongodb', () => {
  describe('bulkWrite', () => {
    it('passes ops through 1:1 to the native driver, forces ordered:true, and maps the result', async () => {
      const mockBulkWrite = jest.fn().mockResolvedValue({
        insertedCount: 1,
        matchedCount: 2,
        modifiedCount: 2,
        deletedCount: 1,
        upsertedCount: 0,
        insertedIds: { 0: 'abc' },
        upsertedIds: {},
      })
      const mockCollection = { bulkWrite: mockBulkWrite }
      const dataSource = new DataSourceMongodb({ url: '' })
      ;(dataSource as any).db = {
        collection: jest.fn().mockReturnValue(mockCollection),
      }

      const result = await dataSource.bulkWrite(
        'users',
        [
          { insertOne: { document: { name: 'John' } } },
          {
            updateMany: {
              filter: { active: true },
              update: { $set: { seen: true } },
            },
          },
          { deleteOne: { filter: { _id: '2' } } },
        ],
        { ordered: false }
      )

      expect(mockBulkWrite).toHaveBeenCalledTimes(1)
      const [driverOps, driverOptions] = mockBulkWrite.mock.calls[0]
      expect(driverOps).toEqual([
        { insertOne: { document: { name: 'John' } } },
        {
          updateMany: {
            filter: { active: true },
            update: { $set: { seen: true } },
          },
        },
        { deleteOne: { filter: { _id: '2' } } },
      ])
      // ordered:true is forced regardless of the caller passing ordered:false
      expect(driverOptions.ordered).toBe(true)

      expect(result).toEqual({
        insertedCount: 1,
        matchedCount: 2,
        modifiedCount: 2,
        deletedCount: 1,
        upsertedCount: 0,
        insertedIds: { 0: 'abc' },
        upsertedIds: {},
      })
    })
  })

  describe('incrementCounter', () => {
    it('calls findOneAndUpdate with $inc/upsert/returnDocument and returns the new seq', async () => {
      const { dataSource, collection } = buildDataSource()

      const result = await dataSource.incrementCounter('counters', 'invoice')

      expect(collection.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'invoice' },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' }
      )
      expect(result).toBe(3)
    })

    it('unwraps a { value } result for callers passing includeResultMetadata: true', async () => {
      const { dataSource, collection } = buildDataSource()
      collection.findOneAndUpdate.mockResolvedValue({
        value: { _id: 'invoice', seq: 9 },
      })

      const result = await dataSource.incrementCounter('counters', 'invoice', {
        includeResultMetadata: true,
      })

      expect(result).toBe(9)
    })
  })

  describe('transaction leases', () => {
    it('issues independent leases for concurrent transactionStart() calls', async () => {
      const { dataSource, startSession } = buildDataSource()
      const sessionA = createMockSession()
      const sessionB = createMockSession()
      startSession
        .mockResolvedValueOnce(sessionA)
        .mockResolvedValueOnce(sessionB)

      const leaseA = await dataSource.transactionStart()
      const leaseB = await dataSource.transactionStart()

      expect(leaseA).not.toBe(leaseB)
      expect(startSession).toHaveBeenCalledTimes(2)
      expect(sessionA.startTransaction).toHaveBeenCalledTimes(1)
      expect(sessionB.startTransaction).toHaveBeenCalledTimes(1)
      expect(dataSource.hasActiveLeases()).toBe(true)
    })

    it('never throws "already in progress" for concurrent transactionStart() calls', async () => {
      const { dataSource, startSession } = buildDataSource()
      startSession
        .mockResolvedValueOnce(createMockSession())
        .mockResolvedValueOnce(createMockSession())

      await dataSource.transactionStart()
      await expect(dataSource.transactionStart()).resolves.toBeDefined()
    })

    it('a plain find() concurrent with an open lease does not use the lease session', async () => {
      const { dataSource, startSession, collection } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())

      await dataSource.transactionStart()
      await dataSource.find('things')

      expect(collection.find.mock.calls[0][1]).not.toHaveProperty('session')
    })

    it('commit calls commitTransaction() + endSession() and clears the lease', async () => {
      const { dataSource, startSession } = buildDataSource()
      const session = createMockSession()
      startSession.mockResolvedValueOnce(session)

      const lease = await dataSource.transactionStart()
      await lease.transactionCommit()

      expect(session.commitTransaction).toHaveBeenCalledTimes(1)
      expect(session.endSession).toHaveBeenCalledTimes(1)
      expect(dataSource.hasActiveLeases()).toBe(false)
    })

    it('rollback calls abortTransaction() + endSession() and clears the lease', async () => {
      const { dataSource, startSession } = buildDataSource()
      const session = createMockSession()
      startSession.mockResolvedValueOnce(session)

      const lease = await dataSource.transactionStart()
      await lease.transactionRollback()

      expect(session.abortTransaction).toHaveBeenCalledTimes(1)
      expect(session.endSession).toHaveBeenCalledTimes(1)
      expect(dataSource.hasActiveLeases()).toBe(false)
    })

    it('throws the closed-lease message when used after commit', async () => {
      const { dataSource, startSession } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())

      const lease = await dataSource.transactionStart()
      await lease.transactionCommit()

      await expect(lease.find('things')).rejects.toThrow(
        'This transaction lease has already been committed or rolled back'
      )
    })

    it('throws the closed-lease message when used after rollback', async () => {
      const { dataSource, startSession } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())

      const lease = await dataSource.transactionStart()
      await lease.transactionRollback()

      await expect(lease.find('things')).rejects.toThrow(
        'This transaction lease has already been committed or rolled back'
      )
    })

    it('a CRUD method invoked through the lease passes the session to the driver', async () => {
      const { dataSource, startSession, collection } = buildDataSource()
      const session = createMockSession()
      startSession.mockResolvedValueOnce(session)

      const lease = await dataSource.transactionStart()
      await lease.insertOne('things', { _id: 't1' })

      expect(collection.insertOne).toHaveBeenCalledWith(
        { _id: 't1' },
        { session }
      )
    })

    it('the same CRUD method on the parent sends no session key', async () => {
      const { dataSource, startSession, collection } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())

      await dataSource.transactionStart()
      await dataSource.insertOne('things', { _id: 't1' })

      expect(collection.insertOne.mock.calls[0][1]).not.toHaveProperty(
        'session'
      )
    })

    it('incrementCounter invoked through the lease passes the session to the driver', async () => {
      const { dataSource, startSession, collection } = buildDataSource()
      const session = createMockSession()
      startSession.mockResolvedValueOnce(session)

      const lease = await dataSource.transactionStart()
      const result = await lease.incrementCounter('counters', 'invoice')

      expect(collection.findOneAndUpdate.mock.calls[0][2]).toHaveProperty(
        'session',
        session
      )
      expect(result).toBe(3)
    })

    it('a DDL method invoked through the lease sends no session - DDL always escapes the transaction', async () => {
      const { dataSource, startSession, collection } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())

      const lease = await dataSource.transactionStart()
      await lease.drop('things')
      await lease.createIndex('things', { name: 1 })

      expect(collection.drop).toHaveBeenCalledWith()
      expect(collection.createIndex).toHaveBeenCalledWith(
        { name: 1 },
        undefined
      )
    })

    // Each method's own arguments, with the options slot present where the lease forwards it
    it.each([
      ['find', ['things', {}, {}]],
      ['findOne', ['things', {}, {}]],
      ['count', ['things', {}, {}]],
      ['groupCount', ['things', ['a'], {}]],
      ['findGroup', ['things', ['a'], {}]],
      ['insertMany', ['things', [], {}]],
      ['insertOne', ['things', {}, {}]],
      ['updateMany', ['things', {}, {}, {}]],
      ['updateOne', ['things', {}, {}, {}]],
      ['upsertMany', ['things', {}, {}, {}]],
      ['upsertOne', ['things', {}, {}, {}]],
      ['incrementCounter', ['counters', 'invoice', {}]],
      ['deleteMany', ['things', {}, {}]],
      ['deleteOne', ['things', {}, {}]],
      ['bulkWrite', ['things', [], {}]],
    ])('%s passes the lease session to the parent', async (method, args) => {
      const { dataSource, startSession } = buildDataSource()
      const session = createMockSession()
      startSession.mockResolvedValueOnce(session)
      const spy = jest
        .spyOn(dataSource as any, method)
        .mockResolvedValue(undefined)

      const lease = await dataSource.transactionStart()
      await (lease as any)[method](...args)

      expect(spy).toHaveBeenCalledWith(...args, session)
    })

    it.each([
      ['drop', ['things']],
      ['createIndex', ['things', { name: 1 }, {}]],
      ['dropIndex', ['things', 'index']],
      ['dropIndexes', ['things']],
    ])('%s delegates to the parent without a session', async (method, args) => {
      const { dataSource, startSession } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())
      const spy = jest
        .spyOn(dataSource as any, method)
        .mockResolvedValue(undefined)

      const lease = await dataSource.transactionStart()
      await (lease as any)[method](...args)

      expect(spy.mock.calls[0]).toEqual(args)
    })

    it('rejects a nested transaction', async () => {
      const { dataSource, startSession } = buildDataSource()
      startSession.mockResolvedValueOnce(createMockSession())

      const lease = await dataSource.transactionStart()

      await expect(lease.transactionStart()).rejects.toThrow(
        'This datasource instance is already a transaction lease - nested transactions are not supported'
      )
    })
  })
})

describe('DataSourceMongodb query checks', () => {
  describe.each(QUERY_CALLS)('%s', (_method, call) => {
    it.each(BAD_QUERIES)('rejects %s', async (_name, query) => {
      const { dataSource, collection, startSession } = buildDataSource()
      startSession.mockReturnValue(createMockSession())
      const getCollection = (dataSource as any).db.collection

      await expect((async () => call(dataSource, query))()).rejects.toThrow(
        'Invalid query'
      )
      const lease = await dataSource.transactionStart()
      await expect((async () => call(lease, query))()).rejects.toThrow(
        'Invalid query'
      )

      // The mock collection has no query methods beyond find, so nothing else could have run
      expect(collection.find).not.toHaveBeenCalled()
      expect(getCollection).toHaveBeenCalled()
    })
  })
})
