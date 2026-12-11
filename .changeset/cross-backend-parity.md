---
'@datacapy/om': patch
---

Make MySQL and MongoDB behave the same for the same query, found by running both against real databases.

- MySQL: sorting by a number now sorts numerically. It used the text extraction of the field, so
  `{ price: -1 }` put 60 before 5 before 40. A sort now orders by the field's JSON value, and still
  keeps the millisecond order of dates. A promoted field's column is not used for sorting because its
  type can truncate the value.
- MongoDB: a string `$regex` is now a literal substring, as it already was on MySQL and as
  `docs/query-surface.md` describes. A `RegExp` is still a real pattern, and `$options: 'i'` makes the
  literal case-insensitive. A string that relied on regex syntax must become a `RegExp`.
- MySQL: a document inserted without an `_id` now gets one, the way the MongoDB driver adds an
  ObjectId. It is a 15-character `@datacapy/id` and is written onto the document. `insertOne`,
  `insertMany`, `bulkWrite` and the upsert methods now report the real `_id` of each new document, where they
  reported the meaningless `insertId` of a table with no auto-increment key.

`@datacapy/om` now depends on `@datacapy/id`.
