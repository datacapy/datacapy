# Architecture

## Core Concepts Overview

Datacapy provides an Object Document Mapping (ODM) framework for Node.js
applications, with support for SQL, document and key-value databases.

## Model Elements

The framework is built on three primary model elements:

### Schemas

Schemas define data structures and validation rules for your entities. They
specify:

- Field types and structure
- Validation rules
- Default values
- Type-casting behaviour

### Repositories

Repositories are responsible for persisting data:

- Data is saved and retrieved from databases via repositories
- Each repository has a schema that defines its data structure
- Repositories can define relations between each other (one-to-many,
  many-to-many, etc.)
- Handle query operations (find, findOne, insert, update, delete)

### Services

Services handle business logic and interactions:

- Use repositories to save and load entities
- Coordinate between multiple repositories
- Implement business rules and workflows
- Examples: checkout, authenticator, report-generator, email

## Object Document Mapping (ODM)

The ODM system provides:

- Population of documents into constructor instances
- Automatic population of document relations
- Efficient query optimisation

## Data Sources

Bundled datasources:

- MySQL
- MongoDB
- Redis
- An in-memory datasource (`type: 'memory'`), for tests and local development

### Redis queries

Redis stores documents as strings, so `DataSourceRedis` filters in memory. An
`_id` constraint reachable through `$and` fetches only those documents; any
other query scans the collection. Supported operators: `$eq`, `$ne`, `$gt`,
`$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$like`, `$not`, `$and` and
`$or`. Anything else, including `$regex` and a nested-object value such as
`{ meta: { a: 1 } }`, throws `Invalid query operator: <op>` rather than matching
every document, so an update or delete can never hit the whole collection by
accident.

Any other database works by implementing the `DataSource` interface
(`src/data-source/interface.ts`).

Additional features:

- Dynamic datasource resolution with DataSourceContext
- Multi-datasource support for complex architectures
- Connection pooling and registry management

See [DataSource Context](dynamic-datasource.md) for detailed information.

## Transactions

Every datasource (MySQL, MongoDB, Redis, memory) uses checkout/lease semantics:
`repo.transaction(context, fn)` checks out a dedicated transaction lease for the
duration of `fn`, rather than sharing transaction state on a cached datasource
instance. This means concurrent callers against the same registry-cached
datasource never clobber each other's transactions, and the registry will not
evict or close a pool/connection that still has an active lease
(`hasActiveLeases()`).

Each lease's shape follows its own driver's actual semantics rather than a
forced common base class: `MysqlTransactionLease` binds a dedicated
`PoolConnection`, `MongodbTransactionLease` binds a dedicated `ClientSession`,
`RedisTransactionLease` binds a dedicated pipeline, and `MemoryTransactionLease`
works on the parent's state with a snapshot for rollback. Across all of them DDL
(`drop`/`createIndex`/`dropIndex`/`dropIndexes`) delegates to the parent,
unscoped: DDL never participates in a transaction.

The memory datasource has no isolation between concurrent transactions: they
share working state, so the last commit or rollback wins. Its snapshot is
released on commit or rollback, and an open lease is closed when the parent
`close()` runs.

MongoDB transactions need a replica set (a single node is enough): on a
standalone `mongod` the first operation in a lease fails.

`transaction()` retries the whole of `fn` in a new transaction when MySQL
reports a deadlock (errno 1213) or lock wait timeout (1205): 3 attempts by
default, randomised backoff, each retry logged at warn. Tune with
`{ maxAttempts, backoffMs }` as the third argument; `maxAttempts: 1` turns it
off. Because `fn` can run more than once, keep non-database side effects (email,
files, events) outside it.

See the "Transactions" section in [DataSource Context](dynamic-datasource.md)
for the call pattern, and `src/repo/transaction-runner.ts`
(`RepoTransactionRunner`), `src/data-source/mysql/mysql-transaction-lease.ts`
(`MysqlTransactionLease`),
`src/data-source/mongodb/mongodb-transaction-lease.ts`
(`MongodbTransactionLease`), `src/data-source/redis/redis-transaction-lease.ts`
(`RedisTransactionLease`), and
`src/data-source/memory/memory-transaction-lease.ts` (`MemoryTransactionLease`)
for the implementation.

## Class Hierarchy

### Relation System

```
RelationAbstract (base)
  ├── RelationHasAbstract
  │   ├── RelationHasOne
  │   ├── RelationHasMany
  │   └── RelationHasManyCount
  └── RelationBelongsToAbstract
      ├── RelationBelongsToOne
      └── RelationBelongsToMany
```

## Core Files

### Relation System

- **[src/repo/populator/index.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/repo/populator/index.ts)** -
  Main orchestrator for populating relations
- **[src/repo/populator/relation/abstract.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/repo/populator/relation/abstract.ts)** -
  Base class with shared logic
- **[src/repo/populator/relation/has-abstract.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/repo/populator/relation/has-abstract.ts)** -
  Base for `hasOne`, `hasMany` relations
- **[src/repo/populator/relation/belongs-to-abstract.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/repo/populator/relation/belongs-to-abstract.ts)** -
  Base for `belongsToOne`, `belongsToMany` relations

### DataSource System

- **[src/data-source/context.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source/context.ts)** -
  DataSourceContext implementation
- **[src/data-source-manager.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source-manager.ts)** -
  Lookup registration and resolution
- **[src/model-manager.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/model-manager.ts)** -
  Public API delegation
- **[src/data-source/registry.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source/registry.ts)** -
  Connection pool management
- **[src/data-source/index.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source/index.ts)** -
  DataSourceLookup interface

## Next Steps

- [Relations](relations.md) - Learn about the relation system
- [Validation](validation.md) - Learn about data validation
- [DataSource Context](dynamic-datasource.md) - Learn about multi-datasource
  support
- [Update Operators](update-operators.md) - Supported `$set`, `$push`, `$pull`,
  and other update operators

## Design decisions

- **All joins are composite key joins.** Single keys go through the same path,
  so a change to relation logic must work for both.
- **Datasource contexts name their datasource.** There is no wildcard fallback,
  to prevent misrouting.
- **Each dynamic datasource registers its own lookup.**
