// cspell:ignore Gizmo Bellows Crucible Anvil skus nvil
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { bsonIdToUniqueId, uniqueIdToBsonId } from '@datacapy/id'

import {
  ModelManager,
  Repo,
  RepoRelationBuilder as relb,
  RepoIndexBuilder as repib,
  Schema,
  SchemaBuilder as sb,
} from '../dist/index'

// Real MySQL and MongoDB, started by scripts/test-integration.sh. These run in plain Node
// (node:test) because the MongoDB driver cannot complete its handshake inside Jest's sandbox.

const MYSQL = {
  host: process.env.DATACAPY_TEST_MYSQL_HOST ?? '127.0.0.1',
  port: Number(process.env.DATACAPY_TEST_MYSQL_PORT ?? 33307),
  user: 'root',
  password: process.env.DATACAPY_TEST_MYSQL_PASSWORD ?? 'test',
  database: 'datacapy_cross_backend_test',
  ensureDatabase: true,
  // The throwaway container is reached over plain TCP on localhost.
  allowPublicKeyRetrieval: true,
}
import { DataSourceMysql } from '../dist/data-source/mysql'

const MONGO_URL = `${process.env.DATACAPY_TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27018'}/datacapy_cross_backend_test`

type Backend = 'mysql' | 'mongodb'
const BACKENDS: Backend[] = ['mysql', 'mongodb']

function dataSourceConfig(name: string, type: Backend) {
  return type === 'mysql'
    ? { name, type, config: MYSQL }
    : { name, type, config: { url: MONGO_URL } }
}

interface Product {
  _id?: string
  sku: string
  name: string
  price: number
  tags: string[]
  discontinuedAt?: Date
  createdAt?: Date
}

// A string id that is the same on both backends keeps copies and relations simple.
const PRODUCTS: Product[] = [
  {
    _id: 'prod-1',
    sku: 'A1',
    name: 'Anvil',
    price: 40,
    tags: ['heavy', 'metal'],
  },
  { _id: 'prod-2', sku: 'B2', name: 'Bellows', price: 15, tags: ['forge'] },
  {
    _id: 'prod-3',
    sku: 'C3',
    name: 'Crucible',
    price: 25,
    tags: ['forge', 'metal'],
  },
  { _id: 'prod-4', sku: 'D4', name: 'Dies', price: 60, tags: ['metal'] },
  {
    _id: 'prod-5',
    sku: 'E5',
    name: 'Gizmo',
    price: 5,
    tags: [],
    discontinuedAt: new Date(0),
  },
]

async function managerWith(
  dataSources: Array<{ name: string; type: Backend }>,
  repos: Array<Repo<any>>
): Promise<ModelManager> {
  const modelManager = new ModelManager({
    dataSources: dataSources.map((d) => dataSourceConfig(d.name, d.type)),
    repos,
  } as never)
  await modelManager.init()
  return modelManager
}

async function clean(modelManager: ModelManager, repoNames: string[]) {
  for (const name of repoNames) {
    await modelManager.getRepo(name).deleteMany({})
  }
}

async function shutdownAfterClean(
  modelManager: ModelManager,
  repoNames: string[]
) {
  try {
    await clean(modelManager, repoNames)
  } finally {
    await modelManager.shutdown()
  }
}

