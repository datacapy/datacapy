---
'@datacapy/om': minor
---

MySQL: date fields are sorted and filtered to the millisecond, and an index can serve a date sort. `datetime` and `timestamp` index hints now create `DATETIME(3)` columns, which also accept dates outside the `TIMESTAMP` range. Run `DataSourceMysql.upgradeDateColumns()` to redefine existing columns, but only once nothing using the database is on 2.0.4 or earlier.
