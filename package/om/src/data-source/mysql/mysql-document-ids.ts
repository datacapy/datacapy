import genUniqueId from '@datacapy/id'

/**
 * Gives a document an `_id` before it is inserted, the way the MongoDB driver does.
 *
 * MySQL stores `_id` as the primary key, so a row cannot exist without one. A document that
 * already has an `_id` keeps it. Otherwise a 15-character time-ordered Base62 id is written onto
 * the document itself (the MongoDB driver also adds the generated `_id` to the object you pass),
 * so the caller can read it back from the document as well as from the insert result.
 */
export class MysqlDocumentIds {
  ensure<Type>(document: Type): Type {
    const target = document as { _id?: unknown }
    if (target._id === undefined || target._id === null) {
      target._id = genUniqueId()
    }
    return document
  }

  ensureAll<Type>(documents: Type[]): Type[] {
    documents.forEach((document) => this.ensure(document))
    return documents
  }

  idOf(document: unknown): unknown {
    return (document as { _id?: unknown })._id
  }
}
