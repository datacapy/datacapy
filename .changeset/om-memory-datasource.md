---
'@datacapy/om': minor
---

Replace the `mock` datasource with a stateful in-memory datasource, `DataSourceMemory` configured as `type: 'memory'`. Reads and writes now behave like the database contract, with query operators, sorting, projection, grouping, upsert operations, update operators, generated `_id` values, unique indexes, bounded write history and documents, cleanup on `close()`, and transaction leases. Duplicate-key errors now have one shape (`ER_DUP_ENTRY`, errno 1062) on every datasource. The old `DataSourceMock` and `type: 'mock'` config are removed; update imports and configs to `memory`.
