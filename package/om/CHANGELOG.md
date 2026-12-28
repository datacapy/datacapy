# @datacapy/om

## 3.0.0

### Major Changes

- 8675e80: The root export `tags` is now `tagsSchema`, with no alias.

  - Replace `import type { tags as t } from '@datacapy/schema'` (or `om`,
    `server`) with `import type { tagsSchema as t }`.
  - The tags are also flat exports of the new `@datacapy/schema/tags` subpath.
    Endpoint tags are likewise flat exports of `@datacapy/server/tags`.
  - `@datacapy/schema` now has an `exports` map covering the package root,
    `/tags`, `/dist/*` and `/package.json`. Other deep paths no longer resolve.

### Minor Changes

- 635b33a: Indexes on fields the schema types as `Date` now get the `timestamp`
  type hint when none is set, so MySQL compares them as dates.

  Existing columns are not altered. A date index created without a hint by an
  earlier version stays text, so old and new databases can differ: drop the
  index and its `gen_` column to have it rebuilt.

- 530f348: Replace the `mock` datasource with a stateful in-memory datasource,
  `DataSourceMemory` configured as `type: 'memory'`. Reads and writes now behave
  like the database contract, with query operators, sorting, projection,
  grouping, upsert operations, update operators, generated `_id` values, unique
  indexes, bounded write history and documents, cleanup on `close()`, and
  transaction leases. Duplicate-key errors now have one shape (`ER_DUP_ENTRY`,
  errno 1062) on every datasource. The old `DataSourceMock` and `type: 'mock'`
  config are removed; update imports and configs to `memory`.
- 635b33a: New repo option `unknownQueryKeys: 'error'` rejects queries, updates
  and deletes that filter on a top-level key the schema does not have. The
  default, `'warn'`, behaves as before.
- 635b33a: `Repo.withDataSource` is now public: it runs a callback with the
  datasource and always releases it.

### Patch Changes

- 635b33a: Add a guide for coding agents at `docs/agent-guide.md` in each
  package.
- 635b33a: Document the public API: `Repo`, `Service`, `ModelManager`, the index
  and relation builders and their traps.
- 635b33a: Correct documentation that described `required()` as rejecting
  `null`, named methods that do not exist, or installed a TypeScript version
  codegen cannot use.
- 635b33a: Keep doc comments in the published build, so editors and coding
  agents see them in the type declarations.
- 7ecf994: MySQL: a digit segment in a field path, such as `items.0.name`, now
  indexes an array, as it does in MongoDB. It used to be read as an object key,
  so on an array it matched nothing and writes were silently ignored.

  Queries and updates on such paths that did nothing before now take effect.
  Writing past the end of an array does nothing, `$unset` on an element leaves
  `null`, `$rename` through an array element fails, and a path may have at most
  4 such segments.

- 635b33a: Repo configuration errors now name the repo and say how to fix it.
- 635b33a: Fix the README and docs, which called `repo.insert`; the method is
  `insertOne`. The quick start is now a checked example.
- 635b33a: Fix repo calls inside a transaction releasing the transaction's own
  registry reference, which let a dynamic datasource be evicted while in use.
- 635b33a: Publish each package's `docs` and `CHANGELOG.md`, and make every link
  in them resolve from an installed package.
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [8675e80]
  - @datacapy/schema@3.0.0
  - @datacapy/id@0.1.2

## 2.1.0

### Minor Changes

- 0244916: MySQL: date fields are sorted and filtered to the millisecond, and an
  index can serve a date sort. `datetime` and `timestamp` index hints now create
  `DATETIME(3)` columns, which also accept dates outside the `TIMESTAMP` range.
  Run `DataSourceMysql.upgradeDateColumns()` to redefine existing columns, but
  only once nothing using the database is on 2.0.4 or earlier.
- f84f143: Breaking: every datasource now throws on a query that would silently
  lose a condition, such as `{ email: {} }`, a bare `RegExp` value (use
  `{ $regex: /x/ }`), `$options` without `$regex`, or an empty `$and`, `$or`,
  `$nor` or `$not`. MySQL could previously apply such a find, update or delete
  to every row. `{}` and no query still mean every row. See
  `docs/query-surface.md`.

### Patch Changes

- eb454ad: Fix MongoDB transactions: every operation on a transaction lease
  threw `collection.withSession is not a function`. The session is now passed in
  each driver call's options.
