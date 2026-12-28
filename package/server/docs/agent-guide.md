<!-- cspell:ignore authorcreate -->

# Guide for coding agents: @datacapy/server

A complete server: two related documents, one endpoint, one access rule. Data
models follow the
[om guide](https://github.com/datacapy/datacapy/blob/master/package/om/docs/agent-guide.md).

```ts
import { SchemaBuilder as sb, type Infer } from '@datacapy/schema'
import {
  Server,
  ServerAclRoleAssessor,
  Repo,
  Service,
  ServerErrorNotFound,
  RepoRelationBuilder as relb,
  RepoIndexBuilder as repib,
  type ServerApiConfig,
} from '@datacapy/server'

const schemaAuthor = sb.schema('author').shape({
  _id: sb.string().required(),
  name: sb.string().required().notNull().notEmpty(),
})
type Author = Infer<typeof schemaAuthor>

const schemaBook = sb.schema('book').shape({
  _id: sb.string().required(),
  authorId: sb.string().required().notNull(),
  publishedAt: sb.date().required().notNull(),
})
type Book = Infer<typeof schemaBook>

class RepoAuthor extends Repo<Author> {
  constructor() {
    super({
      name: 'author',
      dataSource: 'db',
      schema: schemaAuthor,
      relations: { books: relb.hasMany('book').key('authorId') },
    })
  }
}

class RepoBook extends Repo<Book> {
  constructor() {
    super({
      name: 'book',
      dataSource: 'db',
      schema: schemaBook,
      indexes: { publishedAt: repib.asc('publishedAt').timestamp() },
    })
  }
}

class ServiceAuthor extends Service {
  constructor() {
    super({ name: 'author' })
  }

  async get({ id }: { id: string }) {
    const author = await this.getRepo<RepoAuthor>('author').findOne(
      { _id: id },
      { populate: { books: true }, filterPrivate: true }
    )
    if (!author) throw new ServerErrorNotFound({ message: 'No such author' })
    return author
  }
}

class RoleAssessorAuthed extends ServerAclRoleAssessor {
  constructor() {
    super('authed')
  }

  async initContext(
    request: { headers: Record<string, unknown> },
    context: { signedIn?: boolean }
  ) {
    context.signedIn = request.headers.authorization === 'Bearer demo'
  }

  async hasRole(context: { signedIn?: boolean }) {
    return !!context.signedIn
  }
}

const authorApi: ServerApiConfig = {
  service: 'author',
  path: '/author',
  endpoints: {
    get: {
      method: 'get',
      verbs: ['get'],
      path: '/:id',
      data: { id: { src: 'param', required: true } },
      acl: { rules: [{ allow: true, role: 'authed' }] },
    },
  },
}

async function main() {
  const server = new Server({
    path: '/api',
    port: 4567,
    model: {
      dataSources: [
        {
          name: 'db',
          type: 'memory',
          data: {
            author: [{ _id: 'a1', name: 'Ursula' }],
            book: [{ _id: 'b1', authorId: 'a1', publishedAt: new Date() }],
          },
        },
      ],
      repos: [new RepoAuthor(), new RepoBook()],
      services: [new ServiceAuthor()],
    },
  })
  server.addRoleAssessor(new RoleAssessorAuthed())
  server.addApiConfig(authorApi)
  await server.init()
  await server.start()

  for (const [url, token] of [
    ['a1', ''],
    ['a1', 'Bearer demo'],
    ['nope', 'Bearer demo'],
  ]) {
    const response = await fetch(`http://localhost:4567/api/author/${url}`, {
      headers: { authorization: token },
    })
    console.log(response.status, await response.text())
  }
  await server.shutdown()
}

main()
```

A request without the token gets 401, with it 200 and the books, and for an
unknown id 404.

## Rules that are easy to miss

- Nothing is permitted until an ACL rule allows a role, and every role except
  `all` needs a role assessor.
- Give every endpoint a `path`, with `'/'` for the collection root. Without it
  the method name is appended to the resource path with no slash
  (`/authorcreate`).
- `required: true` still accepts `null`. Add `notNull: true`.
- `RepoErrorValidation` is sent as 500 unless the endpoint maps it:
  `response: { error: { RepoErrorValidation: { http: { code: 400 } } } }`.
- The server may add `aclContext` and `aclConditions` to the method's argument.
  Pick the fields you write instead of saving the whole object.
- Pass `filterPrivate: true` when reading for, or writing from, a client.
- Failed requests log a sanitised request only: `method`, `path` without its
  query string, `params`, `ip`, query key names and the `user-agent`,
  `content-type`, `content-length` and `x-request-id` headers. Cookies, bodies
  and all other headers are dropped. Call `server.setRequestLogFormatter` before
  `init()` to log your own redacted body.

## Look next

- [Quick start](quick-start.md), [API configs](api-configs.md),
  [access control](access-control.md)
- [Request data](request-data.md),
  [responses and errors](responses-and-errors.md)
- Generate configs from tagged services:
  [codegen](https://github.com/datacapy/datacapy/blob/master/package/codegen/docs/endpoints.md)

## For your project's AGENTS.md

```markdown
- API: @datacapy/server. Read node_modules/@datacapy/server/docs/agent-guide.md
  before adding endpoints.
- Every endpoint needs a path, an acl rule, and RepoErrorValidation mapped
  to 400.
```
