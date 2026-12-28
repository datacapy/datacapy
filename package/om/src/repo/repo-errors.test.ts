import { Repo } from './repo'
import { DataSourceMemory } from 'data-source/memory'

describe('Repo configuration errors', () => {
  it('says how to fix a repo that has no datasource', async () => {
    const repo = new Repo({ name: 'book' })

    await expect(repo.find()).rejects.toThrow(
      'No static datasource configured for repo: book. Register the repo with ModelManager and await init() before using it'
    )
  })

  it('names the repo and the property when the collection name is missing', async () => {
    const repo = new Repo({ name: 'book' })
    repo.config.collectionName = undefined
    repo.dataSource = new DataSourceMemory({})

    await expect(repo.count()).rejects.toThrow(
      'No collection name provided for repo: book. Set `name` or `collectionName` in its config'
    )
  })
})
