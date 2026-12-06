// cspell:ignore myprop
import { UpsertFilter } from './upsert-filter'

describe('UpsertFilter.insertDocument', () => {
  it('inserts keys without a dot exactly as before', () => {
    expect(
      UpsertFilter.insertDocument({ key: 'a' }, { $set: { n: 1 } })
    ).toEqual({ key: 'a', n: 1 })
  })

  it('expands a dotted filter key into a nested document', () => {
    expect(
      UpsertFilter.insertDocument({ 'key': 'a', 'myprop.exact': 'sub' }, {})
    ).toEqual({ key: 'a', myprop: { exact: 'sub' } })
  })

  it('expands dotted $set and $setOnInsert keys', () => {
    expect(
      UpsertFilter.insertDocument(
        {},
        { $set: { 'stats.count': 1 }, $setOnInsert: { 'meta.by': 'x' } }
      )
    ).toEqual({ stats: { count: 1 }, meta: { by: 'x' } })
  })

  it('merges paths under one parent from all three sources', () => {
    expect(
      UpsertFilter.insertDocument(
        { 'a.b': 1 },
        { $set: { 'a.c': 2 }, $setOnInsert: { 'a.d': 3 } }
      )
    ).toEqual({ a: { b: 1, c: 2, d: 3 } })
  })

  it('lets a later source win per path', () => {
    expect(
      UpsertFilter.insertDocument(
        { 'a.b': 1, 'k': 1 },
        { $set: { 'a.b': 2, 'k': 2 }, $setOnInsert: { 'a.b': 3 } }
      )
    ).toEqual({ a: { b: 3 }, k: 2 })
  })

  it('still skips $ keys, operator objects and patterns from the filter', () => {
    expect(
      UpsertFilter.insertDocument(
        { '$or': [{ x: 1 }], 'n': { $gt: 1 }, 'name': /x/, 'a.b': 1 },
        {}
      )
    ).toEqual({ a: { b: 1 } })
  })

  it('throws when a scalar and a path under it conflict', () => {
    expect(() =>
      UpsertFilter.insertDocument({ a: 1 }, { $set: { 'a.b': 2 } })
    ).toThrow(/conflict/i)
    expect(() =>
      UpsertFilter.insertDocument({ 'a.b': 2 }, { $setOnInsert: { a: 1 } })
    ).toThrow(/conflict/i)
  })

  it.each([
    '__proto__.x',
    'a.constructor.x',
    'a.prototype',
    'a..b',
    '.a',
    'a.',
  ])('rejects the path %s', (path) => {
    expect(() =>
      UpsertFilter.insertDocument({}, { $set: { [path]: 1 } })
    ).toThrow(/path/i)
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })
})
