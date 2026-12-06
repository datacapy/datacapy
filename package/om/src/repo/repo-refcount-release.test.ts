import { Repo } from './repo'

// Verifies that every CRUD method releases its registry ref (see Repo#releaseDataSource) even
// when the underlying dataSource call rejects - a missing try/finally here previously leaked the
// ref forever on error, making the registry entry permanently ineligible for eviction and
// contributing to the "Pool is closed" force-close race in DataSourceRegistry.remove().

type Case = {
  methodName: string
  dataSourceMethodName: string
  run: (repo: Repo<any>) => Promise<any>
}

const cases: Case[] = [
  {
    methodName: 'find',
    dataSourceMethodName: 'find',
    run: (repo) => repo.find({}),
  },
  {
    methodName: 'findOne',
    dataSourceMethodName: 'findOne',
    run: (repo) => repo.findOne({}),
  },
  {
    methodName: 'count',
    dataSourceMethodName: 'count',
    run: (repo) => repo.count({}),
  },
  {
    methodName: 'groupCount',
    dataSourceMethodName: 'groupCount',
    run: (repo) => repo.groupCount(['field']),
  },
  {
    methodName: 'findGroup',
    dataSourceMethodName: 'findGroup',
    run: (repo) => repo.findGroup(['field']),
  },
  {
    methodName: 'insertMany',
    dataSourceMethodName: 'insertMany',
    run: (repo) => repo.insertMany([{}]),
  },
  {
    methodName: 'insertOne',
    dataSourceMethodName: 'insertOne',
    run: (repo) => repo.insertOne({}),
  },
  {
    methodName: 'updateMany',
    dataSourceMethodName: 'updateMany',
    run: (repo) => repo.updateMany({}, { $set: { a: 1 } }),
  },
  {
    methodName: 'updateOne',
    dataSourceMethodName: 'updateOne',
    run: (repo) => repo.updateOne({}, { $set: { a: 1 } }),
  },
  {
    methodName: 'upsertMany',
    dataSourceMethodName: 'upsertMany',
    run: (repo) => repo.upsertMany({}, { $set: { a: 1 } }),
  },
  {
    methodName: 'upsertOne',
    dataSourceMethodName: 'upsertOne',
    run: (repo) => repo.upsertOne({}, { $set: { a: 1 } }),
  },
  {
    methodName: 'deleteMany',
    dataSourceMethodName: 'deleteMany',
    run: (repo) => repo.deleteMany({}),
  },
  {
    methodName: 'deleteOne',
    dataSourceMethodName: 'deleteOne',
    run: (repo) => repo.deleteOne({}),
  },
  {
    methodName: 'incrementCounter',
    dataSourceMethodName: 'incrementCounter',
    run: (repo) => repo.incrementCounter('seq'),
  },
  {
    methodName: 'drop',
    dataSourceMethodName: 'drop',
    run: (repo) => repo.drop(),
  },
  {
    methodName: 'createIndex',
    dataSourceMethodName: 'createIndex',
    run: (repo) => repo.createIndex('field'),
  },
  {
    methodName: 'dropIndex',
    dataSourceMethodName: 'dropIndex',
    run: (repo) => repo.dropIndex('index'),
  },
  {
    methodName: 'dropIndexes',
    dataSourceMethodName: 'dropIndexes',
    run: (repo) => repo.dropIndexes(),
  },
  {
    methodName: 'bulkWrite',
    dataSourceMethodName: 'bulkWrite',
    run: (repo) => repo.bulkWrite([{ insertOne: { document: {} } }]),
  },
]

describe('Repo CRUD methods release the registry ref on error', () => {
  it.each(cases)(
    '$methodName releases the registry ref even when dataSource.$dataSourceMethodName() rejects',
    async ({ dataSourceMethodName, run }) => {
      const error = new Error('boom')
      const dataSource: any = {
        isDynamic: () => true,
      }
      dataSource[dataSourceMethodName] = jest.fn().mockRejectedValue(error)

      const repo = new Repo({ name: 'thing' })
      repo.dataSource = dataSource
      jest.spyOn(repo, 'getDataSource').mockResolvedValue(dataSource)
      jest.spyOn(repo, 'releaseDataSource')

      await expect(run(repo)).rejects.toThrow('boom')

      expect(repo.releaseDataSource).toHaveBeenCalledTimes(1)
    }
  )
})

// The collection-name check runs inside withDataSource, so a throw there must still release
// the ref taken to resolve the data source
describe('Repo index methods release the registry ref around the collection-name check', () => {
  type IndexCase = {
    methodName: 'createIndex' | 'dropIndex' | 'dropIndexes'
    run: (repo: Repo<any>) => Promise<unknown>
  }

  const indexCases: IndexCase[] = [
    { methodName: 'createIndex', run: (repo) => repo.createIndex('field') },
    { methodName: 'dropIndex', run: (repo) => repo.dropIndex('index') },
    { methodName: 'dropIndexes', run: (repo) => repo.dropIndexes() },
  ]

  const buildRepo = (collectionName?: string) => {
    const dataSource: any = {
      isDynamic: () => true,
      createIndex: jest.fn().mockResolvedValue(undefined),
      dropIndex: jest.fn().mockResolvedValue(undefined),
      dropIndexes: jest.fn().mockResolvedValue(undefined),
    }
    const repo = new Repo({ name: 'thing', collectionName })
    // The constructor defaults the collection name from the repo name
    repo.config.collectionName = collectionName
    repo.dataSource = dataSource
    jest.spyOn(repo, 'getDataSource').mockResolvedValue(dataSource)
    jest.spyOn(repo, 'releaseDataSource')
    return { repo, dataSource }
  }

  it.each(indexCases)(
    '$methodName rethrows the missing collection name and releases the ref once',
    async ({ methodName, run }) => {
      const { repo, dataSource } = buildRepo(undefined)

      await expect(run(repo)).rejects.toThrow('No collection name provided')

      expect(repo.releaseDataSource).toHaveBeenCalledTimes(1)
      expect(dataSource[methodName]).not.toHaveBeenCalled()
    }
  )

  it.each(indexCases)(
    '$methodName releases the ref once on success',
    async ({ methodName, run }) => {
      const { repo, dataSource } = buildRepo('things')

      await run(repo)

      expect(dataSource[methodName]).toHaveBeenCalledTimes(1)
      expect(repo.releaseDataSource).toHaveBeenCalledTimes(1)
    }
  )
})
