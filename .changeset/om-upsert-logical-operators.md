---
'@datacapy/om': patch
---

MySQL and Redis: an upsert that inserts no longer stores `$or` or `$and` from the filter as fields of the new document.
