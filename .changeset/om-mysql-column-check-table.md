---
'@datacapy/om': patch
---

MySQL: concurrent queries on different tables no longer look up generated columns on each other's table, which could miss an index or name a column that does not exist.