- dcbd54a: Fix MySQL queries that gave a `Date` as a field's value, such as
  `{ createdAt: date }`: the condition was silently dropped, so the query,
  update or delete applied to every row the other conditions matched. Use
  `{ $eq: date }` on earlier versions.
- Updated dependencies [15cf601]
  - @datacapy/schema@2.2.1

## 2.0.4

### Patch Changes

- 7a641ad: Make MySQL and MongoDB behave the same for the same query, found by
  running both against real databases.

  - MySQL: sorting by a number now sorts numerically. It used the text
    extraction of the field, so `{ price: -1 }` put 60 before 5 before 40. A
    sort now orders by the field's JSON value, and still keeps the millisecond
    order of dates. A promoted field's column is not used for sorting because
    its type can truncate the value.
  - MongoDB: a string `$regex` is now a literal substring, as it already was on
    MySQL and as `docs/query-surface.md` describes. A `RegExp` is still a real
    pattern, and `$options: 'i'` makes the literal case-insensitive. A string
    that relied on regex syntax must become a `RegExp`.
  - MySQL: a document inserted without an `_id` now gets one, the way the
    MongoDB driver adds an ObjectId. It is a 15-character `@datacapy/id` and is
    written onto the document. `insertOne`, `insertMany`, `bulkWrite` and the
    upsert methods now report the real `_id` of each new document, where they
    reported the meaningless `insertId` of a table with no auto-increment key.

  `@datacapy/om` now depends on `@datacapy/id`.

## 2.0.3

### Patch Changes

- d5d9819: MySQL: `bulkWrite` on a table that does not exist now returns the
  zero result when the batch has no insert, as `find`, `updateMany` and
  `deleteMany` do, instead of failing with a raw driver error. A batch with an
  insert still creates the table.
- 1ac665b: MySQL: concurrent queries on different tables no longer look up
  generated columns on each other's table, which could miss an index or name a
  column that does not exist.
- 101d379: MySQL: an update with nothing to set no longer sends empty SQL from
  `updateMany`, or misaligns `bulkWrite` results with their operations.
- f7b6d55: MySQL: an upsert with only `$setOnInsert` no longer inserts a
  duplicate when a matching document already exists.
- d067824: Redis: a `Date` in a query is now compared by time. A bare `Date`
  value no longer matches every document, and `$eq`, `$ne`, `$gt`, `$gte`,
  `$lt`, `$lte`, `$in` and `$nin` work against stored dates.
- 7ca97ea: Redis: `$or` and `$and` no longer cause the other keys in the same
  query to be ignored, which could match, update or delete unrelated documents.
- f68d7af: Redis: a query using an unsupported operator (for example `$regex`),
  or a nested-object value such as `{ meta: { a: 1 } }`, now throws
  `Invalid query operator` instead of matching every document, including in
  updates and deletes. This is a behaviour change for existing users of the
  Redis datasource; the supported operators are listed in
  `docs/architecture.md`.
- 7573007: Upsert: a `Date` value in the filter is now kept in the inserted
  document on MySQL and Redis. Previously it was dropped, so a re-run of the
  same upsert never matched the document it had inserted.
- e63ddd4: Upsert on MySQL and Redis: when nothing matches, dotted keys in the
  filter, `$set` and `$setOnInsert` now expand into a nested document and merge
  per path, as the matchers and the update path already read them. Previously
  they were stored as flat literal keys, so a re-run never matched. A scalar and
  a path under it, or an unsafe path segment, now throws. Documents already
  stored with flat dotted keys are not migrated.
- 452d0b0: MySQL and Redis: an upsert that inserts no longer stores `$or` or
  `$and` from the filter as fields of the new document.

## 2.0.2

### Patch Changes

- Updated dependencies [76ad074]
- Updated dependencies [2976ad6]
- Updated dependencies [76ad074]
- Updated dependencies [76ad074]
- Updated dependencies [76ad074]
- Updated dependencies [76ad074]
- Updated dependencies [37a51e8]
  - @datacapy/schema@2.2.0

## 2.0.1

### Patch Changes

- Updated dependencies [1e1f917]
- Updated dependencies [1e1f917]
- Updated dependencies [1e1f917]
- Updated dependencies [1e1f917]
- Updated dependencies [1e1f917]
  - @datacapy/schema@2.1.0

## 2.0.0

### Major Changes

- e83b25d: Remove the `sb`, `relb` and `repib` exports (and the default `sb`
  export). Import `SchemaBuilder`, `RepoRelationBuilder` and `RepoIndexBuilder`
  and alias them locally, e.g.
  `import { SchemaBuilder as sb } from '@datacapy/schema'`.

