import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { DataSourceMysql } from '../dist/data-source/mysql'

const DATABASE = 'datacapy_date_equality_test'
const TABLE = 'dated'

describe('mysql Date given as a value', () => {
  let dataSource: DataSourceMysql

  before(async () => {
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
  })
  after(async () => {
    await dataSource.dropDatabase(DATABASE)
    await dataSource.close()
  })

  it('limits a find and a delete to the matching row', async () => {
    const createdAt = new Date('2024-05-02T10:20:30Z')
    await dataSource.insertMany(TABLE, [
      { _id: 'x', createdAt: new Date('2024-05-01T10:20:30Z') },
      { _id: 'y', createdAt },
    ])
    const ids = async (query: object) =>
      (await dataSource.find(TABLE, query)).map(
        (document) => (document as { _id: string })._id
      )

    assert.deepEqual(await ids({ createdAt }), ['y'])
    await dataSource.deleteMany(TABLE, { createdAt })
    assert.deepEqual(await ids({}), ['x'])
  })
})
