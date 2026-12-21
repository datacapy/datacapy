---
'@datacapy/om': minor
---

Breaking: every datasource now throws on a query that would silently lose a condition, such as `{ email: {} }`, a bare `RegExp` value (use `{ $regex: /x/ }`), `$options` without `$regex`, or an empty `$and`, `$or`, `$nor` or `$not`. MySQL could previously apply such a find, update or delete to every row. `{}` and no query still mean every row. See `docs/query-surface.md`.
