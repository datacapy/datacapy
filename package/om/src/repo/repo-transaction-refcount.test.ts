import { Repo } from './repo'
import { DataSourceContext } from 'data-source/context'

const buildRepo = () => {
  const lease: any = {
    find: jest.fn().mockResolvedValue([]),
    transactionCommit: jest.fn().mockResolvedValue(undefined),
    transactionRollback: jest.fn().mockResolvedValue(undefined),
  }
  const pool: any = {
    transactionStart: jest.fn().mockResolvedValue(lease),
  }
  const registry = { acquired: jest.fn(), release: jest.fn() }
  const repo = new Repo({ name: 'thing', dataSource: 'project' })
  repo.dataSource = { isDynamic: () => true } as any
  repo.setModelManager({
    getDataSourceDynamic: async () => {
      registry.acquired()
      return pool
    },
    dataSourceRegistry: registry,
  })
  const context = new DataSourceContext({ project: { lookupKey: 'p1' } })
  return { repo, registry, context }
}

describe('Repo registry refs inside a transaction', () => {
  it('releases only the ref the transaction itself acquired', async () => {
    const { repo, registry, context } = buildRepo()

    await repo.transaction(context, async (txContext) => {
      await repo.find({}, { context: txContext })
      expect(registry.release).not.toHaveBeenCalled()
    })

    expect(registry.acquired).toHaveBeenCalledTimes(1)
    expect(registry.release).toHaveBeenCalledTimes(1)
  })

  it('keeps acquire and release paired for a nested transaction', async () => {
    const { repo, registry, context } = buildRepo()

    await repo.transaction(context, async (txContext) => {
      const lease = txContext.getActiveDataSource('project') as any
      lease.transactionStart = jest.fn().mockResolvedValue(lease)
      await repo.transaction(txContext, async () => undefined)
      expect(registry.release).not.toHaveBeenCalled()
    })

    expect(registry.release).toHaveBeenCalledTimes(1)
  })
})
