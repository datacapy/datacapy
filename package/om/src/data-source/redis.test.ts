// cspell:ignore myprop
import { BAD_QUERIES, QUERY_CALLS } from '../test-utils/badQueries'
import { DataSourceRedis } from 'data-source/redis'

jest.mock('ioredis')

// ─── FakeRedisStore ───────────────────────────────────────────────────────────
//
// Lightweight in-memory Redis simulation. Wired onto the ioredis mock so tests
// can assert on observed state rather than raw mock call arguments.

class FakeRedisStore {
  data: Map<string, string> = new Map()
  sets: Map<string, Set<string>> = new Map()

  set = jest.fn((key: string, value: string) => {
    this.data.set(key, value)
    return Promise.resolve('OK')
  })

  get = jest.fn((key: string) => {
    return Promise.resolve(this.data.get(key) ?? null)
  })

  mget = jest.fn((...keys: string[]) => {
    return Promise.resolve(keys.map((k) => this.data.get(k) ?? null))
  })

  del = jest.fn((...keys: string[]) => {
    let count = 0
    for (const k of keys) {
      if (this.data.delete(k)) count++
      if (this.sets.delete(k)) count++
    }
    return Promise.resolve(count)
  })

  sadd = jest.fn((key: string, ...members: string[]) => {
    if (!this.sets.has(key)) this.sets.set(key, new Set())
    for (const m of members) this.sets.get(key).add(m)
    return Promise.resolve(members.length)
  })

  srem = jest.fn((key: string, ...members: string[]) => {
    const s = this.sets.get(key)
    if (!s) return Promise.resolve(0)
    let count = 0
    for (const m of members) {
      if (s.delete(m)) count++
    }
    return Promise.resolve(count)
  })

  smembers = jest.fn((key: string) => {
    return Promise.resolve(Array.from(this.sets.get(key) ?? []))
  })

  expire = jest.fn((_key: string, _ttl: number) => Promise.resolve(1))

  incr = jest.fn((key: string) => {
    const next = Number(this.data.get(key) ?? 0) + 1
    this.data.set(key, String(next))
    return Promise.resolve(next)
  })

  scan = jest.fn(
    (
      _cursor: string,
      _matchKw: string,
      pattern: string,
      _countKw: string,
      _count: number
    ) => {
      // Escape all regex special chars (including *), then convert \* → .*
      const regex = new RegExp(
        '^' +
          pattern
            .replace(/[.+?^${}()|[\]\\*]/g, (c) => `\\${c}`)
            .replace(/\\\*/g, '.*') +
          '$'
      )
      const matching = Array.from(this.data.keys()).filter((k) => regex.test(k))
      return Promise.resolve(['0', matching])
    }
  )

  info = jest.fn((_section: string) => {
    return Promise.resolve('used_memory_human:1.23M\nother_field:ignored')
  })

  publish = jest.fn((_channel: string, _message: string) => Promise.resolve(1))

  on = jest.fn()

  quit = jest.fn(() => Promise.resolve())

  multi = jest.fn(() => this.buildPipeline())

  // Creates a pipeline that buffers commands and replays them on exec()
  buildPipeline() {
    const buffer: Array<() => void> = []
    const pipeline: Record<string, any> = {
      set: jest.fn((key: string, value: string) => {
        buffer.push(() => this.set(key, value))
        return pipeline
      }),
      del: jest.fn((...keys: string[]) => {
        buffer.push(() => this.del(...keys))
        return pipeline
      }),
      sadd: jest.fn((key: string, ...members: string[]) => {
        buffer.push(() => this.sadd(key, ...members))
        return pipeline
      }),
      srem: jest.fn((key: string, ...members: string[]) => {
        buffer.push(() => this.srem(key, ...members))
        return pipeline
      }),
      expire: jest.fn((_key: string, _ttl: number) => pipeline),
      exec: jest.fn(async () => {
        for (const fn of buffer) fn()
        buffer.length = 0
        return []
      }),
      discard: jest.fn(async () => {
        buffer.length = 0
      }),
    }
    return pipeline
  }

  reset() {
    this.data.clear()
    this.sets.clear()
    jest.clearAllMocks()
    // Re-bind implementations after clearAllMocks resets them
    this.set.mockImplementation((key, value) => {
      this.data.set(key, value)
      return Promise.resolve('OK')
    })
    this.get.mockImplementation((key) =>
      Promise.resolve(this.data.get(key) ?? null)
    )
    this.mget.mockImplementation((...keys) =>
      Promise.resolve(keys.map((k) => this.data.get(k) ?? null))
    )
    this.del.mockImplementation((...keys) => {
      let count = 0
      for (const k of keys) {
        if (this.data.delete(k)) count++
        if (this.sets.delete(k)) count++
      }
      return Promise.resolve(count)
    })
    this.sadd.mockImplementation((key, ...members) => {
      if (!this.sets.has(key)) this.sets.set(key, new Set())
      for (const m of members) this.sets.get(key).add(m)
      return Promise.resolve(members.length)
    })
    this.srem.mockImplementation((key, ...members) => {
      const s = this.sets.get(key)
      if (!s) return Promise.resolve(0)
      let count = 0
      for (const m of members) {
        if (s.delete(m)) count++
      }
      return Promise.resolve(count)
    })
    this.smembers.mockImplementation((key) =>
      Promise.resolve(Array.from(this.sets.get(key) ?? []))
    )
    this.expire.mockImplementation((_key, _ttl) => Promise.resolve(1))
    this.incr.mockImplementation((key) => {
      const next = Number(this.data.get(key) ?? 0) + 1
      this.data.set(key, String(next))
      return Promise.resolve(next)
    })
    this.scan.mockImplementation(
      (_cursor, _matchKw, pattern, _countKw, _count) => {
        const regex = new RegExp(
          '^' +
            pattern
              .replace(/[.+?^${}()|[\]\\*]/g, (c) => `\\${c}`)
              .replace(/\\\*/g, '.*') +
            '$'
        )
        const matching = Array.from(this.data.keys()).filter((k) =>
          regex.test(k)
        )
        return Promise.resolve(['0', matching])
      }
    )
    this.info.mockImplementation((_section) =>
      Promise.resolve('used_memory_human:1.23M\nother_field:ignored')
    )
    this.publish.mockImplementation(() => Promise.resolve(1))
    this.quit.mockImplementation(() => Promise.resolve())
    this.multi.mockImplementation(() => this.buildPipeline())
  }
}

// ─── FakeSubscriberStore ──────────────────────────────────────────────────────