for (const backend of BACKENDS) {
  describe(`inferred date index, ${backend} backend`, () => {
    interface Visit {
      _id?: string
      seenAt?: Date
    }
    let modelManager: ModelManager
    let repo: Repo<Visit>

    before(async () => {
      modelManager = await managerWith(
        [{ name: 'db', type: backend }],
        [
          new Repo<Visit>({
            name: 'xb_visit',
            dataSource: 'db',
            schema: sb.schema('xb_visit').shape({
              _id: sb.string(),
              seenAt: sb.date(),
            }),
            indexes: { seenAt: repib.asc('seenAt') },
          } as never),
        ]
      )
      repo = modelManager.getRepo<Visit>('xb_visit')
      await clean(modelManager, ['xb_visit'])
    })
    after(() => shutdownAfterClean(modelManager, ['xb_visit']))

    it('creates the index and answers a range query', async () => {
      await repo.insertMany([
        { _id: 'old', seenAt: new Date('2024-01-01T00:00:00.000Z') },
        { _id: 'new', seenAt: new Date('2025-01-01T00:00:00.000Z') },
      ])
      const found = await repo.find({
        seenAt: { $gte: new Date('2024-06-01T00:00:00.000Z') },
      })
      assert.deepEqual(
        Array.from(found, (visit) => visit._id),
        ['new']
      )
    })

    it('makes a date column on MySQL', { skip: backend !== 'mysql' }, () =>
      repo.withDataSource(undefined, async (dataSource) => {
        const [rows] = await (dataSource as DataSourceMysql).execute(
          `SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'xb_visit'
            AND COLUMN_NAME = 'gen_seenAt'`
        )
        assert.equal(rows[0].type, 'datetime(3)')
      })
    )
  })
}

for (const backend of BACKENDS) {
  describe(`one API, ${backend} backend`, () => {
    let modelManager: ModelManager
    let repo: Repo<Product>

    before(async () => {
      modelManager = await managerWith(
        [{ name: 'db', type: backend }],
        [new Repo<Product>({ name: 'xb_product', dataSource: 'db' } as never)]
      )
      repo = modelManager.getRepo<Product>('xb_product')
    })
    after(() => shutdownAfterClean(modelManager, ['xb_product']))
    beforeEach(async () => {
      await clean(modelManager, ['xb_product'])
      await repo.insertMany(PRODUCTS.map((p) => ({ ...p })))
    })

    const skus = async (query: object, options: object = {}) =>
      Array.from(
        await repo.find(query, { sort: { sku: 1 }, ...options }),
        (p) => p.sku
      )

    it('runs the portable operators identically', async () => {
      assert.deepEqual(await skus({ price: { $gt: 20 } }), ['A1', 'C3', 'D4'])
      assert.deepEqual(await skus({ price: { $gte: 15, $lt: 40 } }), [
        'B2',
        'C3',
      ])
      assert.deepEqual(await skus({ sku: { $in: ['A1', 'E5'] } }), ['A1', 'E5'])
      assert.deepEqual(await skus({ sku: { $nin: ['A1', 'E5'] } }), [
        'B2',
        'C3',
        'D4',
      ])
      assert.deepEqual(
        await skus({ $or: [{ price: { $lt: 10 } }, { sku: 'D4' }] }),
        ['D4', 'E5']
      )
      assert.deepEqual(await skus({ discontinuedAt: { $exists: true } }), [
        'E5',
      ])
    })

    it('treats a string $regex as a literal substring', async () => {
      assert.deepEqual(await skus({ name: { $regex: '^A' } }), [])
      assert.deepEqual(await skus({ name: { $regex: 'nvil' } }), ['A1'])
      assert.deepEqual(await skus({ name: { $regex: 'a.v' } }), [])
      assert.deepEqual(
        await skus({ name: { $regex: 'ANVIL', $options: 'i' } }),
        ['A1']
      )
    })

    it('treats a RegExp as a real pattern', async () => {
      assert.deepEqual(await skus({ name: { $regex: /^[AB]/ } }), ['A1', 'B2'])
      assert.deepEqual(await skus({ name: { $regex: /^a/i } }), ['A1'])
    })

    it('sorts numbers numerically', async () => {
      assert.deepEqual(await skus({}, { sort: { price: -1 } }), [
        'D4',
        'A1',
        'C3',
        'B2',
        'E5',
      ])
      assert.deepEqual(
        await skus({}, { sort: { price: -1 }, skip: 1, limit: 2 }),
        ['A1', 'C3']
      )
    })

    it('keeps the millisecond order of dates, even with a timestamp index on the field', async () => {
      // A `timestamp` index keeps only whole seconds in its column. A sort must not use that column,
      // or documents created in the same second tie and lose their order.
      await repo.createIndex({ createdAt: 1 }, { typeHint: 'timestamp' })
      await repo.insertMany([
        {
          _id: 'late',
          sku: 'T3',
          name: 't',
          price: 1,
          tags: [],
          createdAt: new Date(1_700_000_000_900),
        },
        {
          _id: 'early',
          sku: 'T1',
          name: 't',
          price: 1,
          tags: [],
          createdAt: new Date(1_700_000_000_100),
        },
        {
          _id: 'mid',
          sku: 'T2',
          name: 't',
          price: 1,
          tags: [],
          createdAt: new Date(1_700_000_000_500),
        },
      ])
      const order = async (direction: 1 | -1) =>
        Array.from(
          await repo.find(
            { sku: { $in: ['T1', 'T2', 'T3'] } },
            { sort: { createdAt: direction } }
          ),
          (p) => p._id
        )
      assert.deepEqual(await order(-1), ['late', 'mid', 'early'])
      assert.deepEqual(await order(1), ['early', 'mid', 'late'])
    })

    it('updates and deletes identically', async () => {
      await repo.updateMany({ price: { $lt: 30 } }, { $set: { name: 'Cheap' } })
      assert.deepEqual(await skus({ name: 'Cheap' }), ['B2', 'C3', 'E5'])
      await repo.deleteMany({ name: 'Cheap' })
      assert.deepEqual(await skus({}), ['A1', 'D4'])
    })

    it('rejects a query that would lose a condition, and removes nothing', async () => {
      const lossy = [{ sku: {} }, { sku: /A/ }, { $and: [] }]
      for (const query of lossy) {
        await assert.rejects(repo.deleteMany(query), /Invalid query/)
        await assert.rejects(repo.find(query), /Invalid query/)
        await assert.rejects(
          modelManager.getDataSource('db').deleteMany('xb_product', query),
          /Invalid query/
        )
      }
      assert.equal((await repo.find({})).length, PRODUCTS.length)
    })

    it('round-trips nested values and dates', async () => {
      const gizmo = await repo.findOne({ sku: 'E5' })
      assert.deepEqual(Array.from(gizmo?.tags ?? []), [])
      assert.equal(new Date(gizmo?.discontinuedAt as Date).getTime(), 0)
    })

    it('generates an _id when the document has none', async () => {
      const result = await repo.insertOne({
        sku: 'Z9',
        name: 'Zinc',
        price: 1,
        tags: [],
      })
      assert.equal(
        typeof result.id === 'string' || typeof result.id === 'object',
        true
      )
      const stored = await repo.findOne({ sku: 'Z9' })
      assert.ok(stored?._id)
      assert.equal(String(stored?._id), String(result.id))
    })
  })
}

