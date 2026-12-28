// cspell:ignore elem
import { BAD_QUERIES, QUERY_CALLS } from '../test-utils/badQueries'
import DataSourceMemory from 'data-source/memory'

const data = {
  recordCompany: [
    { _id: '63', name: 'EMI' },
    { _id: '89', name: 'Warner Bros.' },
  ],
  artist: [
    { _id: '7', name: 'Radiohead', recordCompanyId: '63' },
    { _id: '14', name: 'The Mars Volta', recordCompanyId: '89' },
  ],
  album: [
    { _id: '1', name: 'Pablo Honey', artistId: '7' },
    { _id: '2', name: 'The Bends', artistId: '7' },
    { _id: '3', name: 'OK Computer', artistId: '7', popular: 1 },
    { _id: '4', name: 'Kid A', artistId: '7', popular: 1 },
    { _id: '5', name: 'Amputechture', artistId: '14', popular: 1 },
    { _id: '6', name: 'The Bedlam in Goliath', artistId: '14', popular: 1 },
    { _id: '7', name: 'Octahedron', artistId: '14' },
    { _id: '8', name: 'Noctourniquet', artistId: '14' },
  ],
}

describe('Data Source', () => {
  describe('Mock', () => {
    describe('find()', () => {
      it('should return collection data array', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.find('album')
        expect(result).toEqual(data.album)
      })

      it('should filter collection data', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.find('album', { popular: 1 })
        expect(result).toEqual([
          data.album[2],
          data.album[3],
          data.album[4],
          data.album[5],
        ])
      })

      it('should filter collection data using $in', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.find('album', {
          _id: { $in: ['2', '4', '6'] },
        })
        expect(result).toEqual([data.album[1], data.album[3], data.album[5]])
      })
    })

    describe('findOne()', () => {
      it('should return collection data', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.findOne('album')
        expect(result).toEqual(data.album[0])
      })

      it('should filter collection data', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.findOne('album', { popular: 1 })
        expect(result).toEqual(data.album[2])
      })
    })

    describe('count()', () => {
      it('should count collection data', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.count('album')
        expect(result).toBe(8)
      })

      it('should count filtered collection data', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.count('album', { popular: 1 })
        expect(result).toBe(4)
      })
    })

    describe('bulkWrite()', () => {
      it('should accumulate counters/ids across a mixed op array', async () => {
        const datasource = new DataSourceMemory(data)
        const result = await datasource.bulkWrite('album', [
          { insertOne: { document: { _id: '9', name: 'A Moon Shaped Pool' } } },
          {
            updateOne: {
              filter: { _id: '1' },
              update: { $set: { popular: 1 } },
            },
          },
          { deleteOne: { filter: { _id: '2' } } },
        ])

        expect(result).toEqual({
          insertedCount: 1,
          matchedCount: 1,
          modifiedCount: 1,
          deletedCount: 1,
          upsertedCount: 0,
          insertedIds: { 0: '9' },
          upsertedIds: {},
        })
        expect(datasource.dataInsert).toEqual([
          { _id: '9', name: 'A Moon Shaped Pool' },
        ])
      })

      it('should stop at the first op that throws', async () => {
        const datasource = new DataSourceMemory(data)
        jest
          .spyOn(datasource, 'updateOne')
          .mockRejectedValueOnce(new Error('update failed'))
        const deleteOneSpy = jest.spyOn(datasource, 'deleteOne')

        await expect(
          datasource.bulkWrite('album', [
            {
              updateOne: {
                filter: { _id: '1' },
                update: { $set: { popular: 1 } },
              },
            },
            { deleteOne: { filter: { _id: '2' } } },
          ])
        ).rejects.toThrow('update failed')

        expect(deleteOneSpy).not.toHaveBeenCalled()
      })
    })

    describe('incrementCounter()', () => {
      it('returns sequential values on repeated calls for the same counter', async () => {
        const datasource = new DataSourceMemory(data)
        expect(await datasource.incrementCounter('counters', 'invoice')).toBe(1)
        expect(await datasource.incrementCounter('counters', 'invoice')).toBe(2)
        expect(await datasource.incrementCounter('counters', 'invoice')).toBe(3)
      })

      it('keeps separate collectionName/counterName keys independent', async () => {
        const datasource = new DataSourceMemory(data)
        expect(await datasource.incrementCounter('counters', 'invoice')).toBe(1)
        expect(
          await datasource.incrementCounter('counters', 'creditNote')
        ).toBe(1)
        expect(
          await datasource.incrementCounter('otherCounters', 'invoice')
        ).toBe(1)
        expect(await datasource.incrementCounter('counters', 'invoice')).toBe(2)
      })
    })
  })
})

