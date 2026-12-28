import { SchemaBuilder as sb } from '@datacapy/schema'
import { Repo, RepoConfigInput } from './repo'
import { RepoIndexBuilder as repib } from './builder/index-builder'
import { DataSourceMemory } from 'data-source/memory'

const createdOptions = async (indexes: RepoConfigInput['indexes']) => {
  const repo = new Repo({
    name: 'event',
    schema: sb.schema('event').shape({
      name: sb.string(),
      startsAt: sb.date(),
      meta: sb.object({ seenAt: sb.date() }),
    }),
    indexes,
  })
  const dataSource = new DataSourceMemory({})
  const createIndex = jest.spyOn(dataSource, 'createIndex')
  repo.dataSource = dataSource
  await repo.createIndexes()
  return createIndex.mock.calls[0][2]
}

describe('Repo date index type', () => {
  it('gives a date field the timestamp hint', async () => {
    const options = await createdOptions({ i: repib.asc('startsAt') })
    expect(options.typeHint).toEqual({ startsAt: 'timestamp' })
  })

  it('finds a nested date field and leaves other fields alone', async () => {
    const options = await createdOptions({
      i: repib.asc('name').desc('meta.seenAt'),
    })
    expect(options.typeHint).toEqual({ 'meta.seenAt': 'timestamp' })
  })

  it('keeps explicit hints', async () => {
    const all = await createdOptions({
      i: repib.asc('startsAt').typeHint('date'),
    })
    expect(all.typeHint).toBe('date')

    const perField = await createdOptions({
      i: repib.asc('startsAt').desc('meta.seenAt').typeHint('date', 'startsAt'),
    })
    expect(perField.typeHint).toEqual({
      'startsAt': 'date',
      'meta.seenAt': 'timestamp',
    })
  })

  it('adds nothing when no indexed field is a date', async () => {
    const options = await createdOptions({ i: repib.asc('name') })
    expect(options).not.toHaveProperty('typeHint')
  })
})
