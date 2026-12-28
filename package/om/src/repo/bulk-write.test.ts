import Repo from 'repo'
import DataSourceMemory from 'data-source/memory'

describe('bulkWrite()', () => {
  it('should delegate to the datasource with the resolved collection name and prepared ops', async () => {
    const dataSource = new DataSourceMemory({})
    const bulkWriteSpy = jest.spyOn(dataSource, 'bulkWrite')

    const user = new Repo({
      name: 'user',
      collectionName: 'users',
      schema: {
        name: String,
      },
    })
    user.dataSource = dataSource

    await user.bulkWrite([
      { insertOne: { document: { name: 'Kevin' } } },
      {
        updateOne: { filter: { _id: '1' }, update: { $set: { name: 'Bob' } } },
      },
      { deleteOne: { filter: { _id: '2' } } },
    ])

    expect(bulkWriteSpy).toHaveBeenCalledTimes(1)
    const [collectionName, preparedOps] = bulkWriteSpy.mock.calls[0]
    expect(collectionName).toBe('users')
    expect(preparedOps).toHaveLength(3)
    expect(preparedOps[0]).toMatchObject({
      insertOne: { document: { name: 'Kevin' } },
    })
  })

  it('should stop before dispatching to the datasource when an op fails validation', async () => {
    const dataSource = new DataSourceMemory({})
    const bulkWriteSpy = jest.spyOn(dataSource, 'bulkWrite')

    const user = new Repo({
      name: 'user',
      collectionName: 'users',
      schema: {
        name: { $type: String, $validate: { required: true } },
      },
    })
    user.dataSource = dataSource

    await expect(
      user.bulkWrite([
        { insertOne: { document: { name: 'Kevin' } } },
        { insertOne: { document: {} } }, // missing required 'name'
      ])
    ).rejects.toThrow()

    expect(bulkWriteSpy).not.toHaveBeenCalled()
  })

  it('should filter private fields on insertOne ops before dispatch', async () => {
    const dataSource = new DataSourceMemory({})

    const user = new Repo({
      name: 'user',
      collectionName: 'users',
      schema: {
        name: String,
        cannotInsertThisValue: { $type: String, $filter: { private: true } },
      },
    })
    user.dataSource = dataSource

    await user.bulkWrite(
      [
        {
          insertOne: {
            document: { name: 'Kevin', cannotInsertThisValue: 'test' },
          },
        },
      ],
      { filterPrivate: true }
    )

    expect(dataSource.dataInsert[0].name).toBe('Kevin')
    expect(dataSource.dataInsert[0].cannotInsertThisValue).toBeUndefined()
  })

  describe('delete ops', () => {
    const ops = [
      { deleteOne: { filter: { _id: '1' } } },
      { deleteMany: { filter: { name: 'Kevin' } } },
    ]

    const makeRepo = (softDelete: boolean) => {
      const dataSource = new DataSourceMemory({})
      const spy = jest.spyOn(dataSource, 'bulkWrite')
      const repo = new Repo({
        name: 'user',
        softDelete,
        schema: { name: String, deletedAt: { $type: Date, default: null } },
      })
      repo.dataSource = dataSource
      return { repo, spy }
    }

    const hardDeletes = [
      { deleteOne: { filter: { _id: '1' } } },
      { deleteMany: { filter: { name: 'Kevin' } } },
    ]

    it('passes deletes through on a repo without soft delete', async () => {
      const { repo, spy } = makeRepo(false)

      await repo.bulkWrite(ops)

      expect(spy.mock.calls[0][1]).toEqual(hardDeletes)
    })

    it('turns deletes into deletedAt updates on a soft delete repo', async () => {
      const { repo, spy } = makeRepo(true)

      await repo.bulkWrite(ops)

      const notDeleted = [
        { deletedAt: null },
        { deletedAt: { $exists: false } },
      ]
      const update = { $set: { deletedAt: expect.any(Date) } }
      expect(spy.mock.calls[0][1]).toEqual([
        { updateOne: { filter: { _id: '1', $or: notDeleted }, update } },
        { updateMany: { filter: { name: 'Kevin', $or: notDeleted }, update } },
      ])
    })

    it('hard deletes on a soft delete repo with forceHardDelete', async () => {
      const { repo, spy } = makeRepo(true)

      await repo.bulkWrite(ops, { forceHardDelete: true })

      expect(spy.mock.calls[0][1]).toEqual(hardDeletes)
    })
  })
})
