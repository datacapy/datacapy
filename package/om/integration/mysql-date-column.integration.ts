import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { DataSourceMysql } from '../dist/data-source/mysql'
import { MysqlSqlBuilder } from '../dist/data-source/mysql/mysql-sql-builder'

// Generated date columns: the millisecond kind createIndex makes, the whole-second kind that older
// versions made (built here by hand), and the upgrade from one to the other.

const DATABASE = 'datacapy_date_column_test'
const TABLE = 'dated'

const WHOLE_SECOND_EXPRESSION = (field: string) =>
  `STR_TO_DATE(LEFT(JSON_VALUE(jdoc, '$.${field}'), 19), '%Y-%m-%dT%H:%i:%s')`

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

    const wholeSecondType =
      typeHint === 'datetime' ? 'DATETIME' : 'TIMESTAMP(3)'

    // The column and index as an older version made them
    const addOldColumn = (column: string, field: string, index: string) =>
      dataSource.execute(
        `ALTER TABLE ${TABLE} ADD COLUMN ${column} ${wholeSecondType}
          GENERATED ALWAYS AS (${WHOLE_SECOND_EXPRESSION(field)}) STORED,
          ADD INDEX ${index} (${column} DESC)`
      )

    const insert = () =>
      dataSource.insertMany(
        TABLE,
        DOCUMENTS.map((document) => ({ ...document }))
      )

    const setUpOld = async () => {
      await addOldColumn('gen_createdAt', 'createdAt', 'idx_created')
      await insert()
    }

    const columns = async () => {
      const [rows] = await dataSource.execute(
        `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${TABLE}'
          AND DATA_TYPE IN ('datetime', 'timestamp') ORDER BY 1`
      )
      return rows.map((row) => `${row.name} ${row.type}`)
    }

    const indexes = async () => {
      const [rows] = await dataSource.execute(
        `SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${TABLE}' ORDER BY 1`
      )
      return rows.map((row) => row.name)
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
      await setUpOld()

      assert.deepEqual(await ids({}), ['a', 'b', 'c'])
      assert.deepEqual(await ids({}, { createdAt: -1 }), ['c', 'b', 'a'])
      // Every document and both bounds fall in the same second
      assert.deepEqual(await range(), [])
      assert.match(await plan(), /Sort:/)
    })

    it('creates a millisecond column that uses the index', async () => {
      await dataSource.createIndex(
        TABLE,
        { createdAt: -1 },
        { name: 'idx_created', typeHint }
      )
      await insert()

      assert.deepEqual(await columns(), ['gen_createdAt datetime(3)'])
      assert.deepEqual(await ids({}), ['a', 'b', 'c'])
      assert.deepEqual(await ids({}, { createdAt: -1 }), ['c', 'b', 'a'])
      assert.deepEqual(await range(), ['b'])
      assert.deepEqual(await ids({ createdAt: at('500') }), ['b'])
      assert.deepEqual(await ids({ createdAt: { $eq: at('900') } }), ['c'])
      assert.doesNotMatch(await plan(), /Sort:/)
    })

    it('stores dates outside the TIMESTAMP range', async () => {
      await dataSource.createIndex(TABLE, { createdAt: -1 }, { typeHint })

      await dataSource.insertMany(TABLE, [
        { _id: 'old', createdAt: new Date('1960-01-01T00:00:00Z') },
        { _id: 'far', createdAt: new Date('2099-01-01T00:00:00Z') },
      ])

      assert.deepEqual(await ids({}), ['old', 'far'])
    })

    it('upgrades old columns, keeping their indexes', async () => {
      await setUpOld()
      await addOldColumn('gen_payment_dueAt', 'payment.dueAt', 'idx_due')
      await dataSource.insertOne(TABLE, {
        _id: 'd',
        createdAt: new Date('1999-01-01T00:00:00Z'),
        payment: { dueAt: at('250') },
      })
      // The old column has already been queried by this instance
      assert.deepEqual(await range(), [])

      assert.equal(await dataSource.upgradeDateColumns(TABLE), 2)

      assert.deepEqual(await columns(), [
        'gen_createdAt datetime(3)',
        'gen_payment_dueAt datetime(3)',
      ])
      assert.deepEqual(await indexes(), ['idx_created', 'idx_due', 'PRIMARY'])
      assert.deepEqual(await range(), ['b'])
      assert.deepEqual(await ids({ 'payment.dueAt': at('250') }), ['d'])
      assert.doesNotMatch(await plan(), /Sort:/)
    })

    it('upgrades every table, and does nothing the second time', async () => {
      await setUpOld()

      assert.equal(await dataSource.upgradeDateColumns(), 1)
      assert.equal(await dataSource.upgradeDateColumns(), 0)
    })

    it('treats a transaction lease the same way', async () => {
      await dataSource.createIndex(TABLE, { createdAt: -1 }, { typeHint })
      await insert()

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
