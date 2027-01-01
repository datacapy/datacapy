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
        type: 'memory',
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

| Mistake                                                  | What happens                          | Do this                                                      |
| -------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------ |
| Date index on a field the schema does not type as `Date` | MySQL compares text                   | `repib.asc('at').timestamp()`                                |
| Expecting relations to load                              | They are left unset                   | `{ populate: { books: true } }` or `.autoPopulate()`         |
| Expecting private fields to be hidden                    | Reads return them                     | `{ filterPrivate: true }`                                    |
| Misspelling `dataSource`                                 | `init()` throws an unknown role error | Check the name against `dataSources` and `dataSourceAliases` |
| Querying an encrypted field                              | The match is against ciphertext       | Query another field                                          |
| `required()` to reject `null`                            | `null` is accepted                    | Add `.notNull()`                                             |
| Reading a has-many relation you did not populate         | It can read as `[]`                   | Populate it, or drop the field                               |

## Catch stale query keys

Set `unknownQueryKeys: 'error'` in a repo's config so that filtering on a field
the schema does not have throws instead of matching nothing. Only top-level keys
are checked.

## Raw datasource access

Use `repo.withDataSource(context, async (dataSource) => ...)`. It releases the
datasource for you, which a bare `getDataSource` call does not.

## The memory datasource

`type: 'memory'` (`DataSourceMemory`) is a stateful in-memory store. Reads and
writes behave like the database contract: filters, sorting, dates, updates and
deletes apply, `_id` and unique indexes are enforced, and writes are visible to
later reads. It is bounded by `historyLimit` (default 1000 entries per write
history array, 0 disables it) and `maxDocuments` (default 100000 per collection,
`Infinity` disables it), and `close()` clears its state. Concurrent transactions
share state with no isolation, so the last commit or rollback wins. Use MySQL or
MongoDB when you need persistence or isolation.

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
- The memory datasource is stateful and enforces unique indexes; its concurrent
  transactions have no isolation.
```
