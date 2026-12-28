// Two documents served over HTTP with one access rule. Run by scripts/check-examples.sh.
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
