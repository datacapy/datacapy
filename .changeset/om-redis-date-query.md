---
'@datacapy/om': patch
---

Redis: a `Date` in a query is now compared by time. A bare `Date` value no longer matches every document, and `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in` and `$nin` work against stored dates.
