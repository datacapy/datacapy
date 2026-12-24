---
'@datacapy/om': patch
---

MySQL: a digit segment in a field path, such as `items.0.name`, now indexes an array, as it does in MongoDB. It used to be read as an object key, so on an array it matched nothing and writes were silently ignored.

Queries and updates on such paths that did nothing before now take effect. Writing past the end of an array does nothing, `$unset` on an element leaves `null`, `$rename` through an array element fails, and a path may have at most 4 such segments.
