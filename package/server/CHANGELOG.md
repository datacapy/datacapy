# @datacapy/server

## 3.0.0

### Major Changes

- 8675e80: The root export `tags` is now `tagsSchema`, with no alias.

  - Replace `import type { tags as t } from '@datacapy/schema'` (or `om`,
    `server`) with `import type { tagsSchema as t }`.
  - The tags are also flat exports of the new `@datacapy/schema/tags` subpath.
    Endpoint tags are likewise flat exports of `@datacapy/server/tags`.
  - `@datacapy/schema` now has an `exports` map covering the package root,
    `/tags`, `/dist/*` and `/package.json`. Other deep paths no longer resolve.

### Minor Changes

- f5702ce: Failed requests no longer log request bodies, cookies or unlisted
  headers, and log only the error name, message, code and stack instead of the
  error object. Add `server.setRequestLogFormatter` to log a custom redacted
  request shape.

### Patch Changes

- 635b33a: Add a guide for coding agents at `docs/agent-guide.md` in each
  package.
- 635b33a: Document the public API: `Server`, API configs, role assessors and
  errors.
- 635b33a: Correct documentation that described `required()` as rejecting
  `null`, named methods that do not exist, or installed a TypeScript version
  codegen cannot use.
- 635b33a: Keep doc comments in the published build, so editors and coding
  agents see them in the type declarations.
- 85c9804: Require `mongodb` 7.10.1 or later.
- 635b33a: Publish each package's `docs` and `CHANGELOG.md`, and make every link
  in them resolve from an installed package.
- 635b33a: A request that fails with a 4xx status, such as malformed JSON, is
  answered with that status instead of 500.
- 635b33a: A logger without `info()` no longer breaks `listen` and `shutdown`.
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [7ecf994]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [530f348]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [635b33a]
- Updated dependencies [8675e80]
  - @datacapy/om@3.0.0

## 2.0.4

### Patch Changes

- Updated dependencies [eb454ad]
- Updated dependencies [dcbd54a]
- Updated dependencies [0244916]
- Updated dependencies [f84f143]
  - @datacapy/om@2.1.0

## 2.0.3

### Patch Changes

- Updated dependencies [7a641ad]
  - @datacapy/om@2.0.4

## 2.0.2

### Patch Changes

- Updated dependencies [d5d9819]
- Updated dependencies [1ac665b]
- Updated dependencies [101d379]
- Updated dependencies [f7b6d55]
- Updated dependencies [d067824]
- Updated dependencies [7ca97ea]
- Updated dependencies [f68d7af]
- Updated dependencies [7573007]
- Updated dependencies [e63ddd4]
- Updated dependencies [452d0b0]
  - @datacapy/om@2.0.3

## 2.0.1

### Patch Changes

- 6b8bf66: A missing optional peer (`express`, `hono`, `@hono/node-server`) now
  fails with an install hint instead of Node's bare `Cannot find module`, and
  the type-test files no longer ship in the tarball.

## 2.0.0

### Major Changes

- babe5ba: `@datacapy/server` now runs on a pluggable HTTP adaptor: Express
  (default) or Hono. Breaking changes, with migration steps in
  `package/server/docs/migrating-to-2.md`:

  - `express` is an optional peer dependency, no longer a hard one. Applications
    on the Express adaptor install it themselves.
  - The adaptors are subpath exports, `@datacapy/server/express` and
    `@datacapy/server/hono`. The main entry no longer exports `ExpressAdaptor`
    or `ExpressAppManager`.
  - `server.app` and `server.router` are removed; use `server.use`,
    `server.route`, `server.static`, `server.trustProxy`, or
    `server.adaptor.native`.
  - `skipResponse` is removed. An endpoint that has already handled its response
    is not answered again; use `res.stream` for streams.
  - `HttpRequest` has required `node`, `params` and `query`, and `res.header`
    sets values exactly as given.

### Minor Changes

- babe5ba: Add the framework-neutral `HttpAdaptor` contract (`HttpRequest`,
  `HttpResponse`, `Handler`, `StreamOptions` and related types) as the seam for
  running on Express or Hono. `Server` now runs on the new `ExpressAdaptor`
  (exposed as `server.adaptor`); `server.server` is unchanged. An endpoint that
  has already written its response no longer reaches the automatic success
  response.
- babe5ba: Add `HonoAdaptor`, a second implementation of the `HttpAdaptor`
  contract on Hono and `@hono/node-server` (Node only). `hono` and
  `@hono/node-server` are optional peer dependencies. The conformance suite
  (`runAdaptorConformance`) now runs against both adaptors. `HttpRequest` gains
  required `node`, `params` and `query`, and `res.header` sets values exactly as
  given.

## 1.1.0

### Minor Changes

- db61467: Add the type-only `tagsEndpoint` namespace (`Param`, `Query`, `Body`,
  `Header`, `Config`, `Request`, `Container`, `Default`, `AclContext`,
  `AclConditions`) describing where a service method parameter is read from.

### Patch Changes

- db61467: Warn at registration when an endpoint path has a `:name` segment with
  no `src: 'param'` data entry, or a param data entry names a segment the path
  lacks.

## 1.0.2

### Patch Changes

- @datacapy/om@2.0.2

## 1.0.1

### Patch Changes

- @datacapy/om@2.0.1

## 1.0.0

### Major Changes

- e83b25d: Remove the `sb`, `relb` and `repib` exports (and the default `sb`
  export). Import `SchemaBuilder`, `RepoRelationBuilder` and `RepoIndexBuilder`
  and alias them locally, e.g.
  `import { SchemaBuilder as sb } from '@datacapy/schema'`.

### Patch Changes

- a5df4fa: Package descriptions on npm now say what each package does.
- Updated dependencies [e83b25d]
- Updated dependencies [a5df4fa]
- Updated dependencies [c135f9e]
  - @datacapy/om@2.0.0

## 0.3.0

### Minor Changes

- 356f3cd: Add `repib` (index) and `relb` (relation) builders. A repo's
  `indexes` and `relations` config accepts them directly, with no trailing
  `.build()`; plain config objects still work.
  `repib.desc('createdAt').timestamp()` sets the `TYPE_HINT_TIMESTAMP` hint Date
  index fields need, and `relb.hasMany('repo')` etc. replace the free-form
  relation `type` string. `RepoIndexConfig` also declares the `name` override it
  already read at runtime.

### Patch Changes

- Updated dependencies [356f3cd]
  - @datacapy/om@1.1.0

## 0.2.2

### Patch Changes

- Updated dependencies [3633ccc]
- Updated dependencies [7966276]
- Updated dependencies [f9d3f02]
  - @datacapy/om@1.0.0

## 0.2.1

### Patch Changes

- Updated dependencies [fe5ac90]
  - @datacapy/om@0.3.0

## 0.2.0

### Minor Changes

- 28db89d: Create the `http.Server` up front so `server.server` is available in
  every init stage, destroy open connections on shutdown so live WebSockets do
  not delay it, and tolerate an already-closed server.

### Patch Changes

- 16f9d01: Read `src: 'request'` values such as the Express `ip` getter through
  plain property access, since `ObjectPathAccessor` now only traverses own
  properties.
- Updated dependencies [e74dc02]
- Updated dependencies [b184196]
- Updated dependencies [b612078]
  - @datacapy/om@0.2.0

## 0.1.0

Initial tracked release. Versions before this point were not maintained; this
baseline starts changelog tracking via
[Changesets](https://github.com/changesets/changesets).
