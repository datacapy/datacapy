---
'@datacapy/om': patch
---

Fix MySQL queries that gave a `Date` as a field's value, such as `{ createdAt: date }`: the condition was silently dropped, so the query, update or delete applied to every row the other conditions matched. Use `{ $eq: date }` on earlier versions.
