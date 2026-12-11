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

`$like` is a MySQL-only operator. There is no `$elemMatch` in the portable set.

`repo.groupCount(fields, query)` and `repo.findGroup(fields, query)` are separate calls with their own
return shape: `{ _id, count }` rows and grouped rows. They group by top-level fields and take the same
filter as `find()`. They do not match inside nested arrays.

## `$regex`

A string operand is a literal substring: `{ name: { $regex: '^a.b' } }` matches names that contain the
text `^a.b`, so untrusted input can never inject regex syntax. Add `$options: 'i'` for a
case-insensitive match. Pass a `RegExp` to opt in to a real pattern: `{ name: { $regex: /^a.b/ } }`.
MySQL and MongoDB behave the same.

## Sorting

`sort` takes the same shape everywhere and orders numbers numerically and strings by their bytes. ISO
dates order chronologically, to the millisecond. On MySQL a sort reads the JSON value of the field and is
not served by an index. See [Datasources](datasources.md#mysql).

## Not portable

`$like` is MySQL only. `$elemMatch` and the other MongoDB-native operators work only on MongoDB.
Code that uses them is tied to that datasource.
