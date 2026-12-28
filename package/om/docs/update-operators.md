# Update Operators

## Supported Operators

| Operator       | Description                                               |
| -------------- | --------------------------------------------------------- |
| `$set`         | Set one or more fields to given values                    |
| `$setOnInsert` | Set fields only when inserting (upsert)                   |
| `$unset`       | Remove one or more fields                                 |
| `$inc`         | Increment a numeric field                                 |
| `$push`        | Append a value to an array field                          |
| `$addToSet`    | Append a value only if not already present                |
| `$pop`         | Remove the first (`-1`) or last (`1`) element of an array |
| `$pull`        | Remove all elements equal to a scalar value               |
| `$pullAll`     | Remove all occurrences of each value in a list            |

## Usage Examples

```typescript
// $push: append one tag
await repo.updateOne({ id }, { $push: { tags: 'draft' } })

// $push $each: append multiple at once
await repo.updateOne(
  { id },
  { $push: { tags: { $each: ['draft', 'review'] } } }
)

// $addToSet: add role only if missing
await repo.updateOne({ id }, { $addToSet: { roles: 'editor' } })

// $pop: remove last element
await repo.updateOne({ id }, { $pop: { history: 1 } })

// $pop: remove first element
await repo.updateOne({ id }, { $pop: { history: -1 } })

// $pull: remove all elements equal to a value
await repo.updateOne({ id }, { $pull: { tags: 'obsolete' } })

// $pullAll: remove several values at once
await repo.updateOne({ id }, { $pullAll: { tags: ['obsolete', 'wip'] } })
```

## Array Indexes

As in MongoDB, a path segment made only of digits (`items.0.name`) is an array
index when its parent is an array, and an object key otherwise. This applies to
the operators above, filters and sorts. It differs from MongoDB in these ways:

- **Writing past the end of an array does nothing.** MongoDB pads the array with
  nulls.
- A path may have at most 4 digit segments after the first.
- Indexes and generated columns on array elements are not supported.
- A name after an array (`items.name`) does not match across its elements.

`$unset` on an element (`tags.0`) leaves `null` in its place. `$rename` out of
or into an array element fails, and the error quotes
`cannot $rename through an array`.

## MySQL Version Requirement

`$pull` and `$pullAll` use `JSON_TABLE` and `MEMBER OF`, which require **MySQL
8.0+**. The other array operators (`$push`, `$addToSet`, `$pop`) work on MySQL
5.7+.

## Limitations

- **`$pull` only supports scalar matching.** Predicate-style pulls (e.g.
  `{ $pull: { items: { status: 'inactive' } } }`) throw an error. Use
  application-level filtering and `$set` to replace the array instead.
- **`$pop` on an empty array** is a no-op (the document is left unchanged).
- **`$addToSet` with `$each`** checks each candidate independently: each missing
  element is appended in order.

## Implementation

`buildSetClause()` in
[`src/data-source/mysql/mysql-sql-builder.ts`](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source/mysql/mysql-sql-builder.ts)
looks up a handler for each operator. The handlers and their registry are in
[`src/data-source/mysql/mysql-update-operators/`](https://github.com/datacapy/datacapy/tree/master/package/om/src/data-source/mysql/mysql-update-operators).
Tests live in
[`src/data-source/mysql/mysql-sql-builder/update.test.ts`](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source/mysql/mysql-sql-builder/update.test.ts).

## Memory datasource

`DataSourceMemory` supports all the operators above, plus `$mul`, `$min`, `$max`
and `$rename`. `$setOnInsert` applies to the insert path of an upsert and is
ignored on updates, matching the other datasources.
