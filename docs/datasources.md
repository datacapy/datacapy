# Datasources

| Datasource | How a document is stored                                                  |
| ---------- | ------------------------------------------------------------------------- |
| MongoDB    | Natively, as a document in a collection.                                  |
| MySQL      | As JSON in one column, with promoted fields as indexed generated columns. |
| Mock       | In memory, seeded with data. Serves reads; it does not keep writes.       |

The schema is enforced by the application on every datasource: DataCapy casts and validates before it
writes. "Document" does not mean "no schema".

## Choosing between MySQL and MongoDB

Both run the same repository code. These are tendencies seen when benchmarking the two through
DataCapy, so measure with your own documents and indexes before deciding.

| Workload                                             | Tended to be faster |
| ---------------------------------------------------- | ------------------- |
| Single-document updates, concurrent reads and writes | MySQL               |
| Transactions                                         | MySQL               |
| Bulk inserts and index builds                        | MongoDB             |
| Grouped counts, deep `skip` on large collections     | MongoDB             |
| Reads by `_id`, sorted and limited lists, counts     | About the same      |

Beyond speed:

- **Transaction retries.** `repo.transaction()` re-runs your function after a MySQL deadlock or lock
  wait timeout. It does not retry MongoDB's `TransientTransactionError`, so handle that yourself.
- **Indexing.** On MySQL, indexing a field adds a stored generated column, which costs writes and
  storage and alters an existing table. See [MySQL](#mysql).
- **Setup.** MongoDB transactions need a replica set, even with a single node.

## MySQL

Each repository is a table with a generated `_id` primary key and the document in a `JSON` column.
You promote a field you filter or sort on with `createIndex`, which adds a stored generated column and
an index:

```ts
await repo.createIndex({ email: 1 }, { name: 'idx_email' })
// ALTER TABLE user ADD COLUMN gen_email VARCHAR(255) GENERATED ALWAYS AS (JSON_VALUE(jdoc, '$.email')) STORED
// CREATE INDEX idx_email ON user (gen_email ASC)
```

- **Promoted fields use native-column plans.** A generated column with an index is a real indexed
  column, and the query translator emits its predicates against it.
- **Fields you have not promoted scan the JSON.** Without a generated column the translator extracts
  the value from the document for each row. Promote fields that you query at scale and check hot
  queries with `EXPLAIN`.
- **The costs are real.** Generated columns are stored, so each adds write cost and storage, and
  adding one to an existing table alters it.
- **Constraints:** DataCapy creates the primary key and any unique indexes you declare, not `NOT NULL`
  or foreign keys. Validation is in the application.
- **Transactions** use `repo.transaction()`, which holds one dedicated connection for the callback. See
  [Architecture](../package/om/docs/architecture.md#transactions).

Details and type hints for dates and numbers: [MySQL Indexes](../package/om/docs/mysql-indexes.md).

## Moving between datasources

The same repository code runs on each datasource, so what differs is worth knowing before you move
data.

- **`_id`.** You can use [`@datacapy/id`](../package/id/README.md) ids on both. When the schema
  declares `_id` as a string, `insertOne` fills a missing one with a 15-character id on any
  datasource. Without that, MongoDB gives the document an ObjectId and MySQL still gives it a
  `@datacapy/id`. Either way the insert result reports it, and an `_id` you supply is kept.
- **Types come from the schema.** MySQL keeps a document as JSON, so a `Date` is stored as an ISO
  string. Declare the field as a date in the schema and it is cast back to a `Date` on read, the same
  as on MongoDB. Without a schema, MySQL returns the string.
- **ObjectIds do not fit a MySQL `_id`.** The column holds up to 17 ASCII characters, and an
  ObjectId is 24. Re-encode them with `bsonIdToUniqueId` as you copy. See
  [Use cases](use-cases.md#move-data-between-backends).
