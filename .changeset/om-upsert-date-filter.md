---
'@datacapy/om': patch
---

Upsert: a `Date` value in the filter is now kept in the inserted document on MySQL and Redis. Previously it was dropped, so a re-run of the same upsert never matched the document it had inserted.
