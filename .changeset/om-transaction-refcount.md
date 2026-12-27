---
'@datacapy/om': patch
---

Fix repo calls inside a transaction releasing the transaction's own registry reference, which let a dynamic datasource be evicted while in use.