interface Basket {
  _id?: string
  // Arrays and objects with numeric keys share the same path syntax
  items?: Array<{ name?: string; qty?: number; tags?: string[]; old?: number }>
  byYear?: Record<string, { name: string }>
  grid?: number[][]
  nothing?: null
}

const BASKETS: Basket[] = [
  {
    _id: 'basket-1',
    items: [
      { name: 'b', qty: 2, tags: ['x', 'y'], old: 1 },
      { name: 'z', qty: 9, tags: [] },
    ],
    byYear: { '0': { name: 'zero' }, '2024': { name: 'then' } },
    grid: [
      [1, 2],
      [3, 4],
    ],
    nothing: null,
  },
  {
    _id: 'basket-2',
    items: [{ name: 'a', qty: 5, tags: ['z'] }],
    grid: [[9]],
  },
]

for (const backend of BACKENDS) {
  describe(`array indexes in field paths, ${backend} backend`, () => {
    let modelManager: ModelManager
    let repo: Repo<Basket>

    before(async () => {
      modelManager = await managerWith(
        [{ name: 'db', type: backend }],
        [new Repo<Basket>({ name: 'xb_basket', dataSource: 'db' } as never)]
      )
      repo = modelManager.getRepo<Basket>('xb_basket')
    })
    after(() => shutdownAfterClean(modelManager, ['xb_basket']))
    beforeEach(async () => {
      await clean(modelManager, ['xb_basket'])
      await repo.insertMany(structuredClone(BASKETS))
    })

    const ids = async (query: object, options: object = {}) =>
      Array.from(
        await repo.find(query, { sort: { _id: 1 }, ...options }),
        (b) => b._id
      )
    const first = async () => {
      const found = await repo.findOne({ _id: 'basket-1' })
      return JSON.parse(JSON.stringify(found)) as Basket
    }
    const update = async (queryUpdate: object) => {
      await repo.updateOne({ _id: 'basket-1' }, queryUpdate as never)
      return first()
    }

    it('filters on an array element', async () => {
      assert.deepEqual(await ids({ 'items.0.name': 'b' }), ['basket-1'])
      assert.deepEqual(await ids({ 'items.0.qty': { $gt: 3 } }), ['basket-2'])
      assert.deepEqual(await ids({ 'items.1.name': { $in: ['z'] } }), [
        'basket-1',
      ])
      assert.deepEqual(await ids({ 'items.1': { $exists: true } }), [
        'basket-1',
      ])
      assert.deepEqual(await ids({ 'items.0.name': { $regex: 'a' } }), [
        'basket-2',
      ])
      assert.deepEqual(await ids({ 'grid.1.0': 3 }), ['basket-1'])
    })

    it('sorts on an array element', async () => {
      assert.deepEqual(await ids({}, { sort: { 'items.0.name': 1 } }), [
        'basket-2',
        'basket-1',
      ])
      assert.deepEqual(await ids({}, { sort: { 'items.0.qty': -1 } }), [
        'basket-2',
        'basket-1',
      ])
    })

    it('sets, increments and unsets inside an array element', async () => {
      const set = await update({ $set: { 'items.0.name': 'new' } })
      assert.equal(set.items?.[0].name, 'new')
      const inc = await update({ $inc: { 'items.1.qty': 1 } })
      assert.equal(inc.items?.[1].qty, 10)
      const unset = await update({ $unset: { 'items.0.old': '' } })
      assert.equal('old' in (unset.items?.[0] ?? {}), false)
      const nested = await update({ $set: { 'grid.1.0': 30 } })
      assert.deepEqual(nested.grid, [
        [1, 2],
        [30, 4],
      ])
    })

    it('leaves a null where an array element is unset', async () => {
      const after = await update({ $unset: { 'grid.0.0': '' } })
      assert.deepEqual(after.grid?.[0], [null, 2])
    })

    it('renames a field within the documents, not through an array', async () => {
      await assert.rejects(
        update({ $rename: { 'items.0.name': 'title' } }),
        /array/i
      )
      await assert.rejects(
        update({ $rename: { nothing: 'items.0.title' } }),
        /array/i
      )
      assert.deepEqual(await first(), BASKETS[0])
      const renamed = await update({
        $rename: { 'byYear.2024.name': 'byYear.0.was' },
      })
      assert.deepEqual(renamed.byYear, {
        '0': { name: 'zero', was: 'then' },
        '2024': {},
      })
    })

    it('changes an array inside an array element', async () => {
      const tags = async (queryUpdate: object) =>
        (await update(queryUpdate)).items?.[0].tags
      assert.deepEqual(await tags({ $push: { 'items.0.tags': 'z' } }), [
        'x',
        'y',
        'z',
      ])
      assert.deepEqual(await tags({ $addToSet: { 'items.0.tags': 'x' } }), [
        'x',
        'y',
        'z',
      ])
      assert.deepEqual(await tags({ $pop: { 'items.0.tags': 1 } }), ['x', 'y'])
      assert.deepEqual(await tags({ $pull: { 'items.0.tags': 'x' } }), ['y'])
      assert.deepEqual(await tags({ $pullAll: { 'items.0.tags': ['y'] } }), [])
      assert.deepEqual(
        (await update({ $pop: { 'grid.0': -1 } })).grid?.[0],
        [2]
      )
    })

    if (backend === 'mysql') {
      it('does nothing when writing past the end of an array', async () => {
        for (const queryUpdate of [
          { $set: { 'grid.5': [1] } },
          { $set: { 'items.2': { name: 'c' } } },
          { $set: { 'items.2.name': 'c' } },
          { $inc: { 'grid.0.5': 1 } },
          { $unset: { 'grid.5': '' } },
          { $push: { 'grid.5': 1 } },
          { $addToSet: { 'grid.5': 1 } },
          { $pop: { 'grid.5': 1 } },
          { $pull: { 'grid.5': 1 } },
          { $pullAll: { 'grid.5': [1] } },
        ]) {
          assert.deepEqual(await update(queryUpdate), BASKETS[0])
        }
      })

      it('changes nothing when the parent is missing or null', async () => {
        const after = await update({
          $set: { 'absent.0.name': 'x', 'nothing.0': 'x' },
        })
        assert.deepEqual(after, BASKETS[0])
      })
    }

    it('treats digits as a key when the parent is an object', async () => {
      assert.deepEqual(await ids({ 'byYear.0.name': 'zero' }), ['basket-1'])
      const after = await update({
        $set: { 'byYear.0.name': 'none', 'byYear.2024.name': 'now' },
      })
      assert.deepEqual(after.byYear, {
        '0': { name: 'none' },
        '2024': { name: 'now' },
      })
    })
  })
}

