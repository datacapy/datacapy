<!-- cspell:ignore elemMatch -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="asset/datacapy-logo/datacapy-logo-full-dark.png">
    <img src="asset/datacapy-logo/datacapy-logo-full.png" alt="DataCapy logo: a capybara's head beside the name" width="420">
  </picture>
</p>

# DataCapy

**Describe your data once. Get validated, typed storage and a secure REST API, on MySQL or MongoDB.**

[![npm: om](https://img.shields.io/npm/v/@datacapy/om?label=%40datacapy%2Fom)](https://www.npmjs.com/package/@datacapy/om)
[![npm: server](https://img.shields.io/npm/v/@datacapy/server?label=%40datacapy%2Fserver)](https://www.npmjs.com/package/@datacapy/server)
[![npm: schema](https://img.shields.io/npm/v/@datacapy/schema?label=%40datacapy%2Fschema)](https://www.npmjs.com/package/@datacapy/schema)
[![Licence: BSD 3-Clause](https://img.shields.io/badge/licence-BSD--3--Clause-blue)](LICENSE)

A Node.js backend usually describes the same document four times: a TypeScript type, a validator, a
database mapping and a route config, kept in step by hand. DataCapy is a document-first TypeScript
framework that derives all four from one class and a few tags. Datasource and HTTP adaptors keep your
services independent of the database and the server, so you can change either without rewriting
them. MySQL and MongoDB, and Express and Hono, are supported today.

You model documents, as a constructor class and its schema, and each [datasource](docs/datasources.md)
maps them onto its own storage: MongoDB stores them natively, and MySQL stores them as JSON with the
fields you query promoted to indexed columns. The schema is enforced by the application on every
datasource.

## A taste

```ts
// Note.ts
import { SchemaConstructor } from '@datacapy/schema'
import type { tags as t } from '@datacapy/schema'

/** @schema note */
export class Note extends SchemaConstructor<Note> {
  _id?: string
  text!: string & t.Trim & t.MinLength<1> & t.MaxLength<280>
  status!: ('draft' | 'published') & t.Required & t.Default<'draft'>
}
```

```ts
// server.ts (the rest of this file is in Getting started)
import { Repo, Service, ServerErrorNotFound } from '@datacapy/server'
import type { tagsEndpoint as e } from '@datacapy/server'

class RepoNote extends Repo<Note> {
  constructor() {
    super({ name: 'note', dataSource: 'db' })
  }
}

/** @endpoints note */
class ServiceNote extends Service {
  constructor() {
    super({ name: 'note' })
  }

  /**
   * @route get /:id
   * @acl authed
   */
  async get({ id }: { id: string & e.Param }) {
    const note = await this.getRepo<RepoNote>('note').findOne({ _id: id })
    if (!note) throw new ServerErrorNotFound({ message: 'No such note' })
    return note
  }
}
```

Type tags on the class carry the validation rules, and `@endpoints`, `@route` and `@acl` on the
service say what is exposed, at which path and for which role. `datacapy-gen` writes the schema and
the endpoint config from them. The result:

```
GET /api/note/n1   (no credentials)   401 {"name":"ServerErrorUnauthorized"}
GET /api/note/n1   (signed in)        200 {"_id":"n1","text":"Hello","status":"published"}
GET /api/note/n9   (signed in)        404 {"message":"No such note","name":"ServerErrorNotFound"}
```

The full working version, with every file, the generate step and the server to run, is
[Getting started](docs/getting-started.md). To run it without a database, see
[Try it with no database](docs/try-without-database.md).

## What you get

- **One class, one schema.** A tagged TypeScript class generates the schema that validates on the
  server and in the browser. A build-time check fails if the two drift apart.
- **Deny by default.** Nothing is reachable until you declare an endpoint. Each request is cast,
  validated and access-checked before your code runs, and typed errors map to HTTP statuses.
- **One query language.** The same MongoDB-style filters, sorts and updates run on MySQL and MongoDB.
  See the [query surface](docs/query-surface.md) for the portable operators.
- **Typed documents and relations.** Repositories return instances of your classes, methods included.
  Relations load in one call and can span datasources.
- **Easy to test.** Seed an in-memory datasource and run a service without a database.

## What it is for

- **One API over several databases.** Write your services once and choose MySQL or MongoDB in config.
  The same queries return the same documents on both.
- **The right database for each kind of data.** Keep each kind of document in the backend that suits
  it, and query across them as one: a MySQL repo can relate to a MongoDB repo and populate it in one
  call.
- **Moving between document and relational stores.** Copy a collection from one backend to the other
  through the same repository API, in either direction, with ids and dates carried across.
- **Starting small.** Begin on one database, test against the in-memory datasource, and change
  database later without touching your services.

Each of these has a worked example in [Use cases](docs/use-cases.md), and each is exercised by tests
that run against real MySQL and MongoDB.

## Install

```bash
pnpm add @datacapy/server @datacapy/schema express
pnpm add -D @datacapy/codegen tsx typescript @types/express @types/node
```

Express is an optional peer dependency of `@datacapy/server`, so install it yourself (or use Hono, see
[HTTP adaptors](package/server/docs/http-adaptor.md)). Add the driver for your database (`mysql2` or
`mongodb`) to your own project.

## Start where you are

Every layer is its own package, so you can adopt the whole stack or just the part you need.

| Package                                          | Use it when you want to                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| [`@datacapy/om`](package/om/README.md)           | Store and query data through repositories, with relations, encryption and datasources |
| [`@datacapy/server`](package/server/README.md)   | Expose services as REST endpoints with request validation and access control          |
| [`@datacapy/schema`](package/schema/README.md)   | Define, cast, filter and validate data once, in Node and the browser                  |
| [`@datacapy/codegen`](package/codegen/README.md) | Generate schemas and endpoint configs from tagged classes                             |
| [`@datacapy/migrate`](package/migrate/README.md) | Change a database over time with versioned patches and a dry-run mode                 |
| [`@datacapy/id`](package/id/README.md)           | Generate short, time-ordered Base62 IDs (15 characters)                               |

## Status

`@datacapy/om`, `@datacapy/server` and `@datacapy/schema` are at 2.x and follow semver.
`@datacapy/codegen`, `@datacapy/migrate` and `@datacapy/id` are 0.x: a breaking change there is a
minor release. Every change is recorded in each package's `CHANGELOG.md`.

## Documentation

- [Getting started](docs/getting-started.md): one example through every layer
- [Datasources](docs/datasources.md): MongoDB, MySQL and the mock, how MySQL maps documents, and what
  differs when you move between them
- [Use cases](docs/use-cases.md): one API over several databases, mixed backends and moving data
- [Query surface](docs/query-surface.md): supported operators and grouping
- [Try it with no database](docs/try-without-database.md)
- [Guides](docs/guides.md): per-package deep dives
- [Developing DataCapy](docs/development.md) and [Releasing](docs/releasing.md)
- [Workspace install](docs/workspace-install.md): use a git checkout instead of npm

## License

[BSD 3-Clause](LICENSE)
