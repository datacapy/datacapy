# MySQL Indexes

## Generated Columns

MySQL stores documents as JSON in a `jdoc` column. Indexes on JSON fields are
created via STORED generated columns that extract the value at write time,
avoiding per-query JSON extraction overhead.

`createIndex` creates the generated column automatically if it doesn't exist:

```typescript
await repo.createIndex({ email: 1 }, { name: 'idx_email' })
// ALTER TABLE user ADD COLUMN gen_email VARCHAR(255) GENERATED ALWAYS AS (JSON_VALUE(jdoc, '$.email')) STORED
// CREATE INDEX idx_email ON user (gen_email ASC)
```

Generated column names follow the pattern `gen_<field>`, with dots replaced by
underscores for nested fields (`address.city` → `gen_address_city`).

### Type hints

`Repo.createIndexes` (which `init` calls) gives a field the schema types as
`Date` the `timestamp` hint when none is set, so dates compare as dates. It does
not see dates inside arrays or `$or`, and a direct `createIndex` call gets no
hint.

It never alters an existing column. A date index made without a hint by an
earlier version stays text, so old and new databases can differ: drop that index
and its `gen_` column to have it rebuilt.

Use `typeHint` to control the column type for non-string fields:

```typescript
await repo.createIndex({ age: 1 }, { typeHint: 'int' })
await repo.createIndex({ price: 1 }, { typeHint: 'decimal' })
await repo.createIndex({ createdAt: 1 }, { typeHint: 'datetime' })
```

| typeHint           | Column type     | Expression                                        |
| ------------------ | --------------- | ------------------------------------------------- |
| `string` (default) | `VARCHAR(255)`  | `JSON_VALUE(jdoc, '$.field')`                     |
| `int`              | `INT`           | `JSON_VALUE(jdoc, '$.field')`                     |
| `decimal`          | `DECIMAL(14,2)` | `JSON_VALUE(jdoc, '$.field')`                     |
| `date`             | `DATE`          | `STR_TO_DATE(LEFT(..., 10), '%Y-%m-%d')`          |
| `datetime`         | `DATETIME`      | `STR_TO_DATE(LEFT(..., 19), '%Y-%m-%dT%H:%i:%s')` |
| `timestamp`        | `TIMESTAMP(3)`  | `STR_TO_DATE(LEFT(..., 19), '%Y-%m-%dT%H:%i:%s')` |

Per-field type hints for multi-field indexes:

```typescript
await repo.createIndex(
  { createdAt: 1, status: 1 },
  { typeHint: { createdAt: 'datetime', status: 'string' } }
)
```

### Index builder (`repib`)

`repib` is the local alias for `RepoIndexBuilder`:
`import { RepoIndexBuilder as repib } from '@datacapy/om'`. The library exports
only the class.

Indexes declared in a repo's `indexes` config can use `repib` instead of the
`{ spec, options }` object. The key the builder is stored under is the index
name. A repo accepts builders directly; there is no `build()` call.

```typescript
indexes: {
  createdAt: repib.desc('createdAt').timestamp(),
  email: repib.asc('email').unique(),
  surveyPublished: repib.asc('surveyId').asc('publishedAt').timestamp('publishedAt'),
  ipFrom: repib.asc('ipFrom').typeHint(TYPE_HINT_BIGINT_UNSIGNED),
}
```

`asc`, `desc`, `text` and `geo2dsphere` add fields to the spec. `unique`,
`sparse`, `expireAfterSeconds` and `lowercase` set options. `typeHint(hint)`
applies to every field, `typeHint(hint, ...fields)` to the named fields only,
and `timestamp(...fields)` is the shorthand for `TYPE_HINT_TIMESTAMP`, which
Date fields need (see below).

### Pitfall: omitting `typeHint` on a Date field

Without a `typeHint`, a Date-typed field gets the default `string` hint: the
generated column is `VARCHAR`, populated via plain `JSON_VALUE` with no
`STR_TO_DATE` cast. Range queries (`$lte`, `$gte`, `$lt`, `$gt`) against it then
compare the ISO-8601 string _lexicographically_, not chronologically.

This is silently wrong rather than an error: for two timestamps on the same
calendar day, the byte at index 10 (`'T'` vs `' '`: the where-builder formats
query params as `'YYYY-MM-DD HH:mm:ss'`, not ISO) makes the stored value compare
as "greater" than it should, so `<=` queries can incorrectly exclude rows that
are actually due/expired until the calendar date rolls over. This exact bug
caused a production scheduler outage.

**Any index spec containing a Date-typed schema field must set
`typeHint: 'datetime'`/`'timestamp'` for that field**: there is no safe default
for dates.

## Case-Insensitive Search

### The problem