describe('documents in different backends, related through one API', () => {
  interface Customer {
    _id?: string
    name: string
    orders?: Order[]
  }
  interface Order {
    _id?: string
    customerId: string
    total: number
    customer?: Customer
  }
  let modelManager: ModelManager

  before(async () => {
    modelManager = await managerWith(
      [
        { name: 'sql', type: 'mysql' },
        { name: 'docs', type: 'mongodb' },
      ],
      [
        new Repo<Customer>({
          name: 'xb_customer',
          dataSource: 'sql',
          relations: {
            orders: relb.hasMany('xb_order').pkey('_id').key('customerId'),
          },
        } as never),
        new Repo<Order>({
          name: 'xb_order',
          dataSource: 'docs',
          relations: {
            customer: relb.belongsToOne('xb_customer').key('customerId'),
          },
        } as never),
      ]
    )
  })
  after(() => shutdownAfterClean(modelManager, ['xb_customer', 'xb_order']))

  it('keeps each repo in its own database', () => {
    assert.equal(
      modelManager.getDataSource('sql').constructor.name,
      'DataSourceMysql'
    )
    assert.equal(
      modelManager.getDataSource('docs').constructor.name,
      'DataSourceMongodb'
    )
  })

  it('populates a MySQL parent with its MongoDB children, and back', async () => {
    const customers = modelManager.getRepo<Customer>('xb_customer')
    const orders = modelManager.getRepo<Order>('xb_order')
    await clean(modelManager, ['xb_customer', 'xb_order'])

    await customers.insertOne({ _id: 'cust-ada', name: 'Ada' })
    await orders.insertMany([
      { _id: 'ord-1', customerId: 'cust-ada', total: 10 },
      { _id: 'ord-2', customerId: 'cust-ada', total: 32 },
    ])

    const loaded = await customers.findOne(
      { name: 'Ada' },
      { populate: { orders: true } }
    )
    assert.deepEqual(
      Array.from(loaded?.orders ?? [], (o) => o.total).sort(),
      [10, 32]
    )

    const order = await orders.findOne(
      { total: 32 },
      { populate: { customer: true } }
    )
    assert.equal(order?.customer?.name, 'Ada')
  })
})

