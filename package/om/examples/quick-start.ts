// The README quick start as one program. Run by scripts/check-examples.sh.
import {
  ModelManager,
  Repo,
  RepoRelationBuilder as relb,
  Schema,
  SchemaBuilder as sb,
  SchemaConstructor,
  Service,
} from '@datacapy/om'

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

class RepoUser extends Repo<User> {
  constructor() {
    super({
      name: 'user',
      schema: new SchemaUser(),
      relations: { posts: relb.hasMany('post').key('authorId') },
    })
  }
}

class RepoPost extends Repo<{ _id: string; authorId: string; title: string }> {
  constructor() {
    super({
      name: 'post',
      schema: sb.schema('post').shape({
        _id: sb.string(),
        authorId: sb.string(),
        title: sb.string(),
      }),
    })
  }
}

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

async function main() {
  const modelManager = new ModelManager({
    dataSources: [{ name: 'db', type: 'memory', data: { user: [], post: [] } }],
    repos: [new RepoUser(), new RepoPost()],
    services: [new ServiceUser()],
  })
  await modelManager.init()
  const users = modelManager.getService('user') as ServiceUser
  await users.register('Alice', 'alice@example.com')
  await modelManager.shutdown()
}

main()
