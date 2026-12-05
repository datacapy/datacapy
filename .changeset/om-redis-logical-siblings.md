---
'@datacapy/om': patch
---

Redis: `$or` and `$and` no longer cause the other keys in the same query to be ignored, which could match, update or delete unrelated documents.