// A declared schema is what makes types survive a move between backends: MySQL keeps a Date as an
// ISO string in its JSON column, and the schema casts it back to a Date on the way out.
class SchemaProduct extends Schema.from(
  sb.schema('xb_product').shape({
    _id: sb.string(),
    sku: sb.string().required(),
    name: sb.string(),
    price: sb.number(),
    tags: sb.array(sb.string()),
    discontinuedAt: sb.date(),
  })
) {}

const COPIES: Array<[Backend, Backend]> = [
  ['mongodb', 'mysql'],
  ['mysql', 'mongodb'],
]
for (const [from, to] of COPIES) {
  describe(`copy a collection from ${from} to ${to}`, () => {
    let modelManager: ModelManager

    before(async () => {
      modelManager = await managerWith(
        [
          { name: 'from', type: from },
          { name: 'to', type: to },
        ],
        [
          new Repo<Product>({
            name: 'xb_source',
            dataSource: 'from',
            schema: new SchemaProduct(),
          } as never),
          new Repo<Product>({
            name: 'xb_target',
            dataSource: 'to',
            schema: new SchemaProduct(),
          } as never),
        ]
      )
    })
    after(() => shutdownAfterClean(modelManager, ['xb_source', 'xb_target']))

    it('moves every document, keeping _id and values', async () => {
      const source = modelManager.getRepo<Product>('xb_source')
      const target = modelManager.getRepo<Product>('xb_target')
      await clean(modelManager, ['xb_source', 'xb_target'])
      await source.insertMany(PRODUCTS.map((p) => ({ ...p })))

      // The recipe: page through the source in _id order, insertMany into the target.
      const pageSize = 2
      let copied = 0
      for (;;) {
        const page = await source.find(
          {},
          { sort: { _id: 1 }, skip: copied, limit: pageSize }
        )
        if (page.length === 0) break
        await target.insertMany(page)
        copied += page.length
      }

      assert.equal(copied, PRODUCTS.length)
      const a = await source.find({}, { sort: { _id: 1 } })
      const b = await target.find({}, { sort: { _id: 1 } })
      assert.deepEqual(b, a)
    })
  })
}