describe('DataSourceMemory query checks', () => {
  describe.each(QUERY_CALLS)('%s', (_method, call) => {
    it.each(BAD_QUERIES)('rejects %s', async (_name, query) => {
      const dataSource = new DataSourceMemory(data)
      await expect(call(dataSource, query)).rejects.toThrow('Invalid query')
      expect(dataSource.dataUpdate).toEqual([])
    })
  })
})

describe('DataSourceMemory behaviour', () => {
  const seed = () => ({
    things: [
      { _id: '1', name: 'Alpha', group: 'b', score: 2, tags: ['x', 'y'] },
      { _id: '2', name: 'Beta', group: 'a', score: 2, tags: ['y'] },
      { _id: '3', name: 'Gamma', group: 'a', score: 1, meta: { kind: 'k' } },
      {
        _id: '4',
        name: 'Delta',
        group: 'b',
        score: 3,
        items: [{ name: 'one', qty: 1 }],
        type: 's',
      },
    ],
  })

  describe('copies and identity', () => {
    it('does not alias seed data or returned rows', async () => {
      const source = seed()
      const dataSource = new DataSourceMemory(source)
      source.things[0].name = 'changed seed'
      expect((await dataSource.findOne('things', { _id: '1' }))?.name).toBe(
        'Alpha'
      )

      const row = await dataSource.findOne('things', { _id: '1' })
      row.name = 'changed read'
      row.tags.push('z')
      const again = await dataSource.findOne('things', { _id: '1' })
      expect(again).toEqual({
        _id: '1',
        name: 'Alpha',
        group: 'b',
        score: 2,
        tags: ['x', 'y'],
      })
    })

    it('assigns a missing _id without mutating the caller document', async () => {
      const dataSource = new DataSourceMemory({ things: [] })
      const doc: any = { name: 'New' }
      const result = await dataSource.insertOne('things', doc)
      expect(doc._id).toBeUndefined()
      expect(result.id).toMatch(/^[0-9A-Za-z]{15}$/)
      expect((await dataSource.findOne('things', { name: 'New' }))?._id).toBe(
        result.id
      )
    })

    it('does not alias inserted or updated values', async () => {
      const dataSource = new DataSourceMemory({ things: [] })
      const nested = { a: 1 }
      await dataSource.insertOne('things', { _id: '1', nested })
      nested.a = 2
      expect(
        (await dataSource.findOne('things', { _id: '1' }))?.nested
      ).toEqual({ a: 1 })

      const updateValue = { b: 1 }
      await dataSource.updateOne(
        'things',
        { _id: '1' },
        { $set: { nested: updateValue } }
      )
      updateValue.b = 2
      expect(
        (await dataSource.findOne('things', { _id: '1' }))?.nested
      ).toEqual({ b: 1 })
    })
  })

  describe('reads and options', () => {
    it('sorts by multiple fields, stable on ties', async () => {
      const dataSource = new DataSourceMemory(seed())
      const result = await dataSource.find(
        'things',
        {},
        { sort: { group: 1, score: -1 } }
      )
      expect(result.map((doc) => doc._id)).toEqual(['2', '3', '4', '1'])

      const tied = await dataSource.find('things', {}, { sort: { score: 1 } })
      expect(tied.map((doc) => doc._id)).toEqual(['3', '1', '2', '4'])
    })

    it('applies skip before limit and projects dot paths', async () => {
      const dataSource = new DataSourceMemory(seed())
      const result = await dataSource.find(
        'things',
        {},
        {
          sort: { _id: 1 },
          skip: 1,
          limit: 2,
          fields: { 'name': 1, 'meta.kind': 1 },
        }
      )
      expect(result).toEqual([
        { name: 'Beta' },
        { name: 'Gamma', meta: { kind: 'k' } },
      ])

      const excluded = await dataSource.find(
        'things',
        { _id: '1' },
        { fields: { 'tags': 0, 'meta.kind': 0 } }
      )
      expect(excluded[0]).toEqual({
        _id: '1',
        name: 'Alpha',
        group: 'b',
        score: 2,
      })
    })

    it('rejects mixed or invalid fields and invalid sort directions', async () => {
      const dataSource = new DataSourceMemory(seed())
      await expect(
        dataSource.find('things', {}, { fields: { name: 1, score: 0 } })
      ).rejects.toThrow('Cannot mix')
      await expect(
        dataSource.find('things', {}, { sort: { name: 2 as any } })
      ).rejects.toThrow('Invalid sort direction')
      await expect(dataSource.find('things', {}, { skip: -1 })).rejects.toThrow(
        'Invalid find option'
      )
    })

    it('supports the extended read operators', async () => {
      const dataSource = new DataSourceMemory(seed())
      expect(
        (
          await dataSource.find('things', {
            tags: { $elemMatch: { $eq: 'x' } },
          })
        ).map((doc) => doc._id)
      ).toEqual(['1'])
      expect(
        (await dataSource.find('things', { name: { $type: 'string' } })).length
      ).toBe(4)
      expect(
        (await dataSource.find('things', { meta: { $exists: true } })).map(
          (doc) => doc._id
        )
      ).toEqual(['3'])
      expect(
        (await dataSource.find('things', { name: { $like: '%ta' } })).map(
          (doc) => doc._id
        )
      ).toEqual(['2', '4'])
      expect(
        (
          await dataSource.find('things', {
            $nor: [{ group: 'a' }, { score: 3 }],
          })
        ).map((doc) => doc._id)
      ).toEqual(['1'])
      expect(
        (await dataSource.find('things', { score: { $not: { $gt: 2 } } })).map(
          (doc) => doc._id
        )
      ).toEqual(['1', '2', '3'])
      expect(
        (await dataSource.find('things', { 'items.name': 'one' })).length
      ).toBe(0)
      expect(
        (await dataSource.find('things', { 'items.0.name': 'one' })).length
      ).toBe(1)
    })

    it('treats undefined and missing fields as absent', async () => {
      const dataSource = new DataSourceMemory({
        things: [
          { _id: '1', a: undefined },
          { _id: '2', a: null },
        ],
      })
      expect(
        (await dataSource.find('things', { a: { $exists: false } })).map(
          (doc) => doc._id
        )
      ).toEqual(['1'])
      expect(
        (await dataSource.find('things', { a: { $exists: true } })).map(
          (doc) => doc._id
        )
      ).toEqual(['2'])
    })

    it('returns null from findOne and [] from find for a missing collection', async () => {
      const dataSource = new DataSourceMemory({})
      expect(await dataSource.findOne('nope', {})).toBeNull()
      expect(await dataSource.find('nope', {})).toEqual([])
    })

    it('groups missing and nested fields consistently', async () => {
      const dataSource = new DataSourceMemory(seed())
      const groups = await dataSource.findGroup('things', ['group'])
      expect(groups.map((doc) => doc._id)).toEqual(['1', '2'])
      expect(await dataSource.groupCount('things', ['group'])).toEqual([
        { _id: { group: 'b' }, count: 2 },
        { _id: { group: 'a' }, count: 2 },
      ])
      expect(await dataSource.groupCount('things', ['meta.kind'])).toEqual([
        { _id: { 'meta.kind': null }, count: 3 },
        { _id: { 'meta.kind': 'k' }, count: 1 },
      ])
    })
  })

  describe('unsupported operators', () => {
    it('rejects unknown query operators with operator and path', async () => {
      const dataSource = new DataSourceMemory(seed())
      await expect(
        dataSource.find('things', { name: { $bogus: 1 } })
      ).rejects.toThrow(/\$bogus.*name|name.*\$bogus/)
      await expect(dataSource.find('things', { $bogus: [] })).rejects.toThrow(
        /\$bogus/
      )
    })

    it('rejects unknown update operators and modifiers', async () => {
      const dataSource = new DataSourceMemory(seed())
      await expect(
        dataSource.updateOne('things', { _id: '1' }, {
          $bogus: { a: 1 },
        } as any)
      ).rejects.toThrow(/\$bogus/)
      await expect(
        dataSource.updateOne('things', { _id: '1' }, {
          $push: { tags: { $each: ['z'], $position: 0 } },
        } as any)
      ).rejects.toThrow(/\$position/)
      await expect(
        dataSource.updateOne(
          'things',
          { _id: '1' },
          { $set: { name: 'New' }, $inc: { score: '1' as any } }
        )
      ).rejects.toThrow(/score/)
      expect((await dataSource.findOne('things', { _id: '1' }))?.name).toBe(
        'Alpha'
      )
    })
  })

  describe('writes', () => {
    it('applies every update operator', async () => {
      const dataSource = new DataSourceMemory({
        things: [
          {
            _id: '1',
            n: 5,
            tags: ['a', 'b'],
            text: 'old',
            score: 10,
          },
        ],
      })
      await dataSource.updateOne(
        'things',
        { _id: '1' },
        {
          $inc: { n: 2 },
          $mul: { score: 2 },
          $min: { minField: 5 },
          $max: { maxField: 1 },
          $push: { tags: { $each: ['c', 'd'] } },
          $addToSet: { tags: 'a' },
          $rename: { text: 'renamed' },
          $set: { added: true },
          $unset: { missing: '' },
        }
      )
      expect(await dataSource.findOne('things', { _id: '1' })).toEqual({
        _id: '1',
        n: 7,
        tags: ['a', 'b', 'c', 'd'],
        renamed: 'old',
        score: 20,
        minField: 5,
        maxField: 1,
        added: true,
      })

      await dataSource.updateOne('things', { _id: '1' }, { $pop: { tags: -1 } })
      await dataSource.updateOne(
        'things',
        { _id: '1' },
        { $pull: { tags: 'c' } }
      )
      await dataSource.updateOne(
        'things',
        { _id: '1' },
        { $pullAll: { tags: ['b', 'd'] } }
      )
      expect((await dataSource.findOne('things', { _id: '1' }))?.tags).toEqual(
        []
      )
    })

    it('counts modified documents and stops updateOne at the first match', async () => {
      const dataSource = new DataSourceMemory(seed())
      await expect(
        dataSource.updateOne('things', { group: 'a' }, { $set: { name: 'X' } })
      ).resolves.toEqual({ count: 1 })
      expect((await dataSource.findOne('things', { _id: '2' }))?.name).toBe('X')
      expect((await dataSource.findOne('things', { _id: '3' }))?.name).toBe(
        'Gamma'
      )
      await expect(
        dataSource.updateMany('things', { group: 'a' }, { $set: { name: 'X' } })
      ).resolves.toEqual({ count: 1 })
      await expect(
        dataSource.updateMany('things', { group: 'a' }, { $set: { name: 'X' } })
      ).resolves.toEqual({ count: 0 })
    })

    it('reports upsert results and ignores $setOnInsert on updates', async () => {
      const dataSource = new DataSourceMemory({ things: [] })
      const inserted = await dataSource.upsertOne(
        'things',
        { key: 'k' },
        { $set: { value: 1 }, $setOnInsert: { extra: true } }
      )
      expect(inserted).toEqual({
        count: 1,
        upsertedCount: 1,
        upsertedId: expect.any(String),
      })
      const updated = await dataSource.upsertOne(
        'things',
        { key: 'k' },
        { $set: { value: 2 }, $setOnInsert: { extra: 'ignored' } }
      )
      expect(updated).toEqual({ count: 1, upsertedCount: 0 })
      expect((await dataSource.findOne('things', { key: 'k' }))?.extra).toBe(
        true
      )
      expect(dataSource.dataUpdate).toHaveLength(2)
      expect(dataSource.dataInsert).toHaveLength(1)
    })

    it('deletes the first match for deleteOne', async () => {
      const dataSource = new DataSourceMemory({
        things: [
          { _id: '1', g: 'a' },
          { _id: '2', g: 'a' },
        ],
      })
      await dataSource.deleteOne('things', { g: 'a' })
      expect(
        (await dataSource.find('things', {}, { sort: { _id: 1 } })).map(
          (doc) => doc._id
        )
      ).toEqual(['2'])
    })

    it('returns ids keyed by input index on insertMany', async () => {
      const dataSource = new DataSourceMemory({ things: [] })
      const first: any = { name: 'a' }
      const second: any = { _id: 'kept', name: 'b' }
      const result = await dataSource.insertMany('things', [first, second])
      expect(result.count).toBe(2)
      expect(result.ids[1]).toBe('kept')
      expect(result.ids[0]).toMatch(/^[0-9A-Za-z]{15}$/)
      expect(first._id).toBeUndefined()
    })
  })

  describe('bounds and lifecycle', () => {
    it('caps write history and disables it with historyLimit 0', async () => {
      const capped = new DataSourceMemory({ things: [] }, { historyLimit: 2 })
      await capped.insertOne('things', { _id: '1' })
      await capped.insertOne('things', { _id: '2' })
      await capped.insertOne('things', { _id: '3' })
      expect(capped.dataInsert.map((doc) => doc._id)).toEqual(['2', '3'])
      await capped.updateOne('things', { _id: '1' }, { $set: { a: 1 } })
      await capped.updateOne('things', { _id: '1' }, { $set: { a: 2 } })
      await capped.updateOne('things', { _id: '1' }, { $set: { a: 3 } })
      expect(capped.dataUpdate).toHaveLength(2)

      const disabled = new DataSourceMemory({ things: [] }, { historyLimit: 0 })
      await disabled.insertOne('things', { _id: '1' })
      await disabled.updateOne('things', { _id: '1' }, { $set: { a: 1 } })
      expect(disabled.dataInsert).toEqual([])
      expect(disabled.dataUpdate).toEqual([])
    })

    it('enforces maxDocuments and allows disabling it with Infinity', async () => {
      const dataSource = new DataSourceMemory(
        { things: [] },
        { maxDocuments: 2 }
      )
      await dataSource.insertOne('things', { _id: '1' })
      await dataSource.insertOne('things', { _id: '2' })
      await expect(
        dataSource.insertOne('things', { _id: '3' })
      ).rejects.toThrow(/"things".*2/)
      await expect(
        dataSource.insertMany('things', [{ _id: '4' }])
      ).rejects.toThrow(/"things".*2/)
      expect(await dataSource.count('things')).toBe(2)
      await expect(
        dataSource.upsertOne('things', { _id: '5' }, { $set: { a: 1 } })
      ).rejects.toThrow(/"things".*2/)

      const unlimited = new DataSourceMemory(
        { things: [] },
        { maxDocuments: Infinity }
      )
      for (let i = 0; i < 5; i++) {
        await unlimited.insertOne('things', { _id: String(i) })
      }
      expect(await unlimited.count('things')).toBe(5)
    })

    it('closes idempotently, clears state, and rejects later operations', async () => {
      const dataSource = new DataSourceMemory(seed())
      await dataSource.createIndex('things', { name: 1 }, { unique: true })
      await dataSource.incrementCounter('counters', 'seq')
      await dataSource.insertOne('things', { _id: '5', name: 'New' })
      await dataSource.updateOne('things', { _id: '1' }, { $set: { a: 1 } })
      const lease = await dataSource.transactionStart()

      await dataSource.close()
      await dataSource.close()
      expect(dataSource.data).toEqual({})
      expect(dataSource.indexes).toEqual({})
      expect(dataSource.dataInsert).toEqual([])
      expect(dataSource.dataUpdate).toEqual([])
      expect(dataSource.hasActiveLeases()).toBe(false)
      await expect(dataSource.find('things')).rejects.toThrow(
        'DataSourceMemory is closed'
      )
      await expect(lease.find('things')).rejects.toThrow(
        'DataSourceMemory is closed'
      )
      await expect(
        dataSource.incrementCounter('counters', 'seq')
      ).rejects.toThrow('DataSourceMemory is closed')
    })
  })

  describe('unique indexes', () => {
    it('records indexes, enforces unique and sparse, and drops them', async () => {
      const dataSource = new DataSourceMemory({
        things: [{ _id: '1', email: 'a@example.com' }],
      })
      const name = await dataSource.createIndex(
        'things',
        { email: 1 },
        { unique: true }
      )
      expect(name).toBe('email_1')
      expect(dataSource.indexes.things).toEqual([
        { name: 'email_1', fields: ['email'], unique: true, sparse: false },
      ])
      await expect(
        dataSource.insertOne('things', { _id: '2', email: 'a@example.com' })
      ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY', errno: 1062 })

      await dataSource.dropIndex('things', 'email_1')
      await dataSource.insertOne('things', { _id: '2', email: 'a@example.com' })
      expect(await dataSource.count('things')).toBe(2)
      await dataSource
        .createIndex('things', { email: 1 }, { unique: true })
        .catch(() => {})
      expect(dataSource.indexes.things).toEqual([])

      const sparse = new DataSourceMemory({ things: [] })
      await sparse.createIndex(
        'things',
        { code: 1 },
        { name: 'uniq_code', unique: true, sparse: true }
      )
      await sparse.insertMany('things', [
        { _id: '1' },
        { _id: '2', code: null },
        { _id: '3', code: 'x' },
      ])
      await expect(
        sparse.insertOne('things', { _id: '4', code: 'x' })
      ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY', errno: 1062 })
    })

    it('rejects a unique index on existing duplicates', async () => {
      const dataSource = new DataSourceMemory({
        things: [
          { _id: '1', email: 'dup' },
          { _id: '2', email: 'dup' },
        ],
      })
      await expect(
        dataSource.createIndex('things', { email: 1 }, { unique: true })
      ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY', errno: 1062 })
      expect(dataSource.indexes.things).toBeUndefined()
    })

    it('rejects duplicate ids and drops indexes with the collection', async () => {
      const dataSource = new DataSourceMemory({ things: [] })
      await dataSource.insertOne('things', { _id: 'same' })
      await expect(
        dataSource.insertOne('things', { _id: 'same' })
      ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY', errno: 1062 })
      await dataSource.createIndex('things', { a: 1 })
      await dataSource.drop('things')
      expect(dataSource.data.things).toBeUndefined()
      expect(dataSource.indexes.things).toBeUndefined()
    })

    it('re-creates indexes after drop through the repo reset', async () => {
      const { DataSourceContext } = require('data-source/context')
      const { default: Repo } = require('repo')
      const repo = new Repo({
        name: 'things',
        collectionName: 'things',
        indexes: { email: { spec: { email: 1 }, options: { unique: true } } },
      })
      const dataSource = new DataSourceMemory({ things: [] })
      repo.dataSource = dataSource
      await repo.init()
      await repo.insertOne({ _id: '1', email: 'a' })
      await repo.reset(new DataSourceContext())
      expect(dataSource.indexes.things).toHaveLength(1)
      await expect(
        (async () => {
          await repo.insertOne({ _id: '2', email: 'a' })
          await repo.insertOne({ _id: '3', email: 'a' })
        })()
      ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' })
    })
  })

  describe('transactions', () => {
    it('commits, rolls back, and restores counters and indexes', async () => {
      const dataSource = new DataSourceMemory(seed())
      await dataSource.incrementCounter('counters', 'seq')
      const lease = await dataSource.transactionStart()
      expect(dataSource.hasActiveLeases()).toBe(true)
      expect(lease.hasActiveLeases?.()).toBe(true)
      await lease.insertOne('things', { _id: '5', name: 'Temp' })
      await lease.incrementCounter('counters', 'seq')
      await lease.createIndex('things', { name: 1 }, { unique: true })
      expect(await lease.count('things')).toBe(5)
      await lease.transactionRollback()
      expect(await dataSource.count('things')).toBe(4)
      expect(dataSource.indexes.things).toBeUndefined()
      expect(await dataSource.incrementCounter('counters', 'seq')).toBe(2)
      expect(dataSource.hasActiveLeases()).toBe(false)

      const commit = await dataSource.transactionStart()
      await commit.insertOne('things', { _id: '6', name: 'Kept' })
      await commit.transactionCommit()
      expect((await dataSource.findOne('things', { _id: '6' }))?.name).toBe(
        'Kept'
      )
    })

    it('rejects calls after commit or rollback and nested transactions', async () => {
      const dataSource = new DataSourceMemory({ things: [] })
      const lease = await dataSource.transactionStart()
      await expect(lease.transactionStart()).rejects.toThrow(
        'nested transactions are not supported'
      )
      await lease.transactionCommit()
      await expect(lease.find('things')).rejects.toThrow(
        'already been committed or rolled back'
      )

      const rolledBack = await dataSource.transactionStart()
      await rolledBack.transactionRollback()
      await expect(rolledBack.find('things')).rejects.toThrow(
        'already been committed or rolled back'
      )
    })

    it('runs through repo.transaction', async () => {
      const { DataSourceContext } = require('data-source/context')
      const { default: Repo } = require('repo')
      const dataSource = new DataSourceMemory({ things: [] })
      const repo = new Repo({ name: 'things', dataSource: 'db' })
      repo.dataSource = dataSource
      const context = new DataSourceContext()
      await repo.insertOne({ _id: 'before' })

      await expect(
        repo.transaction(context, async (txContext) => {
          await repo.insertOne({ _id: 'inside' }, { context: txContext })
          throw new Error('abort')
        })
      ).rejects.toThrow('abort')
      const ids = (
        await dataSource.find('things', {}, { sort: { _id: 1 } })
      ).map((doc) => doc._id)
      expect(ids).toEqual(['before'])
    })
  })
})
