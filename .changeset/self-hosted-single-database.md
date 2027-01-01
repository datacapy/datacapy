---
'@datacapy/om': minor
'@datacapy/migrate': minor
---

Add explicit `defaultDataSource` and one-hop `dataSourceAliases` bindings to `ModelManager` and fail init on an unknown datasource role instead of silently falling back to the first static datasource. Add `streams` to `MigrationManager` so several logical patch streams can share one meta table with `(stream, version)` uniqueness, legacy stream table import, and stream-scoped version reads.