describe('migrate documents with MongoDB ObjectIds to MySQL', () => {
  interface Note {
    _id?: unknown
    text: string
    parentId?: unknown
  }
  let modelManager: ModelManager

  before(async () => {
    modelManager = await managerWith(
      [
        { name: 'from', type: 'mongodb' },
        { name: 'to', type: 'mysql' },
      ],
      [
        new Repo<Note>({ name: 'xb_note_source', dataSource: 'from' } as never),
        new Repo<Note>({ name: 'xb_note_target', dataSource: 'to' } as never),
      ]
    )
  })
  after(() =>
    shutdownAfterClean(modelManager, ['xb_note_source', 'xb_note_target'])
  )

  it('converts each 24-character ObjectId to a 15 to 17 character id, references included, and back', async () => {
    const source = modelManager.getRepo<Note>('xb_note_source')
    const target = modelManager.getRepo<Note>('xb_note_target')
    await clean(modelManager, ['xb_note_source', 'xb_note_target'])

    // MongoDB generates the ObjectIds. The second note refers to the first.
    const first = await source.insertOne({ text: 'first' })
    await source.insertOne({ text: 'second', parentId: first.id })

    // The recipe: a MySQL _id column holds 17 characters, so re-encode every ObjectId, in _id and in
    // each field that refers to one. The encoding is lossless in both directions.
    const toId = (value: unknown) => bsonIdToUniqueId(String(value))
    for (const doc of await source.find({}, { sort: { text: -1 } })) {
      await target.insertOne({
        ...doc,
        _id: toId(doc._id),
        ...(doc.parentId ? { parentId: toId(doc.parentId) } : {}),
      })
    }

    const copied = await target.find({}, { sort: { text: -1 } })
    assert.equal(copied.length, 2)
    for (const note of copied) {
      assert.match(String(note._id), /^[0-9A-Za-z]{15,17}$/)
    }
    const [firstCopy, secondCopy] = [
      copied.find((n) => n.text === 'first'),
      copied.find((n) => n.text === 'second'),
    ]
    assert.equal(secondCopy?.parentId, firstCopy?._id)
    assert.equal(uniqueIdToBsonId(String(firstCopy?._id)), String(first.id))
  })
})
