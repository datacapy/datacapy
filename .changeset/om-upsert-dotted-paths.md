---
'@datacapy/om': patch
---

Upsert on MySQL and Redis: when nothing matches, dotted keys in the filter, `$set` and `$setOnInsert` now expand into a nested document and merge per path, as the matchers and the update path already read them. Previously they were stored as flat literal keys, so a re-run never matched. A scalar and a path under it, or an unsafe path segment, now throws. Documents already stored with flat dotted keys are not migrated.
