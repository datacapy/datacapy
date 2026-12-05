---
'@datacapy/om': patch
---

MySQL: an update with nothing to set no longer sends empty SQL from `updateMany`, or misaligns `bulkWrite` results with their operations.