### Minor Changes

- c135f9e: `Repo.transaction()` now re-runs `fn` in a fresh transaction on a
  MySQL deadlock (errno 1213) or lock wait timeout (1205), up to 3 attempts by
  default. Pass `{ maxAttempts, backoffMs }` as a third argument to tune it;
  `maxAttempts: 1` disables retry. `fn` must be safe to re-run.

### Patch Changes

- a5df4fa: Package descriptions on npm now say what each package does.
- Updated dependencies [e83b25d]
- Updated dependencies [a5df4fa]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c3b6ea1]
- Updated dependencies [d6da426]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [c1164a8]
- Updated dependencies [21f850e]
  - @datacapy/schema@2.0.0

## 1.1.0

### Minor Changes

- 356f3cd: Add `repib` (index) and `relb` (relation) builders. A repo's
  `indexes` and `relations` config accepts them directly, with no trailing
  `.build()`; plain config objects still work.
  `repib.desc('createdAt').timestamp()` sets the `TYPE_HINT_TIMESTAMP` hint Date
  index fields need, and `relb.hasMany('repo')` etc. replace the free-form
  relation `type` string. `RepoIndexConfig` also declares the `name` override it
  already read at runtime.

### Patch Changes

- Updated dependencies [dd068d4]
  - @datacapy/schema@1.1.0

## 1.0.0

### Major Changes

- 7966276: Field decryption is now opt-in on reads. `find` and `findOne` return
  encrypted fields as ciphertext unless the query passes `decrypt: true` or the
  field is declared `.encrypt({ eager: true })`; `Repo.decrypt(docs)` decrypts
  documents read without it, and `decrypt: true` propagates to populated
  relations. Writes skip values that are already encrypted envelopes when the
  service implements the new optional `isEncrypted()`
  (`SchemaEncryptionServiceRsa` does), so a document read without decryption can
  be written back without being encrypted twice. Migrate by adding
  `decrypt: true` to reads that need plaintext.

### Minor Changes

- 3633ccc: Field encryption key rotation. `SchemaEncryptionServiceRsa` accepts
  several keys (`keys` and `activeKeyId`), stamps each value with a key id in a
  `v: 2` envelope and reads old envelopes as key `default`. `rewrap()` moves a
  value to the active key without producing plaintext (optional on
  `SchemaEncryptionService`), and `EncryptionReencryptor` re-wraps a whole repo
  in batches, and a run can be repeated or resumed safely.

### Patch Changes

- f9d3f02: `SchemaEncryptionServiceRsa` wraps and unwraps the AES key with
  WebCrypto RSA-OAEP instead of the synchronous
  `publicEncrypt`/`privateDecrypt`, so RSA runs on the libuv thread pool and no
  longer blocks the event loop. Envelopes are unchanged.

  <!-- cspell:ignore libuv OAEP -->

- Updated dependencies [3633ccc]
- Updated dependencies [7966276]
  - @datacapy/schema@1.0.0

## 0.3.0

### Minor Changes

- fe5ac90: Breaking: a string `$regex` operand is now a literal substring match
  instead of a regex. Regex syntax and the LIKE wildcards `%` and `_` in it are
  matched literally, so untrusted search text is safe to pass without escaping.
  Pass a `RegExp` object to opt in to real regex semantics.

### Patch Changes

- Updated dependencies [a3415b9]
  - @datacapy/schema@0.2.0

## 0.2.0

### Minor Changes

- b612078: Add `DataSourceRedis.duplicate(overrides?)`, which returns a new
  ioredis connection sharing the datasource options; `close()` quits all
  duplicates.

### Patch Changes

- e74dc02: Share the query context with relation population instead of
  deep-copying it. The context holds the transaction lease and its database
  connection, and copying it threw on Node 26, where socket properties are
  read-only, so any populate inside a transaction failed.
- b184196: Reject `__proto__`, `constructor` and `prototype` as path segments in
  `ObjectPathAccessor`, `SchemaIterator.mapField` and the Redis data source's
  nested update paths, closing the prototype-pollution code scanning alerts.
- Updated dependencies [b184196]
  - @datacapy/schema@0.1.1

## 0.1.0

Initial tracked release. Versions before this point were not maintained; this
baseline starts changelog tracking via
[Changesets](https://github.com/changesets/changesets).