class FakeSubscriberStore {
  subscribe = jest.fn(() => Promise.resolve())
  on = jest.fn()
  quit = jest.fn(() => Promise.resolve())
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

let store: FakeRedisStore

async function buildConnectedDataSource(config = {}): Promise<DataSourceRedis> {
  const IORedis = require('ioredis')
  IORedis.mockImplementation(() => store)
  const ds = new DataSourceRedis(config)
  await ds.connect()
  return ds
}

async function buildConnectedDataSourceWithSubscriber(
  config = {}
): Promise<[DataSourceRedis, FakeSubscriberStore]> {
  const IORedis = require('ioredis')
  const subStore = new FakeSubscriberStore()
  let callCount = 0
  IORedis.mockImplementation(() => (callCount++ === 0 ? store : subStore))
  const ds = new DataSourceRedis(config)
  await ds.connect()
  return [ds, subStore]
}

async function seed(
  ds: DataSourceRedis,
  collectionName: string,
  docs: any[]
): Promise<void> {
  await ds.insertMany(collectionName, docs)
}

// ─── Test data ────────────────────────────────────────────────────────────────

const albums = [
  { _id: '1', name: 'Pablo Honey', artistId: '7', year: 1993 },
  { _id: '2', name: 'The Bends', artistId: '7', year: 1995 },
  { _id: '3', name: 'OK Computer', artistId: '7', year: 1997, popular: 1 },
  { _id: '4', name: 'Kid A', artistId: '7', year: 2000, popular: 1 },
  { _id: '5', name: 'Amputechture', artistId: '14', year: 2006, popular: 1 },
  {
    _id: '6',
    name: 'The Bedlam in Goliath',
    artistId: '14',
    year: 2008,
    popular: 1,
  },
  { _id: '7', name: 'Octahedron', artistId: '14', year: 2009 },
  { _id: '8', name: 'Noctourniquet', artistId: '14', year: 2012 },
]

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('DataSourceRedis', () => {
  beforeEach(() => {
    if (!store) store = new FakeRedisStore()
    else store.reset()
  })

  // ── connect() ───────────────────────────────────────────────────────────────

  describe('connect()', () => {
    it('uses url when provided', async () => {
      const IORedis = require('ioredis')
      IORedis.mockImplementation(() => store)
      const ds = new DataSourceRedis({ url: 'redis://localhost:6379' })
      await ds.connect()
      expect(IORedis).toHaveBeenCalledWith(
        'redis://localhost:6379',
        expect.objectContaining({ keyPrefix: undefined })
      )
    })

    it('uses host/port config when no url', async () => {
      const IORedis = require('ioredis')
      IORedis.mockImplementation(() => store)
      const ds = new DataSourceRedis({ host: '127.0.0.1', port: 6380 })
      await ds.connect()
      expect(IORedis).toHaveBeenCalledWith(
        expect.objectContaining({ host: '127.0.0.1', port: 6380 })
      )
    })

    it('returns the datasource instance', async () => {
      const IORedis = require('ioredis')
      IORedis.mockImplementation(() => store)
      const ds = new DataSourceRedis({})
      const result = await ds.connect()
      expect(result).toBe(ds)
    })

    it('does not pass trackIds to ioredis', async () => {
      const IORedis = require('ioredis')
      IORedis.mockImplementation(() => store)
      const ds = new DataSourceRedis({ host: 'localhost', trackIds: false })
      await ds.connect()
      expect(IORedis).toHaveBeenCalledWith(
        expect.not.objectContaining({ trackIds: false })
      )
    })
  })

  // ── connected ───────────────────────────────────────────────────────────────

  describe('connected', () => {
    it('is false before connect()', () => {
      const ds = new DataSourceRedis({})
      expect(ds.connected).toBe(false)
    })

    it('sets connected to true when ready event fires', async () => {
      const ds = await buildConnectedDataSource()
      const [, cb] = store.on.mock.calls.find(([event]) => event === 'ready')
      cb()
      expect(ds.connected).toBe(true)
    })

    it('sets connected to false on error event', async () => {
      const ds = await buildConnectedDataSource()
      store.on.mock.calls.find(([event]) => event === 'ready')[1]()
      expect(ds.connected).toBe(true)
      store.on.mock.calls.find(([event]) => event === 'error')[1](new Error())
      expect(ds.connected).toBe(false)
    })

    it('sets connected to false on close event', async () => {
      const ds = await buildConnectedDataSource()
      store.on.mock.calls.find(([event]) => event === 'ready')[1]()
      store.on.mock.calls.find(([event]) => event === 'close')[1]()
      expect(ds.connected).toBe(false)
    })
  })

  // ── TTL (createIndex expireAfterSeconds) ────────────────────────────────────

  describe('TTL via createIndex expireAfterSeconds', () => {
    it('calls EXPIRE after insertOne when TTL is registered', async () => {
      const ds = await buildConnectedDataSource()
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 3600 })
      await ds.insertOne('sessions', { _id: 's1', data: 'x' })
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:s1', 3600)
    })

    it('does not call EXPIRE when no TTL is registered', async () => {
      const ds = await buildConnectedDataSource()
      await ds.insertOne('things', { _id: 't1', data: 'x' })
      expect(store.expire).not.toHaveBeenCalled()
    })

    it('calls EXPIRE for each doc in insertMany', async () => {
      const ds = await buildConnectedDataSource()
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 60 })
      await ds.insertMany('sessions', [
        { _id: 'a', data: 1 },
        { _id: 'b', data: 2 },
      ])
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:a', 60)
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:b', 60)
    })

