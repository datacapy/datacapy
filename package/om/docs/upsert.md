# Upsert Operations

`upsertOne` and `upsertMany` atomically update matching documents or insert a
new document when no match is found.

## Methods

```typescript
repo.upsertOne(filter: QuerySelection, update: QueryUpdate): Promise<QueryPersistResultUpsert>
repo.upsertMany(filter: QuerySelection, update: QueryUpdate): Promise<QueryPersistResultUpsert>
```

Result shape:

```typescript
{
  count: number          // total documents affected
  upsertedCount: number  // 1 if a new document was inserted, 0 if existing was updated
  upsertedId?: any       // _id of the inserted document (upsertOne only)
}
```

## Supported update operators

| Operator       | Applied on update | Applied on insert |
| -------------- | ----------------- | ----------------- |
| `$set`         | yes               | yes               |
| `$setOnInsert` | **no**            | yes               |
| `$unset`       | yes               | N/A               |
| `$inc`         | yes               | N/A               |

## `$setOnInsert`

Fields under `$setOnInsert` are written only when the upsert results in a new
document. They are silently ignored on updates. Use this for fields that must
not be overwritten on subsequent upsert calls: typically `_id`, immutable
attributes, and `createdAt`.

**Example: currency rate cache**

```typescript
async upsertRate(currency: string, rate: number): Promise<FxRate> {
  const now = new Date()
  await this.upsertOne(
    { currency },
    {
      $set: { rate, fetchedAt: now, source: 'ecb' },
      $setOnInsert: { _id: genUniqueId(), baseCurrency: 'GBP', currency },
    },
  )
  return (await this.findOne({ currency })) as FxRate
}
```

On first call: inserts
`{ _id, baseCurrency, currency, rate, fetchedAt, source }`.  
On subsequent calls: updates only `{ rate, fetchedAt, source }`; `_id` and
`baseCurrency` are preserved.

## How the insert document is built

When no matching document is found, the insert document is assembled as:

```
{ ...equality fields from filter } + { ...$set } + { ...$setOnInsert }  (merged per path)
```

Equality fields from the filter (e.g. `{ currency: 'EUR' }`) are included so the
new document matches the filter. Strings, numbers, booleans, `null`, arrays and
`Date` values are kept. Operator objects (e.g. `{ amount: { $gt: 10 } }` or
`{ name: { $regex: /x/ } }`) and nested plain objects are skipped, as are
logical operators (`$or`, `$and`) and any conditions inside them.

A dotted key (`'meta.kind'`) in the filter, `$set` or `$setOnInsert` expands
into a nested document, as the matchers and the update path read it, so a re-run
of the same upsert matches the document it inserted. Sources merge per path, not
per top-level key: `{ 'a.b': 1 }` in the filter and `{ 'a.c': 2 }` in `$set`
give `{ a: { b: 1, c: 2 } }`. For the same path, `$setOnInsert` wins over
`$set`, which wins over the filter.

A scalar and a path under it (`a` and `a.b`) conflict and throw, and so does an
empty segment or `__proto__`, `constructor` or `prototype`. Documents already
stored with flat dotted keys are not migrated.

## Data-source behaviour

All four data sources expose identical semantics:

- **MySQL**: attempts `UPDATE ... WHERE <filter>` first; on 0 rows affected,
  falls back to `INSERT`. With nothing to set (only `$setOnInsert`), it looks
  for a match with a `SELECT` and inserts only if there is none
- **Redis**: scans in-memory docs for a match; on miss, calls `insertOne`
- **MongoDB**: delegates to the driver's native `{ upsert: true }` option
- **Memory**: updates matches in place; on miss builds the document with
  `UpsertFilter.insertDocument`, assigns `_id` and inserts it

`$setOnInsert` is handled correctly in all three: ignored in the UPDATE/patch
path, merged into the document on the INSERT path.
