import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { DataSourceInterface, DataSourceMongodb } from '../dist/index'

// A real MongoDB replica set (transactions need one), started by scripts/test-integration.sh.
// Unit tests mock the collection, so only this suite proves the driver accepts what we send.

const MONGO_URL = `${process.env.DATACAPY_TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27018'}/datacapy_transaction_test`

interface Thing {
  _id: string
  group?: string
  size?: number
}

const COLLECTION = 'tx_thing'

describe('MongoDB transactions', () => {
  const dataSource = new DataSourceMongodb({ url: MONGO_URL })
  const leases: DataSourceInterface[] = []

  const begin = async () => {
    const lease = await dataSource.transactionStart()
    leases.push(lease)
    return lease
  }

  const ids = async (source: DataSourceInterface) =>
    ((await source.find(COLLECTION, {}, { sort: { _id: 1 } })) as Thing[]).map(
      (thing) => thing._id
    )

  before(async () => {
    await dataSource.connect()
  })
  after(async () => {
    // A failed test can leave a lease open, which would block the drop below
    for (const lease of leases) {
      await lease.transactionRollback().catch(() => {})
    }
    await dataSource.drop(COLLECTION)
    await dataSource.close()
  })
  beforeEach(async () => {
    await dataSource.drop(COLLECTION)
    await dataSource.insertOne(COLLECTION, { _id: 'seed', group: 'a' })
  })

  it('makes writes visible on commit', async () => {
    const lease = await begin()
    await lease.insertOne(COLLECTION, { _id: 'new' })
    await lease.transactionCommit()

    assert.deepEqual(await ids(dataSource), ['new', 'seed'])
  })

  it('discards writes on rollback', async () => {
    const lease = await begin()
    await lease.insertOne(COLLECTION, { _id: 'new' })
    await lease.deleteOne(COLLECTION, { _id: 'seed' })
    await lease.transactionRollback()

    assert.deepEqual(await ids(dataSource), ['seed'])
  })

  it('reads its own uncommitted writes, which the parent cannot see', async () => {
    const lease = await begin()
    await lease.insertOne(COLLECTION, { _id: 'new' })

    assert.deepEqual(await ids(lease), ['new', 'seed'])
    assert.deepEqual(await ids(dataSource), ['seed'])
    await lease.transactionRollback()
  })

  it('isolates concurrent leases', async () => {
    const first = await begin()
    const second = await begin()
    await first.insertOne(COLLECTION, { _id: 'first' })
    await second.insertOne(COLLECTION, { _id: 'second' })

    assert.deepEqual(await ids(first), ['first', 'seed'])
    assert.deepEqual(await ids(second), ['second', 'seed'])

    await first.transactionCommit()
    await second.transactionRollback()
    assert.deepEqual(await ids(dataSource), ['first', 'seed'])
  })

  it('runs every CRUD method through a lease, and rolls all of them back', async () => {
    const lease = await begin()

    await lease.insertMany(COLLECTION, [
      { _id: 'b', group: 'a', size: 1 },
      { _id: 'c', group: 'b', size: 1 },
    ])
    assert.equal(
      ((await lease.findOne(COLLECTION, { _id: 'b' })) as Thing).size,
      1
    )
    assert.equal(await lease.count(COLLECTION, { group: 'a' }), 2)
    assert.equal((await lease.groupCount(COLLECTION, ['group'])).length, 2)
    assert.equal((await lease.findGroup(COLLECTION, ['group'])).length, 2)
    await lease.updateOne(COLLECTION, { _id: 'b' }, { $set: { size: 2 } }, {})
    await lease.updateMany(COLLECTION, { group: 'a' }, { $set: { size: 3 } })
    await lease.upsertOne(COLLECTION, { _id: 'd' }, { $set: { size: 4 } })
    await lease.upsertMany(COLLECTION, { _id: 'e' }, { $set: { size: 5 } })
    assert.equal(await lease.incrementCounter(COLLECTION, 'counter'), 1)
    await lease.bulkWrite(COLLECTION, [
      { insertOne: { document: { _id: 'f' } } },
      { updateOne: { filter: { _id: 'c' }, update: { $set: { size: 6 } } } },
      { deleteOne: { filter: { _id: 'd' } } },
    ])
    await lease.deleteOne(COLLECTION, { _id: 'e' })
    await lease.deleteMany(COLLECTION, { group: 'b' })

    assert.deepEqual(await ids(lease), ['b', 'counter', 'f', 'seed'])
    assert.deepEqual(await ids(dataSource), ['seed'])

    await lease.transactionRollback()
    assert.deepEqual(await ids(dataSource), ['seed'])
    assert.equal(
      (await dataSource.findOne<Thing>(COLLECTION, { _id: 'seed' })).size,
      undefined
    )
  })

  it('creates a missing collection inside a transaction', async () => {
    await dataSource.drop(COLLECTION)

    const lease = await begin()
    await lease.insertOne(COLLECTION, { _id: 'new' })
    await lease.transactionCommit()

    assert.deepEqual(await ids(dataSource), ['new'])
  })

  it('runs DDL outside the transaction', async () => {
    const lease = await begin()
    await lease.createIndex(COLLECTION, { group: 1 }, { name: 'group' })
    await lease.dropIndex(COLLECTION, 'group')
    await lease.createIndex(COLLECTION, { size: 1 })
    await lease.dropIndexes(COLLECTION)
    await lease.drop(COLLECTION)
    await lease.transactionRollback()

    assert.deepEqual(await ids(dataSource), [])
  })

  it('refuses a closed lease', async () => {
    const lease = await begin()
    await lease.transactionCommit()

    await assert.rejects(
      lease.find(COLLECTION),
      /already been committed or rolled back/
    )
  })
})