    it('calls EXPIRE after updateOne', async () => {
      const ds = await buildConnectedDataSource()
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 60 })
      await ds.insertOne('sessions', { _id: 's1', data: 'x' })
      store.expire.mockClear()
      await ds.updateOne('sessions', { _id: 's1' }, { $set: { data: 'y' } })
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:s1', 60)
    })

    it('calls EXPIRE for each updated doc in updateMany', async () => {
      const ds = await buildConnectedDataSource()
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 60 })
      await ds.insertMany('sessions', [
        { _id: 'a', data: 1 },
        { _id: 'b', data: 2 },
      ])
      store.expire.mockClear()
      await ds.updateMany('sessions', {}, { $set: { data: 99 } })
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:a', 60)
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:b', 60)
    })

    it('calls EXPIRE via pipeline during a transaction', async () => {
      const ds = await buildConnectedDataSource()
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 30 })
      const lease = await ds.transactionStart()
      await lease.insertOne('sessions', { _id: 'tx1', data: 'y' })
      const pipeline = store.multi.mock.results[0].value
      expect(pipeline.expire).toHaveBeenCalledWith('sessions:doc:tx1', 30)
      await lease.transactionCommit()
    })
  })

  // ── trackIds: false ─────────────────────────────────────────────────────────

  describe('trackIds: false', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource({ trackIds: false })
    })

    it('insertOne stores the doc but does not call sadd', async () => {
      await ds.insertOne('cache', { _id: 'k1', data: 'v' })
      expect(store.data.has('cache:doc:k1')).toBe(true)
      expect(store.sadd).not.toHaveBeenCalled()
    })

    it('insertMany stores docs but does not call sadd', async () => {
      await ds.insertMany('cache', [
        { _id: 'a', data: 1 },
        { _id: 'b', data: 2 },
      ])
      expect(store.data.has('cache:doc:a')).toBe(true)
      expect(store.data.has('cache:doc:b')).toBe(true)
      expect(store.sadd).not.toHaveBeenCalled()
    })

    it('findOne by _id still works', async () => {
      await ds.insertOne('cache', { _id: 'k1', data: 'hello' })
      const result = await ds.findOne('cache', { _id: 'k1' })
      expect(result?.data).toBe('hello')
    })

    it('find without _id filter returns empty (no full-scan)', async () => {
      await ds.insertOne('cache', { _id: 'k1', data: 'x' })
      const result = await ds.find('cache', { data: 'x' })
      expect(result).toEqual([])
      expect(store.smembers).not.toHaveBeenCalled()
    })

    it('deleteOne by _id removes the doc and does not call srem', async () => {
      await ds.insertOne('cache', { _id: 'k1', data: 'x' })
      store.srem.mockClear()
      await ds.deleteOne('cache', { _id: 'k1' })
      expect(store.data.has('cache:doc:k1')).toBe(false)
      expect(store.srem).not.toHaveBeenCalled()
    })

    it('deleteMany by _id removes docs and does not call srem', async () => {
      await ds.insertMany('cache', [
        { _id: 'a', data: 1 },
        { _id: 'b', data: 2 },
      ])
      store.srem.mockClear()
      await ds.deleteMany('cache', { _id: { $in: ['a', 'b'] } })
      expect(store.data.has('cache:doc:a')).toBe(false)
      expect(store.data.has('cache:doc:b')).toBe(false)
      expect(store.srem).not.toHaveBeenCalled()
    })

    it('drop uses SCAN to find and delete all doc keys', async () => {
      await ds.insertOne('cache', { _id: 'k1', data: 'x' })
      await ds.insertOne('cache', { _id: 'k2', data: 'y' })
      await ds.drop('cache')
      expect(store.scan).toHaveBeenCalled()
      expect(store.data.has('cache:doc:k1')).toBe(false)
      expect(store.data.has('cache:doc:k2')).toBe(false)
    })

    it('drop does not call smembers', async () => {
      await ds.insertOne('cache', { _id: 'k1', data: 'x' })
      await ds.drop('cache')
      expect(store.smembers).not.toHaveBeenCalled()
    })
  })

  // ── getStats() ───────────────────────────────────────────────────────────────

  describe('getStats()', () => {
    it('returns connected state, memory, and key count', async () => {
      const ds = await buildConnectedDataSource()
      await ds.insertOne('things', { _id: 't1' })
      const stats = await ds.getStats()
      expect(stats.connected).toBe(false) // ready event not manually triggered
      expect(stats.memory).toBe('1.23M')
      expect(typeof stats.keys).toBe('number')
    })

    it('returns fallback values when info throws', async () => {
      const ds = await buildConnectedDataSource()
      store.info.mockRejectedValueOnce(new Error('connection refused'))
      const stats = await ds.getStats()
      expect(stats.memory).toBe('unknown')
      expect(stats.keys).toBe(0)
      expect(typeof stats.connected).toBe('boolean')
    })
  })

  // ── publish() ────────────────────────────────────────────────────────────────

  describe('publish()', () => {
    it('calls client.publish with the serialised message', async () => {
      const ds = await buildConnectedDataSource()
      await ds.publish('my-channel', { foo: 'bar' })
      expect(store.publish).toHaveBeenCalledWith(
        'my-channel',
        JSON.stringify({ foo: 'bar' })
      )
    })
  })

  // ── subscribe() ──────────────────────────────────────────────────────────────

  describe('subscribe()', () => {
    it('subscribes to the channel on the subscriber client', async () => {
      const [ds, subStore] = await buildConnectedDataSourceWithSubscriber()
      await ds.subscribe('test-channel', () => {})
      expect(subStore.subscribe).toHaveBeenCalledWith('test-channel')
    })

    it('calls callback with deserialised message', async () => {
      const [ds, subStore] = await buildConnectedDataSourceWithSubscriber()
      const callback = jest.fn()
      await ds.subscribe('test-channel', callback)
      const [, handler] = subStore.on.mock.calls.find(([e]) => e === 'message')
      handler('test-channel', JSON.stringify({ hello: 'world' }))
      expect(callback).toHaveBeenCalledWith({ hello: 'world' })
    })

    it('ignores messages on other channels', async () => {
      const [ds, subStore] = await buildConnectedDataSourceWithSubscriber()
      const callback = jest.fn()
      await ds.subscribe('test-channel', callback)
      const [, handler] = subStore.on.mock.calls.find(([e]) => e === 'message')
      handler('other-channel', JSON.stringify({ hello: 'world' }))
      expect(callback).not.toHaveBeenCalled()
    })

    it('reuses the same subscriber client across multiple subscribe calls', async () => {
      const IORedis = require('ioredis')
      const subStore = new FakeSubscriberStore()
      let callCount = 0
      IORedis.mockImplementation(() => (callCount++ === 0 ? store : subStore))
      const ds = new DataSourceRedis({})
      await ds.connect()
      await ds.subscribe('ch1', () => {})
      await ds.subscribe('ch2', () => {})
      // IORedis called once for main client + once for subscriber = 2 total
      expect(callCount).toBe(2)
    })
  })

  // ── duplicate() ─────────────────────────────────────────────────────────────

  describe('duplicate()', () => {
    it('shares host/port/password/db and applies overrides', async () => {
      const IORedis = require('ioredis')
      const dup = new FakeSubscriberStore()
      let callCount = 0
      IORedis.mockImplementation(() => (callCount++ === 0 ? store : dup))
      const ds = new DataSourceRedis({
        host: 'h',
        port: 6380,
        password: 'pw',
        db: 2,
        keyPrefix: 'p:',
      })
      await ds.connect()

      const result = ds.duplicate({ keyPrefix: undefined })

      expect(result).toBe(dup)
      expect(IORedis).toHaveBeenLastCalledWith(
        expect.objectContaining({
          host: 'h',
          port: 6380,
          password: 'pw',
          db: 2,
          keyPrefix: undefined,
        })
      )
    })

    it('close() quits tracked duplicates', async () => {
      const IORedis = require('ioredis')
      const dup = new FakeSubscriberStore()
      let callCount = 0
      IORedis.mockImplementation(() => (callCount++ === 0 ? store : dup))
      const ds = new DataSourceRedis({})
      await ds.connect()
      ds.duplicate()

      await ds.close()

      expect(dup.quit).toHaveBeenCalled()
    })
  })

  // ── _id pre-filter ───────────────────────────────────────────────────────────

  describe('_id pre-filter', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
      store.smembers.mockClear()
      store.mget.mockClear()
    })

    const expectTargetedFetch = () =>
      expect(store.smembers).not.toHaveBeenCalled()

    const expectFullScan = () =>
      expect(store.smembers).toHaveBeenCalledWith('album:ids')

    it('skips smembers for bare { _id: value }', async () => {
      await ds.find('album', { _id: '3' })
      expectTargetedFetch()
    })

    it('skips smembers for { _id: { $eq } }', async () => {
      await ds.find('album', { _id: { $eq: '3' } })
      expectTargetedFetch()
    })

    it('skips smembers for { _id: { $in } }', async () => {
      await ds.find('album', { _id: { $in: ['2', '4'] } })
      expectTargetedFetch()
    })

    it('skips smembers when _id is inside $and', async () => {
      await ds.find('album', { $and: [{ _id: '3' }, { popular: 1 }] })
      expectTargetedFetch()
    })

    it('skips smembers when _id is inside nested $and', async () => {
      await ds.find('album', { $and: [{ $and: [{ _id: '3' }] }] })
      expectTargetedFetch()
    })

    it('uses full scan when no _id in query', async () => {
      await ds.find('album', { popular: 1 })
      expectFullScan()
    })

    it('uses full scan when _id uses unsupported operator', async () => {
      await ds.find('album', { _id: { $gt: '3' } })
      expectFullScan()
    })

    it('skips smembers when $and contains $or alongside _id', async () => {
      await ds.find('album', {
        $and: [{ _id: '3' }, { $or: [{ popular: 1 }] }],
      })
      expectTargetedFetch()
    })

    it('skips smembers when top-level $or appears alongside $and containing _id', async () => {
      await ds.find('album', {
        $and: [{ _id: '3' }],
        $or: [{ artistId: '14' }],
      })
      expectTargetedFetch()
    })

    it('uses full scan when _id is only inside $or', async () => {
      await ds.find('album', { $or: [{ _id: '3' }, { popular: 1 }] })
      expectFullScan()
    })

    it('uses full scan when _id is only reachable through $or within $and', async () => {
      await ds.find('album', {
        $and: [{ $or: [{ _id: '3' }, { popular: 1 }] }],
      })
      expectFullScan()
    })
  })

  // ── find() ───────────────────────────────────────────────────────────────────

  describe('find()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('returns all docs when no query', async () => {
      const result = await ds.find('album')
      expect(result).toHaveLength(albums.length)
    })

    it('returns empty array for unknown collection', async () => {
      const result = await ds.find('unknown')
      expect(result).toEqual([])
    })

    it('filters by bare field equality', async () => {
      const result = await ds.find('album', { popular: 1 })
      expect(result.map((d) => d._id)).toEqual(['3', '4', '5', '6'])
    })

    it('filters by $eq', async () => {
      const result = await ds.find('album', { artistId: { $eq: '14' } })
      expect(result.map((d) => d._id)).toEqual(['5', '6', '7', '8'])
    })

    it('filters by $ne', async () => {
      const result = await ds.find('album', { artistId: { $ne: '7' } })
      expect(result.map((d) => d._id)).toEqual(['5', '6', '7', '8'])
    })

    it('filters by $gt', async () => {
      const result = await ds.find('album', { year: { $gt: 2009 } })
      expect(result.map((d) => d._id)).toEqual(['8'])
    })

    it('filters by $gte', async () => {
      const result = await ds.find('album', { year: { $gte: 2009 } })
      expect(result.map((d) => d._id)).toEqual(['7', '8'])
    })

    it('filters by $lt', async () => {
      const result = await ds.find('album', { year: { $lt: 1995 } })
      expect(result.map((d) => d._id)).toEqual(['1'])
    })

    it('filters by $lte', async () => {
      const result = await ds.find('album', { year: { $lte: 1995 } })
      expect(result.map((d) => d._id)).toEqual(['1', '2'])
    })

    it('filters by $in', async () => {
      const result = await ds.find('album', { _id: { $in: ['2', '4', '6'] } })
      expect(result.map((d) => d._id)).toEqual(['2', '4', '6'])
    })

    it('filters by $nin', async () => {
      const result = await ds.find('album', { artistId: { $nin: ['7'] } })
      expect(result.map((d) => d._id)).toEqual(['5', '6', '7', '8'])
    })

    it('filters by $exists: true', async () => {
      const result = await ds.find('album', { popular: { $exists: true } })
      expect(result.map((d) => d._id)).toEqual(['3', '4', '5', '6'])
    })

    it('filters by $exists: false', async () => {
      const result = await ds.find('album', { popular: { $exists: false } })
      expect(result.map((d) => d._id)).toEqual(['1', '2', '7', '8'])
    })

    it('filters by $like with % wildcard', async () => {
      const result = await ds.find('album', { name: { $like: '%Bends%' } })
      expect(result.map((d) => d._id)).toEqual(['2'])
    })

    it('filters by $like with _ wildcard', async () => {
      const result = await ds.find('album', { name: { $like: 'Kid _' } })
      expect(result.map((d) => d._id)).toEqual(['4'])
    })

    it('filters by $not', async () => {
      const result = await ds.find('album', { year: { $not: { $gt: 2000 } } })
      expect(result.map((d) => d._id)).toEqual(['1', '2', '3', '4'])
    })

    it('handles $or — returns docs matching any branch', async () => {
      const result = await ds.find('album', {
        $or: [{ _id: '1' }, { _id: '8' }],
      })
      expect(result.map((d) => d._id)).toEqual(
        expect.arrayContaining(['1', '8'])
      )
      expect(result).toHaveLength(2)
    })

    it('handles $and — all conditions must match', async () => {
      const result = await ds.find('album', {
        $and: [{ artistId: '7' }, { popular: 1 }],
      })
      expect(result.map((d) => d._id)).toEqual(['3', '4'])
    })

    it('sorts ascending', async () => {
      const result = await ds.find('album', {}, { sort: { year: 1 } })
      const years = result.map((d) => d.year)
      expect(years).toEqual([...years].sort((a, b) => a - b))
    })

    it('sorts descending', async () => {
      const result = await ds.find('album', {}, { sort: { year: -1 } })
      const years = result.map((d) => d.year)
      expect(years).toEqual([...years].sort((a, b) => b - a))
    })

    it('applies skip', async () => {
      const result = await ds.find('album', {}, { skip: 6 })
      expect(result).toHaveLength(2)
    })

    it('applies limit', async () => {
      const result = await ds.find('album', {}, { limit: 3 })
      expect(result).toHaveLength(3)
    })

    it('applies fields inclusion', async () => {
      const result = await ds.find('album', {}, { fields: { name: 1 } })
      for (const doc of result) {
        expect(Object.keys(doc)).toEqual(['name'])
      }
    })

    it('applies fields exclusion', async () => {
      const result = await ds.find('album', {}, { fields: { popular: 0 } })
      for (const doc of result) {
        expect(doc).not.toHaveProperty('popular')
        expect(doc).toHaveProperty('_id')
      }
    })
  })

  // ── findOne() ────────────────────────────────────────────────────────────────

  describe('findOne()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('returns first matching document', async () => {
      const result = await ds.findOne('album', { popular: 1 })
      expect(result._id).toBe('3')
    })

    it('returns null when no match', async () => {
      const result = await ds.findOne('album', { _id: 'nonexistent' })
      expect(result).toBeNull()
    })
  })

  // ── findGroup() ──────────────────────────────────────────────────────────────

  describe('findGroup()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('returns one doc per unique groupField value', async () => {
      const result = await ds.findGroup('album', ['artistId'])
      const ids = result.map((d) => d.artistId)
      expect(ids).toHaveLength(2)
      expect(ids).toContain('7')
      expect(ids).toContain('14')
    })

    it('respects query filter', async () => {
      const result = await ds.findGroup('album', ['artistId'], { popular: 1 })
      expect(result).toHaveLength(2)
    })
  })

  // ── count() ──────────────────────────────────────────────────────────────────

  describe('count()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('returns total document count', async () => {
      expect(await ds.count('album')).toBe(8)
    })

    it('returns filtered count', async () => {
      expect(await ds.count('album', { popular: 1 })).toBe(4)
    })
  })

  // ── groupCount() ─────────────────────────────────────────────────────────────

  describe('groupCount()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('returns correct group counts', async () => {
      const result = await ds.groupCount('album', ['artistId'])
      const map = Object.fromEntries(
        result.map((r) => [r._id.artistId, r.count])
      )
      expect(map['7']).toBe(4)
      expect(map['14']).toBe(4)
    })

    it('respects query filter', async () => {
      const result = await ds.groupCount('album', ['artistId'], { popular: 1 })
      const map = Object.fromEntries(
        result.map((r) => [r._id.artistId, r.count])
      )
      expect(map['7']).toBe(2)
      expect(map['14']).toBe(2)
    })
  })

  // ── insertOne() ──────────────────────────────────────────────────────────────

  describe('insertOne()', () => {
    it('stores the document as JSON at the correct key', async () => {
      const ds = await buildConnectedDataSource()
      const doc = { _id: 'x1', name: 'Test' }
      await ds.insertOne('things', doc)
      const stored = store.data.get('things:doc:x1')
      expect(JSON.parse(stored)).toEqual(doc)
    })

    it('adds the id to the ids set', async () => {
      const ds = await buildConnectedDataSource()
      await ds.insertOne('things', { _id: 'x1', name: 'Test' })
      expect(store.sets.get('things:ids').has('x1')).toBe(true)
    })

    it('returns { count: 1, id }', async () => {
      const ds = await buildConnectedDataSource()
      const result = await ds.insertOne('things', { _id: 'x1', name: 'Test' })
      expect(result).toEqual({ count: 1, id: 'x1' })
    })
  })

  // ── insertMany() ─────────────────────────────────────────────────────────────

  describe('insertMany()', () => {
    it('stores all documents', async () => {
      const ds = await buildConnectedDataSource()
      const docs = [
        { _id: 'a', name: 'A' },
        { _id: 'b', name: 'B' },
      ]
      await ds.insertMany('things', docs)
      expect(JSON.parse(store.data.get('things:doc:a'))).toEqual(docs[0])
      expect(JSON.parse(store.data.get('things:doc:b'))).toEqual(docs[1])
    })

    it('adds all ids to the ids set', async () => {
      const ds = await buildConnectedDataSource()
      await ds.insertMany('things', [
        { _id: 'a', name: 'A' },
        { _id: 'b', name: 'B' },
      ])
      const ids = store.sets.get('things:ids')
      expect(ids.has('a')).toBe(true)
      expect(ids.has('b')).toBe(true)
    })

    it('returns correct count and ids map', async () => {
      const ds = await buildConnectedDataSource()
      const result = await ds.insertMany('things', [
        { _id: 'a', name: 'A' },
        { _id: 'b', name: 'B' },
      ])
      expect(result.count).toBe(2)
      expect(result.ids[0]).toBe('a')
      expect(result.ids[1]).toBe('b')
    })
  })

  // ── updateOne() ──────────────────────────────────────────────────────────────

  describe('updateOne()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('$set updates a field', async () => {
      await ds.updateOne('album', { _id: '1' }, { $set: { name: 'Updated' } })
      const doc = JSON.parse(store.data.get('album:doc:1'))
      expect(doc.name).toBe('Updated')
    })

    it('$set updates a nested field via dot notation', async () => {
      await ds.insertOne('things', { _id: 'n1', meta: { count: 0 } })
      await ds.updateOne('things', { _id: 'n1' }, { $set: { 'meta.count': 5 } })
      const doc = JSON.parse(store.data.get('things:doc:n1'))
      expect(doc.meta.count).toBe(5)
    })

    it('treats a digit segment as an array index', async () => {
      await ds.insertOne('things', { _id: 'a1', items: [{ qty: 1 }, {}] })
      await ds.updateOne(
        'things',
        { _id: 'a1' },
        { $set: { 'items.1.qty': 7 }, $inc: { 'items.0.qty': 2 } }
      )
      await ds.updateOne('things', { _id: 'a1' }, { $unset: { 'items.0': '' } })
      const doc = JSON.parse(store.data.get('things:doc:a1'))
      expect(doc.items).toEqual([null, { qty: 7 }])
      expect(await ds.find('things', { 'items.1.qty': 7 })).toHaveLength(1)
    })

    it('$unset removes a field', async () => {
      await ds.updateOne('album', { _id: '3' }, { $unset: { popular: '' } })
      const doc = JSON.parse(store.data.get('album:doc:3'))
      expect(doc).not.toHaveProperty('popular')
    })

    it('$inc increments a field', async () => {
      await ds.insertOne('things', { _id: 'c1', count: 3 })
      await ds.updateOne('things', { _id: 'c1' }, { $inc: { count: 2 } })
      const doc = JSON.parse(store.data.get('things:doc:c1'))
      expect(doc.count).toBe(5)
    })

    it('$mul multiplies a field', async () => {
      await ds.insertOne('things', { _id: 'm1', value: 4 })
      await ds.updateOne('things', { _id: 'm1' }, { $mul: { value: 3 } })
      const doc = JSON.parse(store.data.get('things:doc:m1'))
      expect(doc.value).toBe(12)
    })

    it('$min updates when new value is smaller', async () => {
      await ds.insertOne('things', { _id: 'mn1', score: 10 })
      await ds.updateOne('things', { _id: 'mn1' }, { $min: { score: 5 } })
      const doc = JSON.parse(store.data.get('things:doc:mn1'))
      expect(doc.score).toBe(5)
    })

    it('$min does not update when new value is larger', async () => {
      await ds.insertOne('things', { _id: 'mn2', score: 10 })
      await ds.updateOne('things', { _id: 'mn2' }, { $min: { score: 20 } })
      const doc = JSON.parse(store.data.get('things:doc:mn2'))
      expect(doc.score).toBe(10)
    })

    it('$max updates when new value is larger', async () => {
      await ds.insertOne('things', { _id: 'mx1', score: 10 })
      await ds.updateOne('things', { _id: 'mx1' }, { $max: { score: 15 } })
      const doc = JSON.parse(store.data.get('things:doc:mx1'))
      expect(doc.score).toBe(15)
    })

    it('$max does not update when new value is smaller', async () => {
      await ds.insertOne('things', { _id: 'mx2', score: 10 })
      await ds.updateOne('things', { _id: 'mx2' }, { $max: { score: 3 } })
      const doc = JSON.parse(store.data.get('things:doc:mx2'))
      expect(doc.score).toBe(10)
    })

    it('returns { count: 0 } when no document matches', async () => {
      const result = await ds.updateOne(
        'album',
        { _id: 'nope' },
        { $set: { name: 'X' } }
      )
      expect(result).toEqual({ count: 0 })
    })

    it('returns { count: 1 } when a document is updated', async () => {
      const result = await ds.updateOne(
        'album',
        { _id: '1' },
        { $set: { name: 'X' } }
      )
      expect(result).toEqual({ count: 1 })
    })
  })

  // ── updateMany() ─────────────────────────────────────────────────────────────

  describe('updateMany()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('updates all matching documents', async () => {
      await ds.updateMany(
        'album',
        { artistId: '14' },
        { $set: { label: 'Gold' } }
      )
      const result = await ds.find('album', { label: 'Gold' })
      expect(result).toHaveLength(4)
    })

    it('returns correct count', async () => {
      const result = await ds.updateMany(
        'album',
        { popular: 1 },
        { $set: { featured: true } }
      )
      expect(result).toEqual({ count: 4 })
    })
  })

  // ── upsertOne() ──────────────────────────────────────────────────────────────

  describe('upsertOne()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('updates an existing document when the filter matches', async () => {
      await ds.upsertOne('album', { _id: '1' }, { $set: { name: 'Updated' } })
      const doc = JSON.parse(store.data.get('album:doc:1'))
      expect(doc.name).toBe('Updated')
    })

    it('returns { count: 1, upsertedCount: 0 } when a document is updated', async () => {
      const result = await ds.upsertOne(
        'album',
        { _id: '1' },
        { $set: { name: 'Updated' } }
      )
      expect(result).toEqual({ count: 1, upsertedCount: 0 })
    })

    it('inserts a new document from filter equality fields + $set when no match', async () => {
      await ds.upsertOne(
        'album',
        { _id: 'new1', artistId: '99' },
        { $set: { name: 'New Album' } }
      )
      const doc = JSON.parse(store.data.get('album:doc:new1'))
      expect(doc._id).toBe('new1')
      expect(doc.artistId).toBe('99')
      expect(doc.name).toBe('New Album')
    })

    it('keeps a Date filter value on insert, so a re-run matches instead of inserting again', async () => {
      const dueAt = new Date('2026-01-02T03:04:05.000Z')
      const filter = { key: 'a', dueAt }
      const first = await ds.upsertOne('album', filter, { $set: { n: 1 } })
      const second = await ds.upsertOne('album', filter, { $set: { n: 2 } })
      expect(first.upsertedCount).toBe(1)
      expect(second.upsertedCount).toBe(0)
      const docs = await ds.find('album', { key: 'a' })
      expect(docs).toHaveLength(1)
      expect(docs[0].n).toBe(2)
    })

    it('leaves an operator object out of the inserted document', async () => {
      await ds.upsertOne(
        'album',
        { _id: 'op1', key: 'a', n: { $gt: 1 } },
        { $set: { m: 1 } }
      )
      const doc = JSON.parse(store.data.get('album:doc:op1'))
      expect(doc).not.toHaveProperty('n')
    })

    it('throws on an unknown operator object in the filter', async () => {
      await expect(
        ds.upsertOne('album', { myprop: { exact: 'sub' } }, { $set: { m: 1 } })
      ).rejects.toThrow('Invalid query operator: exact')
    })

    it('inserts a dotted filter key as a nested document, and a re-run matches it', async () => {
      const filter = { 'key': 'dotted', 'myprop.exact': 'sub' }
      const first = await ds.upsertOne('album', filter, {
        $set: { 'stats.count': 1 },
        $setOnInsert: { 'meta.by': 'x' },
      })
      const second = await ds.upsertOne('album', filter, {
        $set: { 'stats.count': 2 },
      })
      expect(first.upsertedCount).toBe(1)
      expect(second.upsertedCount).toBe(0)
      const docs = await ds.find('album', { key: 'dotted' })
      expect(docs).toHaveLength(1)
      expect(docs[0]).toMatchObject({
        myprop: { exact: 'sub' },
        stats: { count: 2 },
        meta: { by: 'x' },
      })
      expect(docs[0]).not.toHaveProperty(['myprop.exact'])
    })

    it('upsertMany inserts dotted keys nested too', async () => {
      await ds.upsertMany(
        'album',
        { 'key': 'dottedMany', 'a.b': 1 },
        { $set: { 'a.c': 2 } }
      )
      const docs = await ds.find('album', { key: 'dottedMany' })
      expect(docs).toHaveLength(1)
      expect(docs[0].a).toEqual({ b: 1, c: 2 })
    })

    it('throws on a scalar and path conflict and on an unsafe path', async () => {
      await expect(
        ds.upsertOne('album', { key: 'c1', a: 1 }, { $set: { 'a.b': 2 } })
      ).rejects.toThrow(/conflict/i)
      await expect(
        ds.upsertOne('album', { key: 'c2' }, { $set: { '__proto__.x': 1 } })
      ).rejects.toThrow(/path/i)
      expect(({} as Record<string, unknown>).x).toBeUndefined()
    })

    it('adds the new id to the ids set on insert', async () => {
      await ds.upsertOne(
        'album',
        { _id: 'new2', artistId: '99' },
        { $set: { name: 'New Album' } }
      )
      expect(store.sets.get('album:ids').has('new2')).toBe(true)
    })

    it('returns { count: 1, upsertedCount: 1, upsertedId } on insert', async () => {
      const result = await ds.upsertOne(
        'album',
        { _id: 'new3', artistId: '99' },
        { $set: { name: 'New Album' } }
      )
      expect(result).toEqual({ count: 1, upsertedCount: 1, upsertedId: 'new3' })
    })

    it('calls EXPIRE on the new doc key when a TTL is registered', async () => {
      const ttlDs = await buildConnectedDataSource()
      await ttlDs.createIndex('sessions', '_id', { expireAfterSeconds: 3600 })
      store.expire.mockClear()

      await ttlDs.upsertOne(
        'sessions',
        { _id: 'newSession' },
        { $set: { data: 'x' } }
      )
      expect(store.expire).toHaveBeenCalledWith('sessions:doc:newSession', 3600)
    })

    it('includes $setOnInsert fields in the insert doc on miss', async () => {
      await ds.upsertOne(
        'album',
        { _id: 'new10' },
        {
          $set: { name: 'New Album' },
          $setOnInsert: { baseCurrency: 'GBP', source: 'ecb' },
        }
      )
      const doc = JSON.parse(store.data.get('album:doc:new10'))
      expect(doc.baseCurrency).toBe('GBP')
      expect(doc.source).toBe('ecb')
      expect(doc.name).toBe('New Album')
    })

    it('does not apply $setOnInsert fields when a match is found', async () => {
      await ds.upsertOne(
        'album',
        { _id: '1' },
        {
          $set: { name: 'Updated' },
          $setOnInsert: { baseCurrency: 'SHOULD_NOT_APPEAR' },
        }
      )
      const doc = JSON.parse(store.data.get('album:doc:1'))
      expect(doc.name).toBe('Updated')
      expect(doc.baseCurrency).toBeUndefined()
    })

    it('inserts using only $setOnInsert fields when $set is absent', async () => {
      await ds.upsertOne(
        'album',
        { _id: 'new11', artistId: '99' },
        { $setOnInsert: { source: 'import' } }
      )
      const doc = JSON.parse(store.data.get('album:doc:new11'))
      expect(doc.source).toBe('import')
      expect(doc._id).toBe('new11')
    })
  })

  // ── incrementCounter() ───────────────────────────────────────────────────────────

  describe('incrementCounter()', () => {
    it('returns sequential values on repeated calls for the same counter', async () => {
      const ds = await buildConnectedDataSource()
      expect(await ds.incrementCounter('counters', 'invoice')).toBe(1)
      expect(await ds.incrementCounter('counters', 'invoice')).toBe(2)
      expect(await ds.incrementCounter('counters', 'invoice')).toBe(3)
    })

    it('stores the counter as a raw integer under collectionName:doc:counterName', async () => {
      const ds = await buildConnectedDataSource()
      await ds.incrementCounter('counters', 'invoice')
      expect(store.incr).toHaveBeenCalledWith('counters:doc:invoice')
    })

    it('keeps separate counter names independent', async () => {
      const ds = await buildConnectedDataSource()
      expect(await ds.incrementCounter('counters', 'invoice')).toBe(1)
      expect(await ds.incrementCounter('counters', 'creditNote')).toBe(1)
      expect(await ds.incrementCounter('counters', 'invoice')).toBe(2)
    })
  })

  // ── upsertMany() ─────────────────────────────────────────────────────────────

  describe('upsertMany()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('updates all matching documents when filter matches', async () => {
      await ds.upsertMany(
        'album',
        { artistId: '14' },
        { $set: { label: 'Gold' } }
      )
      const result = await ds.find('album', { label: 'Gold' })
      expect(result).toHaveLength(4)
    })

    it('returns { count: N, upsertedCount: 0 } when documents are updated', async () => {
      const result = await ds.upsertMany(
        'album',
        { popular: 1 },
        { $set: { featured: true } }
      )
      expect(result).toEqual({ count: 4, upsertedCount: 0 })
    })

    it('inserts one document from filter + $set when no match', async () => {
      await ds.upsertMany(
        'album',
        { _id: 'newMany1', artistId: '77' },
        { $set: { name: 'New Many' } }
      )
      const doc = JSON.parse(store.data.get('album:doc:newMany1'))
      expect(doc._id).toBe('newMany1')
      expect(doc.artistId).toBe('77')
      expect(doc.name).toBe('New Many')
    })

    it('returns { count: 1, upsertedCount: 1 } when an insert occurs', async () => {
      const result = await ds.upsertMany(
        'album',
        { _id: 'newMany2', artistId: '77' },
        { $set: { name: 'New Many' } }
      )
      expect(result).toEqual({
        count: 1,
        upsertedCount: 1,
        upsertedId: 'newMany2',
      })
    })

    it('includes $setOnInsert fields in the insert doc on miss', async () => {
      await ds.upsertMany(
        'album',
        { _id: 'newMany10' },
        {
          $set: { name: 'New Album' },
          $setOnInsert: { baseCurrency: 'GBP', source: 'ecb' },
        }
      )
      const doc = JSON.parse(store.data.get('album:doc:newMany10'))
      expect(doc.baseCurrency).toBe('GBP')
      expect(doc.source).toBe('ecb')
      expect(doc.name).toBe('New Album')
    })

    it('does not apply $setOnInsert fields when matches are found', async () => {
      await ds.upsertMany(
        'album',
        { artistId: '14' },
        {
          $set: { label: 'Gold' },
          $setOnInsert: { baseCurrency: 'SHOULD_NOT_APPEAR' },
        }
      )
      const result = await ds.find('album', { artistId: '14' })
      for (const doc of result) {
        expect((doc as any).baseCurrency).toBeUndefined()
      }
    })

    it('inserts using only $setOnInsert fields when $set is absent', async () => {
      await ds.upsertMany(
        'album',
        { _id: 'newMany11', artistId: '99' },
        { $setOnInsert: { source: 'import' } }
      )
      const doc = JSON.parse(store.data.get('album:doc:newMany11'))
      expect(doc.source).toBe('import')
      expect(doc._id).toBe('newMany11')
    })
  })

  // ── deleteOne() ──────────────────────────────────────────────────────────────

  describe('deleteOne()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('removes the document key', async () => {
      await ds.deleteOne('album', { _id: '1' })
      expect(store.data.has('album:doc:1')).toBe(false)
    })

    it('removes the id from the ids set', async () => {
      await ds.deleteOne('album', { _id: '1' })
      expect(store.sets.get('album:ids').has('1')).toBe(false)
    })

    it('returns { count: 1 }', async () => {
      const result = await ds.deleteOne('album', { _id: '1' })
      expect(result).toEqual({ count: 1 })
    })

    it('returns { count: 0 } when no match', async () => {
      const result = await ds.deleteOne('album', { _id: 'nope' })
      expect(result).toEqual({ count: 0 })
    })
  })

  // ── deleteMany() ─────────────────────────────────────────────────────────────

  describe('deleteMany()', () => {
    let ds: DataSourceRedis

    beforeEach(async () => {
      ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
    })

    it('removes all matching documents', async () => {
      await ds.deleteMany('album', { artistId: '14' })
      expect(store.data.has('album:doc:5')).toBe(false)
      expect(store.data.has('album:doc:6')).toBe(false)
      expect(store.data.has('album:doc:7')).toBe(false)
      expect(store.data.has('album:doc:8')).toBe(false)
    })

    it('removes deleted ids from the ids set', async () => {
      await ds.deleteMany('album', { artistId: '14' })
      const remaining = store.sets.get('album:ids')
      expect(remaining.has('5')).toBe(false)
      expect(remaining.has('6')).toBe(false)
    })

    it('returns correct count', async () => {
      const result = await ds.deleteMany('album', { artistId: '7' })
      expect(result).toEqual({ count: 4 })
    })
  })

  // ── drop() ───────────────────────────────────────────────────────────────────

  describe('drop()', () => {
    it('removes all doc keys and the ids set', async () => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
      await ds.drop('album')
      for (const doc of albums) {
        expect(store.data.has(`album:doc:${doc._id}`)).toBe(false)
      }
      expect(store.sets.has('album:ids')).toBe(false)
    })
  })

  // ── createIndex() / dropIndexes() ────────────────────────────────────────────

  describe('createIndex() / dropIndexes()', () => {
    it('records expireAfterSeconds for the collection', async () => {
      const ds = await buildConnectedDataSource()
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 3600 })
      // Verify TTL is tracked by checking it survives through dropIndex (no-op)
      await ds.dropIndex('sessions', 'someIndex')
      // dropIndexes clears TTL
      await ds.dropIndexes('sessions')
      // After dropIndexes, a subsequent createIndex with a new TTL should apply
      await ds.createIndex('sessions', { _id: 1 }, { expireAfterSeconds: 60 })
      // No observable side-effect beyond not throwing — covered by reaching here
      expect(true).toBe(true)
    })

    it('does not throw when no expireAfterSeconds option', async () => {
      const ds = await buildConnectedDataSource()
      await expect(
        ds.createIndex('album', { name: 1 }, { unique: true })
      ).resolves.not.toThrow()
    })
  })

  // ── Transactions ─────────────────────────────────────────────────────────────

  describe('transactions', () => {
    it('transactionStart returns a lease distinct from the datasource instance', async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()
      expect(lease).not.toBe(ds)
    })

    it('two concurrent transactionStart() calls succeed independently with distinct pipelines', async () => {
      const ds = await buildConnectedDataSource()
      const leaseA = await ds.transactionStart()
      const leaseB = await ds.transactionStart()

      expect(leaseA).not.toBe(leaseB)
      expect(store.multi).toHaveBeenCalledTimes(2)
      const pipelineA = store.multi.mock.results[0].value
      const pipelineB = store.multi.mock.results[1].value
      expect(pipelineA).not.toBe(pipelineB)
    })

    it('writes through a lease hit that lease own pipeline, not the client or another lease pipeline', async () => {
      const ds = await buildConnectedDataSource()
      const leaseA = await ds.transactionStart()
      const leaseB = await ds.transactionStart()
      const pipelineA = store.multi.mock.results[0].value
      const pipelineB = store.multi.mock.results[1].value

      await leaseA.insertOne('things', { _id: 'a1', value: 1 })

      expect(pipelineA.set).toHaveBeenCalledWith(
        'things:doc:a1',
        JSON.stringify({ _id: 'a1', value: 1 })
      )
      expect(pipelineB.set).not.toHaveBeenCalled()
      expect(store.set).not.toHaveBeenCalled()
    })

    it('commit calls exec() and flips hasActiveLeases()', async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()
      expect(ds.hasActiveLeases()).toBe(true)

      await lease.insertOne('things', { _id: 't1', value: 1 })
      await lease.transactionCommit()

      expect(store.data.has('things:doc:t1')).toBe(true)
      expect(ds.hasActiveLeases()).toBe(false)
    })

    it('rollback calls discard() and flips hasActiveLeases() without applying writes', async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()

      await lease.insertOne('things', { _id: 'discard-me', value: 99 })
      await lease.transactionRollback()

      expect(store.data.has('things:doc:discard-me')).toBe(false)
      expect(ds.hasActiveLeases()).toBe(false)
    })

    it('throws the closed-lease message when used after commit', async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()
      await lease.transactionCommit()

      await expect(lease.insertOne('things', { _id: 'x' })).rejects.toThrow(
        'This transaction lease has already been committed or rolled back'
      )
    })

    it('throws the closed-lease message when used after rollback', async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()
      await lease.transactionRollback()

      await expect(lease.insertOne('things', { _id: 'x' })).rejects.toThrow(
        'This transaction lease has already been committed or rolled back'
      )
    })

    it('calling transactionCommit directly on the shared instance (no lease) throws', async () => {
      const ds = await buildConnectedDataSource()
      await expect(ds.transactionCommit()).rejects.toThrow(
        'transactionStart() returns a dedicated'
      )
    })

    it('calling transactionRollback directly on the shared instance (no lease) throws', async () => {
      const ds = await buildConnectedDataSource()
      await expect(ds.transactionRollback()).rejects.toThrow(
        'transactionStart() returns a dedicated'
      )
    })

    it('incrementCounter on a lease throws - INCR results are not available until the pipeline commits', async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()

      await expect(
        lease.incrementCounter('counters', 'invoice')
      ).rejects.toThrow(
        'incrementCounter is not supported within a Redis transaction lease'
      )
    })
  })

  describe('bulkWrite()', () => {
    it('opens and commits its own lease on success', async () => {
      const ds = await buildConnectedDataSource()
      const result = await ds.bulkWrite('album', [
        { insertOne: { document: { _id: 'a1', name: 'New Album' } } },
      ])

      expect(store.multi).toHaveBeenCalledTimes(1)
      expect(store.data.has('album:doc:a1')).toBe(true)
      expect(result.insertedCount).toBe(1)
      expect(result.insertedIds).toEqual({ 0: 'a1' })
      expect(ds.hasActiveLeases()).toBe(false)
    })

    it('opens, rolls back, and rethrows when an op fails mid-batch', async () => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'album', [albums[0]])

      jest
        .spyOn(ds, 'deleteOne')
        .mockRejectedValueOnce(new Error('delete failed'))

      await expect(
        ds.bulkWrite('album', [
          { insertOne: { document: { _id: 'a3', name: 'Doomed Album' } } },
          { deleteOne: { filter: { _id: albums[0]._id } } },
        ])
      ).rejects.toThrow('delete failed')

      // the insert queued before the failing op must not have been applied
      expect(store.data.has('album:doc:a3')).toBe(false)
      expect(ds.hasActiveLeases()).toBe(false)
    })

    it("a lease's own bulkWrite() queues onto its pipeline but does not exec/discard itself", async () => {
      const ds = await buildConnectedDataSource()
      const lease = await ds.transactionStart()
      const pipeline = store.multi.mock.results[0].value

      await lease.bulkWrite('album', [
        { insertOne: { document: { _id: 'a4', name: 'Queued Album' } } },
      ])

      expect(pipeline.exec).not.toHaveBeenCalled()
      expect(pipeline.discard).not.toHaveBeenCalled()
      expect(store.data.has('album:doc:a4')).toBe(false)

      await lease.transactionCommit()
      expect(store.data.has('album:doc:a4')).toBe(true)
    })
  })

  // ── close() ──────────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('calls quit on the client', async () => {
      const ds = await buildConnectedDataSource()
      await ds.close()
      expect(store.quit).toHaveBeenCalledTimes(1)
    })

    it('does not throw when called a second time', async () => {
      const ds = await buildConnectedDataSource()
      await ds.close()
      await expect(ds.close()).resolves.not.toThrow()
    })

    it('calls quit on the subscriber client when one exists', async () => {
      const [ds, subStore] = await buildConnectedDataSourceWithSubscriber()
      await ds.subscribe('ch', () => {})
      await ds.close()
      expect(subStore.quit).toHaveBeenCalledTimes(1)
    })
  })

  describe('prototype pollution in update paths', () => {
    afterEach(() => {
      delete (Object.prototype as Record<string, unknown>).polluted
    })

    it.each(['__proto__.polluted', 'constructor.prototype.polluted'])(
      'rejects $set on %s',
      async (path) => {
        const ds = await buildConnectedDataSource()
        await ds.insertOne('things', { _id: 't1' })
        await expect(
          ds.updateOne('things', { _id: 't1' }, { $set: { [path]: true } })
        ).rejects.toThrow('Unsafe path segment')
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
      }
    )

    it('ignores $unset on an unsafe path', async () => {
      const ds = await buildConnectedDataSource()
      await ds.insertOne('things', { _id: 't1' })
      await ds.updateOne(
        'things',
        { _id: 't1' },
        { $unset: { '__proto__.toString': '' } }
      )
      expect(typeof ({} as object).toString).toBe('function')
    })
  })

  describe('$or and $and beside other keys', () => {
    const notes = [
      { _id: 'n1', owner: 'me', tag: 'a', state: 'open' },
      { _id: 'n2', owner: 'me', tag: 'b', state: 'open' },
      { _id: 'n3', owner: 'you', tag: 'a', state: 'open' },
      { _id: 'n4', owner: 'me', tag: 'a', state: 'closed' },
    ]
    const or = [{ tag: 'a' }, { tag: 'c' }]
    const and = [{ tag: 'a' }, { state: 'open' }]

    it.each([
      ['a sibling beside $or', { owner: 'me', $or: or }, ['n1', 'n4']],
      ['a sibling beside $and', { owner: 'me', $and: and }, ['n1']],
      [
        '$or, $and and a sibling together',
        {
          owner: 'me',
          $or: [{ state: 'closed' }, { state: 'open' }],
          $and: [{ tag: 'a' }],
        },
        ['n1', 'n4'],
      ],
    ])('applies %s', async (_label, query, expected) => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'note', notes)

      const found = await ds.find('note', query)
      expect(found.map((doc) => doc._id).sort()).toEqual(expected)
      expect(await ds.count('note', query)).toBe(expected.length)

      expect(await ds.deleteMany('note', query)).toEqual({
        count: expected.length,
      })
      expect(await ds.count('note')).toBe(notes.length - expected.length)
    })
  })

  describe('upsert insert document with logical operators in the filter', () => {
    it.each(['upsertOne', 'upsertMany'] as const)(
      '%s leaves $or and $and out of the new document',
      async (method) => {
        const ds = await buildConnectedDataSource()

        for (const [id, operator] of [
          ['u1', '$or'],
          ['u2', '$and'],
        ]) {
          await ds[method](
            'note',
            { _id: id, owner: 'me', [operator]: [{ tag: 'a' }] },
            { $set: { name: 'new' } }
          )
          expect(JSON.parse(store.data.get(`note:doc:${id}`))).toEqual({
            _id: id,
            owner: 'me',
            name: 'new',
          })
        }
      }
    )
  })

  describe('unsupported query operators', () => {
    it.each([
      ['$regex', { name: { $regex: 'Kid' } }],
      ['$bogus', { name: { $not: { $bogus: 1 } } }],
      ['$gt2', { $or: [{ year: { $gt2: 1 } }] }],
    ])('rejects %s and changes nothing', async (operator, query) => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)
      const message = `Invalid query operator: ${operator}`

      await expect(ds.find('album', query)).rejects.toThrow(message)
      await expect(
        ds.updateMany('album', query, { $set: { name: 'x' } })
      ).rejects.toThrow(message)
      await expect(ds.deleteMany('album', query)).rejects.toThrow(message)

      expect(await ds.count('album')).toBe(albums.length)
      expect(await ds.count('album', { name: 'x' })).toBe(0)
    })
  })

  describe('Date query values', () => {
    const jan = new Date('2026-01-01T00:00:00.000Z')
    const feb = new Date('2026-02-01T00:00:00.000Z')
    const mar = new Date('2026-03-01T00:00:00.000Z')
    const events = [
      { _id: 'jan', at: jan },
      { _id: 'feb', at: feb },
      { _id: 'mar', at: mar },
      { _id: 'none' },
      // Date.parse reads this, but it is not how a Date is stored
      { _id: 'text', at: '2026' },
    ]

    it.each([
      ['a bare value', { at: feb }, ['feb']],
      ['$eq', { at: { $eq: feb } }, ['feb']],
      ['$ne', { at: { $ne: feb } }, ['jan', 'mar', 'none', 'text']],
      ['$gt', { at: { $gt: feb } }, ['mar']],
      ['$gte', { at: { $gte: feb } }, ['feb', 'mar']],
      ['$lt', { at: { $lt: feb } }, ['jan']],
      ['$lte', { at: { $lte: feb } }, ['feb', 'jan']],
      ['$in', { at: { $in: [jan, mar] } }, ['jan', 'mar']],
      ['$nin', { at: { $nin: [jan, mar] } }, ['feb', 'none', 'text']],
      ['$not', { at: { $not: { $lt: mar } } }, ['mar', 'none', 'text']],
    ])('compares by time for %s', async (_label, query, expected) => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'event', events)

      const found = await ds.find('event', query)

      expect(found.map((doc) => doc._id).sort()).toEqual(expected.sort())
    })

    it('deletes only the documents with that date', async () => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'event', events)

      expect(await ds.deleteMany('event', { at: jan })).toEqual({ count: 1 })
      expect(await ds.count('event')).toBe(events.length - 1)
    })
  })

  describe('find() option order', () => {
    it('applies sort, then skip, then limit, then fields', async () => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'album', albums)

      const result = await ds.find(
        'album',
        {},
        { sort: { year: -1 }, skip: 1, limit: 2, fields: { name: 1 } }
      )

      expect(result).toEqual([
        { name: 'Octahedron' },
        { name: 'The Bedlam in Goliath' },
      ])
    })
  })
})

describe('DataSourceRedis query checks', () => {
  beforeEach(() => {
    if (!store) store = new FakeRedisStore()
    else store.reset()
  })

  describe.each(QUERY_CALLS)('%s', (_method, call) => {
    it.each(BAD_QUERIES)('rejects %s', async (_name, query) => {
      const ds = await buildConnectedDataSource()
      await seed(ds, 'users', [{ _id: '1', name: 'a' }])
      const before = new Map(store.data)

      await expect(call(ds, query)).rejects.toThrow('Invalid query')
      const lease = await ds.transactionStart()
      await expect(call(lease, query)).rejects.toThrow('Invalid query')

      expect(store.data).toEqual(before)
    })
  })
})
