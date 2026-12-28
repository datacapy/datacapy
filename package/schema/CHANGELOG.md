# @datacapy/schema

## 3.0.0

### Major Changes

- 8675e80: The root export `tags` is now `tagsSchema`, with no alias.

  - Replace `import type { tags as t } from '@datacapy/schema'` (or `om`,
    `server`) with `import type { tagsSchema as t }`.
  - The tags are also flat exports of the new `@datacapy/schema/tags` subpath.
    Endpoint tags are likewise flat exports of `@datacapy/server/tags`.
  - `@datacapy/schema` now has an `exports` map covering the package root,
    `/tags`, `/dist/*` and `/package.json`. Other deep paths no longer resolve.

### Patch Changes

- 635b33a: Add a guide for coding agents at `docs/agent-guide.md` in each
  package.
- 635b33a: Document the public API: `SchemaBuilder`, `Schema` validation and the
  difference between `required()` and `notNull()`.
- 635b33a: Correct documentation that described `required()` as rejecting
  `null`, named methods that do not exist, or installed a TypeScript version
  codegen cannot use.
- 635b33a: Keep doc comments in the published build, so editors and coding
  agents see them in the type declarations.
- 635b33a: Publish each package's `docs` and `CHANGELOG.md`, and make every link
  in them resolve from an installed package.
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
  - @datacapy/id@0.1.2

## 2.2.1

### Patch Changes

- 15cf601: Replace a backtracking regular expression in number casting that
  CodeQL flagged, and split `Schema` internals into separate processors.
  Accepted inputs are unchanged.

## 2.2.0

### Minor Changes

- 76ad074: `Default` and `Init` accept an array of literals, such as
  `Default<['en']>`, and generate `.default(['en'])`. `ArrayValue` is the new
  tag value type; `EmptyArray` still works.
- 2976ad6: Generate a schema from a class. `/** @schema name */` on a class
  reads its data fields (methods, accessors, statics and private members are
  left out, inherited fields are included) and constructs by the class name.
  `@datacapy/schema` adds `SchemaConstructor<T>`, an optional base that copies
  the constructor data onto the instance.
- 76ad074: Add the `Construct<Name>` tag, which generates `construct('Name')`
  with the constructor found by name. It carries a constructed relation such as
  a populated child record, and keeps `nullable()` beside `Default<null>` so the
  constructor is skipped for a null value.
- 76ad074: Add the `NotNull` tag, which generates `notNull()`. `required()`
  alone accepts `null`, so a field that must reject it needs the tag.
- 76ad074: `Default` and `Init` accept an object of literals, such as
  `Init<{ period: 'month'; day: 1; reminderSentAt: null }>`, and generate
  `.init({ period: 'month', day: 1, reminderSentAt: null })`. Nested objects
  work too.
- 76ad074: Add the `EmptyArray`, `NonStrict` and `Opaque` tags, so free-form
  arrays and objects can be generated: `Default<t.EmptyArray>`, `strict(false)`,
  and `as<T>()` without validating the contents.
- 37a51e8: Add the `Required` and `OneOf` tags. `Required` keeps `required()` on
  a key that also has `Default` or `Init`, which otherwise replace it.
  `OneOf<'a' | 'b'>` restricts a plain `string` with `inArray<string>([...])`,
  for a model whose TypeScript type is deliberately wider than its allowed
  values. `Default<EmptyObject>` now defaults a field to an empty object.
  `unknown & Relation` (any tag on `unknown`) generates `sb.mixed()` with the
  tag. `AssertSchema` and `AssertSpec` accept a tagged literal union such as
  `('a' | 'b') & Default<'a'>`, which cannot be stripped to the plain union, by
  checking that the two types are assignable to each other.

## 2.1.0

### Minor Changes

- 1e1f917: Add the `ConstructCollection<Name>` tag. On an array property, or an
  array element of another array, the generator emits
  `.constructCollection('Name')`. On any other type it fails the run.
- 1e1f917: Add the `InitFn<Name>` and `DefaultFn<Name>` tags. The generator
  emits `init(initialisers.Name)` and `default(initialisers.Name)`, importing
  `initialisers` from the configured `registry` module beside `validators` and
  `filters`.
- 1e1f917: Generate references to other `@schema` interfaces, inline objects,
  unions of objects, `Relation`, and `Validate`/`Filter` callbacks from a
  registry module. Output is formatted with the consumer's Prettier. Add
  `datacapy-gen --staged` for lint-staged. `@datacapy/schema` gains
  `sb.refTo<T>()`, a reference with a stated type that works in a schema cycle.
- 1e1f917: `sb.schema().matchAll(spec)` now infers a string-keyed map
  (`{ [key: string]: V }`) instead of `{}`, so `Infer` and `AssertSchema` work
  for map schemas such as a localised string.
