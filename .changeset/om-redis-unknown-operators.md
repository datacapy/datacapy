---
'@datacapy/om': patch
---

Redis: a query using an unsupported operator (for example `$regex`), or a nested-object value such as `{ meta: { a: 1 } }`, now throws `Invalid query operator` instead of matching every document, including in updates and deletes. This is a behaviour change for existing users of the Redis datasource; the supported operators are listed in `docs/architecture.md`.
