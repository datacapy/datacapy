---
'@datacapy/schema': major
'@datacapy/om': major
'@datacapy/server': major
---

The root export `tags` is now `tagsSchema`, with no alias.

- Replace `import type { tags as t } from '@datacapy/schema'` (or `om`, `server`) with `import type { tagsSchema as t }`.
- The tags are also flat exports of the new `@datacapy/schema/tags` subpath. Endpoint tags are likewise flat exports of `@datacapy/server/tags`.
- `@datacapy/schema` now has an `exports` map covering the package root, `/tags`, `/dist/*` and `/package.json`. Other deep paths no longer resolve.