- 1e1f917: Add type-only `tags` for describing schema rules on a TypeScript
  interface, and the `SpecFor`, `AssertSpec` and `AssertSchema` exactness
  checks.

## 2.0.0

### Major Changes

- e83b25d: Remove the `sb`, `relb` and `repib` exports (and the default `sb`
  export). Import `SchemaBuilder`, `RepoRelationBuilder` and `RepoIndexBuilder`
  and alias them locally, e.g.
  `import { SchemaBuilder as sb } from '@datacapy/schema'`.
- c1164a8: `Schema.from(builderSchema)` returns a base class typed with the
  schema spec, so a schema is one exported class instead of a spec object plus a
  class. `Infer` and `sb.defaultsFor()` accept a schema class or instance as
  well as a spec of builders. The type-level names move from "shape" to "schema
  spec": `InferShape`, `ShapeInput`, `HasShape` and `_shape` are now
  `InferSpec`, `SpecInput`, `HasSpec` and `_spec`. The `shape()` method and
  `shapeOnly` option are unchanged.
- c1164a8: Infer data types from schemas. `Infer<typeof shape | schema>` derives
  the object type from builders: `required()` and `default()` make a key
  non-optional, `nullable()` adds `null`, `inArray()` narrows to a literal
  union, and arrays, objects, `or()` and references carry their types.
  `Schema<S>`, `BuilderSchema<S>` and `BuilderObject<T>` are now generic over
  their shape.

  Breaking: schema references are lazy functions, not names.
  `sb.ref(() => schema)`, `sb.object().schema(() => schema)` and
  `sb.array().of(() => schema)` replace `sb.ref('name')`, `.schema('name')` and
  `.ofSchema('name')`, which are removed. The name is read when the schema is
  first used, so definition order and import cycles no longer matter. `mixed()`
  now infers `unknown`. `sb.array<T>()` and `sb.object<T>()` no longer take a
  type argument; the type comes from the argument.

### Minor Changes

- c1164a8: `applyDefaults` and `defaultsFor` always turn a string or number in a
  Date field into a Date, and the `cast` option is removed.
- c1164a8: `applyDefaults` and `defaultsFor` wrap a field declared with
  `construct(Class)` in that class, so a constructor no longer needs `transform`
  for it.
- c1164a8: `applyDefaults` and `defaultsFor` no longer take `overrides`. Declare
  a generated value on the schema with `.init(fn)`, or put the value in the
  field's `default()`.
- c1164a8: `applyDefaults` and `defaultsFor` no longer take `skip`. Leave the
  key out of the schema, or declare it with `.relation()` if it is populated
  related data.
- c1164a8: `applyDefaults` and `defaultsFor` no longer take `sparse` or
  `extras`. A key that is absent from the input stays absent, and populated
  related data is declared as a schema field with `.relation()`.
- c1164a8: Add `defaultsFor` (a compiled `applyDefaults`) and `init(value)`, a
  construct-time default that is never part of the spec, and options for
  `SchemaBuilder.applyDefaults` (`cast`, `skip`, `sparse`, `transform`,
  `extras`, `overrides`). Literal array and object defaults are now copied for
  each `applyDefaults` call instead of shared.
- c3b6ea1: Bound the work `validate`, `validatePaths` and `validateQuery` do on
  untrusted input. Arrays and objects with more than `maxCollectionSize` entries
  (default 10,000) are rejected with one error and no longer walked, a call
  visits at most `maxNodes` fields (default 1,000,000), and strict mode reports
  at most `maxFieldErrors` unspecified fields per object (default 100) plus a
  summary. Validation also runs in bounded batches instead of creating one
  pending promise per field, which previously used about 2.4 KB per field and
  could exhaust memory on a large payload. Set any limit to `Infinity` to
  restore the old behaviour. Filtering, private-field stripping and transient
  handling are not limited.
- d6da426: Tighten type casting and fix several validators.

  - Date: `''`, strings that cannot be parsed, Invalid Date, NaN timestamps and
    impossible calendar days such as `2026-02-30` are cast errors. The keyword
    `'now'` still gives the current time.
  - Boolean: accepts `true`, `false`, `1`, `0`, `on`, `off`, `yes` and `no`
    (trimmed, any case) and the numbers 1 and 0. Anything else, including `''`,
    is a cast error instead of `false`.
  - Number: `''`, whitespace, hex and octal strings, `NaN` and infinite values
    (string or number input) are cast errors. Trimmed plain decimal and exponent
    notation still work.
  - `notNull` no longer treats the strings `'null'`, `'Null'` and `'NULL'` as
    null. Pass `{ treatNullStringAsNull: true }` to restore the old behaviour.
  - `email` accepts top-level domains up to 63 characters (was 9).
  - `equality` fails when no `path` is configured and resolves dotted paths.
  - A null-prototype object in a String field is a validation error instead of a
    `TypeError`.
  - `ObjectPathAccessor.pathsMatch` now honours the escaped asterisk.

