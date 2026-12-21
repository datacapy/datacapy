import { DataSourceInterface, QuerySelection } from '../data-source/interface'

// Queries that would lose a condition. Every datasource must reject all of them
export const BAD_QUERIES: Array<[string, QuerySelection]> = [
  ['an empty object value', { email: {} }],
  ['a bare RegExp value', { email: /x/ }],
  ['a Map value', { email: new Map() }],
  ['a Set value', { email: new Set() }],
  ['$options without $regex', { email: { $options: 'i' } }],
  ['an empty field $not', { email: { $not: {} } }],
  ['an empty $and', { $and: [] }],
  ['an empty $or', { $or: [] }],
  ['an empty $nor', { $nor: [] }],
  ['an empty $or member', { $or: [{ _id: '1' }, {}] }],
  ['a nested bad value', { $and: [{ email: {} }] }],
  ['an empty top-level $not', { $not: {} }],
]

type QueryCall = (
  dataSource: DataSourceInterface,
  query: QuerySelection
) => Promise<unknown>

const UPDATE = { $set: { name: 'x' } }

// Every method that takes a query
export const QUERY_CALLS: Array<[string, QueryCall]> = [
  ['find', (d, q) => d.find('users', q)],
  ['findOne', (d, q) => d.findOne('users', q)],
  ['findGroup', (d, q) => d.findGroup('users', ['name'], q)],
  ['count', (d, q) => d.count('users', q)],
  ['groupCount', (d, q) => d.groupCount('users', ['name'], q)],
  ['updateOne', (d, q) => d.updateOne('users', q, UPDATE, {})],
  ['updateMany', (d, q) => d.updateMany('users', q, UPDATE)],
  ['upsertOne', (d, q) => d.upsertOne('users', q, UPDATE)],
  ['upsertMany', (d, q) => d.upsertMany('users', q, UPDATE)],
  ['deleteOne', (d, q) => d.deleteOne('users', q)],
  ['deleteMany', (d, q) => d.deleteMany('users', q)],
  [
    'bulkWrite',
    (d, q) => d.bulkWrite('users', [{ deleteMany: { filter: q } }]),
  ],
]
