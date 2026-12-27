# Guide for coding agents: @datacapy/schema

```ts
import { Schema, SchemaBuilder as sb, type Infer } from '@datacapy/schema'

const bookShape = sb.schema('book').shape({
  _id: sb.string().required(),
  title: sb.string().required().notNull().trim().maxLength(200),
  publishedAt: sb.date().required().notNull(),
  createdAt: sb.date().default('now'),
})
type Book = Infer<typeof bookShape>
const schemaBook = new Schema(bookShape)

async function check(input: unknown) {
  const { isValid, errors } = await schemaBook.validate(input)
  if (!isValid) console.log(errors)
}
```

## Easy to get wrong

- `required()` rejects a missing value but accepts `null`. Add `notNull()`.
- `validate` does not throw. Check `isValid`.
- Values are cast: a number given for a string field becomes a string, and loose
  date strings are parsed. Add a `validate()` rule where you need a strict input
  format.
- `sb.ref` takes a thunk returning a `Schema` instance, not a builder. With
  `@datacapy/om`, also list that schema in `ModelManager`'s `schemas`.
- No `.build()` is needed: pass builders straight to a repo or `new Schema`.
- In a repo, timestamps end in `At` and soft delete needs
  `deletedAt: sb.date().default(null)`.

## Look next

- [Builder](builder.md), [validation](validation.md), [filtering](filtering.md)
- [Composition](composition.md), [tags](tags.md),
  [constructors](constructors.md)

## For your project's AGENTS.md

```markdown
- Schemas: @datacapy/schema, aliased as sb. required() accepts null, so add
  notNull().
```