- c1164a8: `construct()` and `constructCollection()` accept a thunk
  (`() => Survey`) to break an import cycle, resolved when first used.
  `construct()` is also available on `sb.ref()` and `sb.mixed()`.
  `applyDefaults` and `defaultsFor` wrap each item of an array whose item
  builder has `construct()`. The `transform` option is removed, which leaves
  `applyDefaults`, `defaultsFor` and `SchemaConstructor.from` with no options
  argument and removes the `ApplyDefaultsOptions` type.
- c1164a8: Add `SchemaConstructor.from(SchemaX, options?)`, a base class whose
  instances are typed `Infer<SchemaX>` and filled through the schema's defaults,
  so a model is `class X extends SchemaConstructor.from(SchemaX) {}` with no
  interface merge.
- c1164a8: `SchemaConstructor.from` now types its input as raw data: new
  `InferInputSpec` makes every key optional and nullable, accepts constructed
  (`as<Class>()`) fields in plain-data form (`Plain`), and accepts `extras`
  keys, whose instance types come from their extractors (`ExtrasOf`,
  `ExtrasOutput`). The instance type is unchanged.
- c1164a8: Add a type-only `optional()` builder method that keeps an inferred
  key optional after `default()` or `required()`, for callers that build partial
  objects.
- c1164a8: Add a type-only `as<U>()` to the string builder, for a string field
  that stores a literal union the spec does not enforce.

### Patch Changes

- a5df4fa: Package descriptions on npm now say what each package does.
- c1164a8: Declare `$relation` on `SchemaSpec`, the flag `relation()` sets for
  populated related data that is stripped before persistence.
- 21f850e: Fix two validation bugs. The `stripHtml` filter took quadratic time
  on input with many unclosed `<` characters (100,000 of them blocked the event
  loop for over a minute), and because filters run before validators, a
  `maxLength` constraint did not prevent it. It now ignores everything after the
  last `>` and returns the same output as before. The `valueLength` validator
  rejected every number against `min` and `max` because its number comparison
  was inverted, and it ignored a limit of `0`. Numbers are now compared by value
  (`NaN` is rejected) and `min: 0` and `max: 0` are enforced.
- Updated dependencies [a5df4fa]
  - @datacapy/id@0.1.1

## 1.1.0

### Minor Changes

- dd068d4: `new Schema()` (and so a repo's `schema` option) now accepts a schema
  builder directly, building it at that point. A trailing `.build()` is no
  longer needed; `build()` remains for standalone specs.

## 1.0.0

### Major Changes

- 7966276: Field decryption is now opt-in on reads. `find` and `findOne` return
  encrypted fields as ciphertext unless the query passes `decrypt: true` or the
  field is declared `.encrypt({ eager: true })`; `Repo.decrypt(docs)` decrypts
  documents read without it, and `decrypt: true` propagates to populated
  relations. Writes skip values that are already encrypted envelopes when the
  service implements the new optional `isEncrypted()`
  (`SchemaEncryptionServiceRsa` does), so a document read without decryption can
  be written back without being encrypted twice. Migrate by adding
  `decrypt: true` to reads that need plaintext.

### Minor Changes

- 3633ccc: Field encryption key rotation. `SchemaEncryptionServiceRsa` accepts
  several keys (`keys` and `activeKeyId`), stamps each value with a key id in a
  `v: 2` envelope and reads old envelopes as key `default`. `rewrap()` moves a
  value to the active key without producing plaintext (optional on
  `SchemaEncryptionService`), and `EncryptionReencryptor` re-wraps a whole repo
  in batches, and a run can be repeated or resumed safely.

## 0.2.0

### Minor Changes

- a3415b9: Breaking: an empty array is now a value, not a missing one. The
  `default` filter only applies to `undefined` and `null`, so an explicit `[]`
  is kept on a field with a configured default. A missing array field still
  takes the configured default, or `[]` when none is set.

## 0.1.1

### Patch Changes

- b184196: Reject `__proto__`, `constructor` and `prototype` as path segments in
  `ObjectPathAccessor`, `SchemaIterator.mapField` and the Redis data source's
  nested update paths, closing the prototype-pollution code scanning alerts.

## 0.1.0

Initial tracked release. Versions before this point were not maintained; this
baseline starts changelog tracking via
[Changesets](https://github.com/changesets/changesets).
