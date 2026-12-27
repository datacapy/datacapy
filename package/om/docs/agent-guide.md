# Guide for coding agents: @datacapy/om

The short version of what you need to write correct code with this package. The
type declarations carry doc comments, so read those for any method or option.

## The pattern

Schema, then repo, then `ModelManager`. Import the builders under the aliases
`sb`, `relb` and `repib`.

```ts
import {
  ModelManager,
  Repo,
  SchemaBuilder as sb,
  RepoRelationBuilder as relb,
  RepoIndexBuilder as repib,
  type Infer,
} from '@datacapy/om'

const schemaAuthor = sb.schema('author').shape({
  _id: sb.string().required(),
  name: sb.string().required().notNull().notEmpty(),
})
const schemaBook = sb.schema('book').shape({
  _id: sb.string().required(),
  authorId: sb.string().required().notNull(),
  publishedAt: sb.date().required().notNull(),
})

class RepoAuthor extends Repo<Infer<typeof schemaAuthor>> {
  constructor() {
    super({
      name: 'author',
      dataSource: 'db',
      schema: schemaAuthor,
      relations: { books: relb.hasMany('book').key('authorId') },
    })
  }
}

class RepoBook extends Repo<Infer<typeof schemaBook>> {
  constructor() {
    super({
      name: 'book',
      dataSource: 'db',
      schema: schemaBook,
      indexes: { publishedAt: repib.asc('publishedAt').timestamp() },
    })
  }
}

async function main() {
  const modelManager = new ModelManager({
    dataSources: [
      {
        name: 'db',
        type: 'mock',
        data: { author: [{ _id: 'a1', name: 'Ursula' }], book: [] },
      },
    ],
    repos: [new RepoAuthor(), new RepoBook()],
  })
  await modelManager.init()
  const authors = modelManager.getRepo('author')
  console.log(
    await authors.findOne({ _id: 'a1' }, { populate: { books: true } })
  )
  await modelManager.shutdown()
}

main()
```

## Mistakes that give no error

| Mistake                                                  | What happens                             | Do this                                              |
| -------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------- |
| Date index on a field the schema does not type as `Date` | MySQL compares text                      | `repib.asc('at').timestamp()`                        |
| Expecting relations to load                              | They are left unset                      | `{ populate: { books: true } }` or `.autoPopulate()` |
| Expecting private fields to be hidden                    | Reads return them                        | `{ filterPrivate: true }`                            |
| Misspelling `dataSource`                                 | The first non-dynamic datasource is used | Check the name against `dataSources`                 |
| Querying an encrypted field                              | The match is against ciphertext          | Query another field                                  |
| `required()` to reject `null`                            | `null` is accepted                       | Add `.notNull()`                                     |
| Range query or sort against the mock                     | Empty result, or unsorted                | Use a real database                                  |
| Reading a has-many relation you did not populate         | It can read as `[]`                      | Populate it, or drop the field                       |
| Testing writes against the mock                          | Reads do not change                      | See below                                            |

## Catch stale query keys

Set `unknownQueryKeys: 'error'` in a repo's config so that filtering on a field
the schema does not have throws instead of matching nothing. Only top-level keys
are checked.

## Raw datasource access

Use `repo.withDataSource(context, async (dataSource) => ...)`. It releases the
datasource for you, which a bare `getDataSource` call does not.

## The mock datasource

It is a test double. Reads filter the seeded `data` with equality, `$in`,
`$exists`, `$or` and `$and` only: any other operator, such as `$gte` or `$ne`,
matches nothing, and `sort` and `skip` are ignored. Writes are recorded in
`dataInsert` and `dataUpdate` and never applied, write counts are fixed, and no
indexes are created. Use it to check what a service reads and writes, not to
prove that data round trips. For that, use a real MySQL or MongoDB.

## Referenced schemas

A schema used through `sb.ref` must also be listed in `ModelManager`'s
`schemas`. Without it `init` succeeds and reads fail with
`Missing schema reference`.

## Look next

- [Relations](relations.md), [MySQL indexes](mysql-indexes.md),
  [update operators](update-operators.md)
- [Validation](validation.md), [testing](testing.md), [debugging](debugging.md)
- Dynamic (per tenant) datasources:
  [dynamic-datasource.md](dynamic-datasource.md)

## For your project's AGENTS.md

```markdown
- Data layer: @datacapy/om. Read node_modules/@datacapy/om/docs/agent-guide.md
  before changing models.
- Alias builders as sb, relb, repib. Date indexes need .timestamp(). Relations
  need populate.
- The mock datasource does not apply writes.
```
