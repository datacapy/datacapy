---
'@datacapy/om': patch
---

MySQL: sort and filter on a `DATETIME(3)` generated column, to the millisecond, when a field has one, so an index can serve the sort. `createIndex` still makes whole-second columns.