MySQL's `->>` JSON extraction returns values with `utf8mb4_bin` (binary)
collation. This makes `LIKE` comparisons case-sensitive, even though `LIKE` is
case-insensitive on regular table columns. A query like
`{ email: { $regex: 'john', $options: 'i' } }` will fall back to
`LOWER(jdoc->>'$.email') LIKE '%john%'`, which is correct, but applies `LOWER()`
to every row on every query.

### The solution: `lowercase: true`

Adding `lowercase: true` to `IndexOptions` creates a `gen_<field>_lower` column
storing `LOWER(value)`:

```typescript
await repo.createIndex(
  { email: 1 },
  { name: 'idx_email_lower', lowercase: true }
)
// ADD COLUMN gen_email_lower VARCHAR(255) GENERATED ALWAYS AS (LOWER(JSON_VALUE(jdoc, '$.email'))) STORED
// CREATE INDEX idx_email_lower ON user (gen_email_lower ASC)
```

Once the column exists, case-insensitive queries use it automatically: no code
changes needed at the query site:

```typescript
// Query unchanged:
repo.find({ email: { $regex: 'john', $options: 'i' } })

// Without gen_email_lower:  LOWER(jdoc->>'$.email') LIKE '%john%'  (full scan, LOWER() per row)
// With gen_email_lower:     `gen_email_lower` LIKE '%john%'        (indexed column, no runtime LOWER())
```

The same optimisation applies to `$like` and case-insensitive `RegExp` objects.

A string `$regex` operand is a **literal substring match**: regex syntax and the
LIKE wildcards `%` and `_` in it are matched literally, so user input is safe to
pass straight in. Pass a `RegExp` object for real regex semantics.

### Leading-wildcard limitation

`LIKE '%pattern%'` with a leading `%` cannot use a B-tree index regardless. The
`lowercase` generated column still helps by:

- Eliminating per-row JSON extraction
- Eliminating per-row `LOWER()` evaluation
- Enabling prefix searches (`LIKE 'pattern%'`) to use the index

For full substring search at scale, consider a FULLTEXT index on the generated
column.

### Operator behaviour summary

| Query operator                            | Generated column exists? | SQL emitted                         |
| ----------------------------------------- | ------------------------ | ----------------------------------- |
| `$regex` string + `$options: 'i'`         | Yes                      | `` `gen_field_lower` LIKE ? ``      |
| `$regex` string + `$options: 'i'`         | No                       | `LOWER(jdoc->>'$.field') LIKE ?`    |
| `$like`                                   | Yes                      | `` `gen_field_lower` LIKE ? ``      |
| `$like`                                   | No                       | `LOWER(jdoc->>'$.field') LIKE ?`    |
| `$regex` string, no options               | N/A                      | `jdoc->>'$.field' LIKE BINARY ?`    |
| `/regex/i` RegExp with special characters | N/A                      | `jdoc->>'$.field' REGEXP '(?i)...'` |
| `=`, `IN`, `!=`                           | N/A                      | unchanged (always case-sensitive)   |

### Example: user search

```typescript
// In repo setup / migration
await repo.createIndex(
  { email: 1 },
  { name: 'idx_email_lower', lowercase: true }
)
await repo.createIndex(
  { nameFirst: 1 },
  { name: 'idx_name_first_lower', lowercase: true }
)
await repo.createIndex(
  { nameLast: 1 },
  { name: 'idx_name_last_lower', lowercase: true }
)

// Query: no changes needed
repo.find({
  $or: [
    { email: { $regex: search, $options: 'i' } },
    { nameFirst: { $regex: search, $options: 'i' } },
    { nameLast: { $regex: search, $options: 'i' } },
  ],
})
// Emits: (`gen_email_lower` LIKE ? OR `gen_nameFirst_lower` LIKE ? OR `gen_nameLast_lower` LIKE ?)
```

## Sorting

A `sort` orders by the JSON value of the field, so numbers sort numerically,
strings by their bytes and ISO dates chronologically, down to the millisecond.
Such a sort reads the JSON and is not served by an index.

The exception is a promoted field whose column is `DATETIME(3)`: it holds
everything the JSON date does, so the sort uses it and an index can serve it.
Missing and `null` values tie there, whereas sorting the JSON puts missing
first. Date filters on such a column compare milliseconds.

A `date` column keeps the day and `int` and `decimal` round, so a sort never
uses them: it would tie documents the value can tell apart.

### Upgrading columns made by 2.0.4 and earlier

Those versions made `datetime` and `timestamp` columns that hold whole seconds
(`TIMESTAMP(3)` also rejects writes before 1970 or after January 2038).
`DataSourceMysql.upgradeDateColumns(tableName?)` redefines them in one table, or
in all of them, keeping their indexes, and returns how many it changed.

Each table is copied, and takes reads but no writes while it is. Run it only
once every process using the database, and any version you might roll back to,
reads `DATETIME(3)` columns: earlier ones cut date filters to whole seconds,
which then miss.
