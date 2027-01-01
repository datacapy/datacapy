import { Schema, SchemaBuilder as sb } from '@datacapy/schema'
import DataSourceMemory from 'data-source/memory'
import { ModelManager } from '../model-manager'
import { Repo } from './repo'

// Schema query validation runs first, and must not tidy a lossy condition away
describe('Repo query rejection', () => {
  const buildRepo = async () => {
    const modelManager = new ModelManager({
      defaultDataSource: 'db',
      repos: [
        new Repo({
          name: 'user',
          schema: new Schema(
            sb.schema().shape({
              _id: sb.string(),
              email: sb.string(),
              joinedAt: sb.date(),
            })
          ),
        } as never),
      ],
    } as never)
    modelManager.addDataSource(
      'db',
      new DataSourceMemory({ user: [{ _id: '1' }] })
    )
    await modelManager.init()
    return modelManager.getRepo('user')
  }

  it.each([
    ['a string field', { email: {} }],
    ['a date field', { joinedAt: {} }],
    ['a RegExp on a string field', { email: /x/ }],
    ['a logical list', { $or: [] }],
  ])('rejects %s for reads and deletes', async (_name, query) => {
    const repo = await buildRepo()
    await expect(repo.find(query)).rejects.toThrow()
    await expect(repo.deleteMany(query)).rejects.toThrow()
  })
})
