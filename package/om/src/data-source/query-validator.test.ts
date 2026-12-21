import { QueryValidator } from 'data-source/query-validator'
import { BAD_QUERIES } from '../test-utils/badQueries'
import type { QuerySelection } from './interface'

describe('QueryValidator', () => {
  const validator = new QueryValidator()

  it.each(BAD_QUERIES)('rejects %s', (_name, query) => {
    expect(() => validator.assertValid(query)).toThrow('Invalid query')
  })

  it.each<[string, unknown]>([
    ['a $not that is not an object', { age: { $not: 5 } }],
    ['a RegExp $not', { name: { $not: /x/ } }],
    ['a $and that is not an array', { $and: { a: 1 } }],
    ['a member that is not an object', { $or: [undefined] }],
    ['a RegExp as the query', /x/],
    ['a Map as the query', new Map([['a', 1]])],
  ])('rejects %s', (_name, query) => {
    expect(() => validator.assertValid(query as QuerySelection)).toThrow(
      'Invalid query'
    )
  })

  it.each<[string, QuerySelection | undefined]>([
    ['no query', undefined],
    ['an empty query', {}],
    ['a Date', { at: new Date(0) }],
    ['null', { at: null }],
    ['an array', { tags: [] }],
    ['an empty $eq operand', { meta: { $eq: {} } }],
    ['an empty $in', { _id: { $in: [] } }],
    ['a RegExp $regex', { name: { $regex: /x/ } }],
    ['$regex with $options', { name: { $regex: 'x', $options: 'i' } }],
    ['a field $not', { age: { $not: { $gt: 1 } } }],
    ['a top-level $not', { $not: { a: 1 } }],
    ['nested logical operators', { $or: [{ $and: [{ a: 1 }] }, { b: 2 }] }],
  ])('allows %s', (_name, query) => {
    expect(() => validator.assertValid(query)).not.toThrow()
  })

  it('names the field path and never the value', () => {
    expect(() =>
      validator.assertValid({ $or: [{ _id: '1' }, { email: /secret/ }] })
    ).toThrow('Invalid query at "$or.1.email"')
    expect(() => validator.assertValid({ email: /secret/ })).not.toThrow(
      /secret/
    )
  })

  it('does not change the query', () => {
    const query = { $and: [{ name: { $regex: 'x', $options: 'i' } }] }
    const copy = structuredClone(query)
    validator.assertValid(query)
    expect(query).toEqual(copy)
  })
})
