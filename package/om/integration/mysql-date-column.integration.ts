import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { DataSourceMysql } from '../dist/data-source/mysql'
import { MysqlSqlBuilder } from '../dist/data-source/mysql/mysql-sql-builder'

// How queries treat the two kinds of generated date column: the whole-second kind that createIndex
// makes, and a millisecond DATETIME(3) kind, built here by hand.

const DATABASE = 'datacapy_date_column_test'
const TABLE = 'dated'

const PRECISE_EXPRESSION = `CAST(REPLACE(TRIM(TRAILING 'Z' FROM
  JSON_VALUE(jdoc, '$.createdAt')), 'T', ' ') AS DATETIME(3))`

const at = (millis: string) => new Date(`2024-05-01T10:20:30.${millis}Z`)

// Inserted out of order, all within one second
const DOCUMENTS = [
  { _id: 'b', group: 'g', createdAt: at('500') },
  { _id: 'c', group: 'g', createdAt: at('900') },
  { _id: 'a', group: 'g', createdAt: at('100') },
]

for (const typeHint of ['datetime', 'timestamp'] as const) {
  describe(`mysql ${typeHint} columns`, () => {
    let dataSource: DataSourceMysql

    // A new instance each time: a datasource remembers which columns exist
    beforeEach(async () => {
      dataSource = new DataSourceMysql({
        host: process.env.DATACAPY_TEST_MYSQL_HOST ?? '127.0.0.1',
        port: Number(process.env.DATACAPY_TEST_MYSQL_PORT ?? 33307),
        user: 'root',
        password: process.env.DATACAPY_TEST_MYSQL_PASSWORD ?? 'test',
        database: DATABASE,
        ensureDatabase: true,
        allowPublicKeyRetrieval: true,
      })
      await dataSource.connect()
      await dataSource.drop(TABLE)
      await dataSource.createTable(TABLE)
    })
    afterEach(async () => {
      await dataSource.dropDatabase(DATABASE)
      await dataSource.close()
    })

    const makePrecise = () =>
      dataSource.execute(
        `ALTER TABLE ${TABLE} MODIFY COLUMN gen_createdAt DATETIME(3)
          GENERATED ALWAYS AS (${PRECISE_EXPRESSION}) STORED`
      )

    const setUp = async () => {
      await dataSource.createIndex(
        TABLE,
        { createdAt: -1 },
        { name: `idx_${typeHint}`, typeHint }
      )
      await dataSource.insertMany(
        TABLE,
        DOCUMENTS.map((document) => ({ ...document }))
      )
    }

    const ids = async (query: object, sort: object = { createdAt: 1 }) =>
      (
        await dataSource.find<{ _id: string }>(TABLE, query, {
          sort,
        } as never)
      ).map((document) => document._id)

    const plan = async () => {
      const builder = new MysqlSqlBuilder()
      builder.setPreciseDateColumnChecker(
        (table, column) => dataSource.isPreciseDateColumn(table, column),
        TABLE
      )
      const { sql, values } = await builder.buildSelectQuery(TABLE, undefined, {
        sort: { createdAt: -1 },
        limit: 2,
      })
      // The optimiser scans a table of a few rows whatever its indexes are
      await dataSource.insertMany(
        TABLE,
        Array.from({ length: 500 }, (_, index) => ({
          _id: `filler${index}`,
          createdAt: new Date(Date.UTC(2023, 0, 1, 0, index)),
        }))
      )
      await dataSource.execute(`ANALYZE TABLE ${TABLE}`)
      const [rows] = await dataSource.execute(
        `EXPLAIN FORMAT=TREE ${sql}`,
        values
      )
      return String(rows[0].EXPLAIN)
    }

    const range = () => ids({ createdAt: { $gt: at('100'), $lte: at('500') } })

    it('keeps whole-second behaviour on a whole-second column', async () => {
      await setUp()

      assert.deepEqual(await ids({}), ['a', 'b', 'c'])
      assert.deepEqual(await ids({}, { createdAt: -1 }), ['c', 'b', 'a'])
      // Every document and both bounds fall in the same second
      assert.deepEqual(await range(), [])
      assert.match(await plan(), /Sort:/)
    })

    it('uses milliseconds and the index on a millisecond column', async () => {
      await setUp()
      await makePrecise()

      assert.deepEqual(await ids({}), ['a', 'b', 'c'])
      assert.deepEqual(await ids({}, { createdAt: -1 }), ['c', 'b', 'a'])
      assert.deepEqual(await range(), ['b'])
      assert.deepEqual(await ids({ createdAt: at('500') }), ['b'])
      assert.deepEqual(await ids({ createdAt: { $eq: at('900') } }), ['c'])
      assert.doesNotMatch(await plan(), /Sort:/)
    })

    it('sees a column rebuilt after it was first queried', async () => {
      await setUp()
      assert.deepEqual(await range(), [])

      await makePrecise()

      assert.deepEqual(await range(), ['b'])
      assert.doesNotMatch(await plan(), /Sort:/)
    })

    it('treats a transaction lease the same way', async () => {
      await setUp()
      await makePrecise()

      const lease = await dataSource.transactionStart()
      try {
        const found = await lease.find(TABLE, {
          createdAt: at('500'),
        })
        assert.deepEqual(
          found.map((document) => (document as { _id: string })._id),
          ['b']
        )
      } finally {
        await lease.transactionRollback()
      }
    })
  })
}
