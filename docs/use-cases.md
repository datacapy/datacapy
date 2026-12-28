# Use cases

DataCapy keeps your services and queries independent of where the documents are stored. These are
the things that buys you. Each one is covered by a test that runs against a real MySQL and a real
MongoDB: `pnpm --filter @datacapy/om test:integration` (needs Docker).

## One API over several databases

A repository names a datasource in config, and your code never mentions the database. The portable
[query surface](query-surface.md) returns the same documents on MySQL and MongoDB, so changing the
datasource does not change a query.

```ts
// Same repo, same query. Only the datasource named in config differs.
const cheap = await repo.find({ price: { $lt: 20 } }, { sort: { price: 1 }, limit: 10 })
```

Good for starting on one database and moving to another, for running MySQL in production and the
in-memory datasource in tests, and for keeping an application free of driver code.

## The right database for each kind of data

Put each kind of document where it belongs and query across them as if they were one store. A repo
on MySQL can relate to a repo on MongoDB, and a populate loads both in one call.

```ts
new Repo<Customer>({
  name: 'customer',
  dataSource: 'sql', // MySQL
  relations: { orders: relb.hasMany('order').pkey('_id').key('customerId') },
})

new Repo<Order>({
  name: 'order',
  dataSource: 'docs', // MongoDB
  relations: { customer: relb.belongsToOne('customer').key('customerId') },
})

const ada = await customers.findOne({ name: 'Ada' }, { populate: { orders: true } })
```

Each relation is resolved by a query to the other repo's own datasource, so there is no join across
databases and no distributed transaction. A write to two datasources is two writes.

## Move data between backends

Moving a collection is a read from one repo and an insert into another, because both speak the same
API. Page through the source in `_id` order and `insertMany` the pages into the target.

```ts
const pageSize = 500
let copied = 0
for (;;) {
  const page = await source.find({}, { sort: { _id: 1 }, skip: copied, limit: pageSize })
  if (page.length === 0) break
  await target.insertMany(page)
  copied += page.length
}
```

This works in both directions. Two things to arrange:

- **Declare a schema** so a `Date` and other non-JSON types come back as themselves from MySQL. See
  [Datasources](datasources.md#moving-between-datasources).
- **Re-encode MongoDB ObjectIds** when the target is MySQL. A 24-character ObjectId does not fit a
  MySQL `_id`, so convert it, and every field that refers to one, with `bsonIdToUniqueId`. The
  conversion is lossless, and `uniqueIdToBsonId` reverses it.

```ts
import { bsonIdToUniqueId } from '@datacapy/id'

const toId = (value: unknown) => bsonIdToUniqueId(String(value))
await target.insertOne({ ...doc, _id: toId(doc._id), ownerId: toId(doc.ownerId) })
```

## Test without a database

Seed the in-memory datasource and run a service against it. See
[Try it with no database](try-without-database.md).
