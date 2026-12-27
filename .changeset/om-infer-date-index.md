---
'@datacapy/om': minor
---

Indexes on fields the schema types as `Date` now get the `timestamp` type hint when none is set, so MySQL compares them as dates.

Existing columns are not altered. A date index created without a hint by an earlier version stays text, so old and new databases can differ: drop the index and its `gen_` column to have it rebuilt.
