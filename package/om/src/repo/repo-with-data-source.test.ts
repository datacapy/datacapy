import { Repo } from './repo'

const buildRepo = () => {
  const dataSource: any = { isDynamic: () => true }
  const repo = new Repo({ name: 'thing' })
  repo.dataSource = dataSource
  jest.spyOn(repo, 'getDataSource').mockResolvedValue(dataSource)
  jest.spyOn(repo, 'releaseDataSource')
  return { repo, dataSource }
}

describe('Repo.withDataSource', () => {
  it('passes the datasource to the callback and releases it', async () => {
    const { repo, dataSource } = buildRepo()

    const result = await repo.withDataSource(undefined, async (given) => given)

    expect(result).toBe(dataSource)
    expect(repo.releaseDataSource).toHaveBeenCalledTimes(1)
  })

  it('releases when the callback throws', async () => {
    const { repo } = buildRepo()

    await expect(
      repo.withDataSource(undefined, async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')

    expect(repo.releaseDataSource).toHaveBeenCalledTimes(1)
  })
})
