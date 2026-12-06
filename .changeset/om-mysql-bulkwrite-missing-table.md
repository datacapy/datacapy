---
'@datacapy/om': patch
---

MySQL: `bulkWrite` on a table that does not exist now returns the zero result when the batch has no insert, as `find`, `updateMany` and `deleteMany` do, instead of failing with a raw driver error. A batch with an insert still creates the table.
