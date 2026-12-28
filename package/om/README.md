# @datacapy/om

**Coding agents:** start with the [agent guide](docs/agent-guide.md).

Part of the [DataCapy monorepo](https://github.com/datacapy/datacapy).

Object Document Mapping (ODM) framework for Node.js, with support for SQL,
document and key-value databases. MySQL, MongoDB, Redis and a memory datasource
are bundled, and you can add your own datasource. Build your model from schemas,
repositories and services.

## Key Features

- **Model Elements** - Define your application with Schemas, Repositories, and
  Services
- **Relations** - Comprehensive relation system (hasOne, hasMany, belongsTo,
  etc.)
- **Validation** - Built-in and custom validators with type-casting
- **Field-Level Encryption** - Transparent at-rest encryption for sensitive
  schema fields
- **Multi-DataSource Support** - Dynamic datasource routing for multi-tenant
  architectures
- **Composite Keys** - Advanced multi-field relation matching
- **Query Optimisation** - Automatic query optimisation for efficient database
  operations

## What it is for

- **One API over several databases.** Write your services once and choose MySQL
  or MongoDB in config. The same queries return the same documents on both.
- **The right database for each kind of data.** Keep each kind of document in
  the backend that suits it, and query across them as one: a MySQL repo can
  relate to a MongoDB repo and populate it in one call.
- **Moving between document and relational stores.** Copy a collection from one
  backend to the other through the same repository API, in either direction,
  with ids and dates carried across.
- **Starting small.** Begin on one database, test against the in-memory
  datasource, and change database later without touching your services.

Each of these has a worked example in
[Use cases](https://github.com/datacapy/datacapy/blob/master/docs/use-cases.md),
and each is exercised by tests that run against real MySQL and MongoDB.

## Quick Start

### Define a Schema

```typescript
import { Schema, SchemaBuilder as sb, SchemaConstructor } from '@datacapy/om'

class SchemaUser extends Schema.from(
  sb.schema('user').shape({
    _id: sb.string(),
    name: sb.string().required(),
    email: sb.string().email(),
    age: sb.number(),
  })
) {}

// The model: fields are typed from the schema, so no separate `type User`
class User extends SchemaConstructor.from(SchemaUser) {}
```

To write an interface with type tags and generate this schema instead, see
[`@datacapy/codegen`](https://github.com/datacapy/datacapy/blob/master/package/codegen/README.md)
(set its `schemaModule` to `@datacapy/om` if that is where your code imports
`Schema` from).

### Create a Repository

```typescript
import { Repo, RepoRelationBuilder as relb } from '@datacapy/om'

class RepoUser extends Repo<User> {
  constructor() {
    super({
      name: 'user',
      schema: new SchemaUser(),
      relations: { posts: relb.hasMany('post').key('authorId') },
    })
  }
}
```

### Use in Services

```typescript
import { ModelManager, Service } from '@datacapy/om'

class ServiceUser extends Service {
  constructor() {
    super({ name: 'user' })
  }

  async register(name: string, email: string) {
    const users = this.getRepo<RepoUser>('user')

    // Find with relations
    const existing = await users.find({ email }, { populate: { posts: true } })
    if (existing.length > 0) return existing[0]

    await users.insertOne({ name, email, age: 30 })
  }
}

const modelManager = new ModelManager({
  dataSources: [{ name: 'db', type: 'memory', data: { user: [], post: [] } }],
  repos: [new RepoUser(), new RepoPost()],
  services: [new ServiceUser()],
})
await modelManager.init()
const users = modelManager.getService('user') as ServiceUser
await users.register('Alice', 'alice@example.com')
```

`RepoPost`, the datasource and the whole program are in
[examples/quick-start.ts](https://github.com/datacapy/datacapy/blob/master/package/om/examples/quick-start.ts).

## Core Concepts

### Model Elements

- **Schemas** - Define data structure and validation rules
- **Repositories** - Handle data persistence and queries
- **Services** - Implement business logic and coordinate repositories

### Relations

Support for common relation types:

- `hasOne` / `hasMany` - Parent has related children
- `belongsToOne` / `belongsToMany` - Child belongs to parent(s)
- `hasManyCount` - Count of related documents
- Embedded relations for nested data structures

See [Relations Documentation](docs/relations.md) for details.

### Validation

Built-in validators:

- `required`, `notNull`, `notEmpty`
- `length` (min/max for strings and arrays)
- `regex` pattern matching
- `email` format validation
- Custom validators

See [Validation Documentation](docs/validation.md) for details.

### Dynamic DataSource Resolution

Multi-tenant support with runtime datasource routing:

```typescript
import { DataSourceContext } from '@datacapy/om'

// Create context for routing
const context = DataSourceContext.fromDataSources({
  workspace: { lookupKey: workspaceId },
})

// Use context in queries
const surveys = await repo.find(query, { context })
```

See [DataSource Context Documentation](docs/dynamic-datasource.md) for details.

## Documentation

### Core Documentation

- [Architecture](docs/architecture.md) - System design and components
- [Relations](docs/relations.md) - Relation system overview
- [Validation](docs/validation.md) - Data validation and type-casting

### Advanced Features

- [Composite Keys](docs/composite-keys.md) - Multi-field relation matching
- [DataSource Context](docs/dynamic-datasource.md) - Multi-datasource support
- [Encryption](docs/encryption.md) - Field-level at-rest encryption
- [Performance](docs/performance.md) - Optimisation strategies
- [Upsert Operations](docs/upsert.md) - upsertOne, upsertMany, and $setOnInsert

### Development

- [Testing](docs/testing.md) - Testing guide and patterns
- [Debugging](docs/debugging.md) - Troubleshooting guide

## Multi-DataSource Configuration

### Register Lookup Implementation

```typescript
import { DataSourceLookup } from '@datacapy/om'

const workspaceLookup: DataSourceLookup = {
  async lookup(dataSourceName, lookupKey) {
    // Fetch workspace configuration
    const workspace = await db.workspaces.findOne({ _id: lookupKey })

    return {
      type: 'mongodb',
      config: {
        uri: workspace.databaseUri,
        database: workspace.databaseName,
      },
    }
  },
}

modelManager.setDataSourceLookup('workspace', workspaceLookup)
```

### Configure Repositories

```typescript
export class RepoSurvey extends Repo<Survey> {
  constructor() {
    super({
      name: 'survey',
      dataSource: 'workspace', // Dynamic routing
    })
  }
}
```

### Use in Services

```typescript
async getAll({ workspaceId }) {
  const context = DataSourceContext.fromDataSources({
    workspace: { lookupKey: workspaceId }
  })

  return await this.getRepo('survey').find({}, { context })
}
```

## Examples

### Cross-DataSource Relations

```typescript
const context = DataSourceContext.fromDataSources({
  workspace: { lookupKey: workspaceId },
  tenant: { lookupKey: tenantId },
})

await repoSurvey.findOne(surveyId, {
  context,
  populate: {
    tenant: true, // Automatically uses 'tenant' context
  },
})
```

### Composite Key Relations

```typescript
relations: {
  participant: relb
    .belongsToOne('surveyParticipant')
    .key('participantId')
    .keys({
      surveyId: 'surveyId',
      workspaceId: 'workspaceId',
    }),
}
```

## License

[BSD-3-Clause](https://github.com/datacapy/datacapy/blob/master/LICENSE)
