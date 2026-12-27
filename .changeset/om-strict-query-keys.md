---
'@datacapy/om': minor
---

New repo option `unknownQueryKeys: 'error'` rejects queries, updates and deletes that filter on a top-level key the schema does not have. The default, `'warn'`, behaves as before.
