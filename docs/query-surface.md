<!-- cspell:ignore elemMatch -->

# Query surface

Filters use MongoDB-style operators. This is the set that behaves the same on MySQL and MongoDB.
MongoDB also accepts its own native operators, but code that uses them is tied to that datasource.

| Group      | Operators                                                 |
| ---------- | --------------------------------------------------------- |
| Comparison | `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin` |
| Logical    | `$and`, `$or`, `$nor`, `$not`                             |
| Existence  | `$exists`, `$type`                                        |
| String     | `$regex` (with `$options`)                                |

`$like` is not in the portable set: MySQL and the memory datasource support it, MongoDB does not.
There is no `$elemMatch` in the portable set; MongoDB and the memory datasource accept it.

`repo.groupCount(fields, query)` and `repo.findGroup(fields, query)` are separate calls with their own
return shape: `{ _id, count }` rows and one matching document per distinct group, in first-seen order.
Missing fields group as `null`. They take the same filter as `find()`. They do not match inside nested
arrays.

## `$regex`

A string operand is a literal substring: `{ name: { $regex: '^a.b' } }` matches names that contain the
text `^a.b`, so untrusted input can never inject regex syntax. Add `$options: 'i'` for a
case-insensitive match. Pass a `RegExp` to opt in to a real pattern: `{ name: { $regex: /^a.b/ } }`.
MySQL and MongoDB behave the same.

## Rejected queries

A query that would silently lose a condition throws `Invalid query at "<path>"` on every datasource,
so a read, update or delete can never widen to every row. The error names the field path, never the
value. `{}` and no query still mean every row.

| Rejected                                                    | Write instead            |
| ----------------------------------------------------------- | ------------------------ |
| `{ f: {} }`, `{ f: new Map() }`, other objects with no keys | omit the condition       |
| `{ f: /x/ }`                                                | `{ f: { $regex: /x/ } }` |
| `{ f: { $options: 'i' } }` without `$regex`                 | add `$regex`             |
| `{ f: { $not: {} } }`, `{ $not: {} }`                       | omit the condition       |
| `$and`, `$or`, `$nor` empty, or with an empty member        | omit the key             |

A filter built from a list or from user input must leave the key out when there is nothing to add.

## Sorting

`sort` takes the same shape everywhere and orders numbers numerically and strings by their bytes. ISO
dates order chronologically, to the millisecond. On MySQL a sort reads the JSON value of the field and is
not served by an index, unless the field has a millisecond date column, as an indexed date does. See
[MySQL Indexes](../package/om/docs/mysql-indexes.md).

## Not portable

`$like` works on MySQL and the memory datasource, not MongoDB. `$elemMatch` works on MongoDB and
the memory datasource. Code that uses them is tied to those datasources.
