---
'@datacapy/om': patch
---

Redis: a query using an unsupported operator (for example `$regex`) now throws `Invalid query operator` instead of matching every document, including in updates and deletes.
