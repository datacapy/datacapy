import { MysqlDocumentIds } from './mysql-document-ids'

describe('MysqlDocumentIds', () => {
  const ids = new MysqlDocumentIds()

  it('adds a 15-character Base62 _id to a document without one', () => {
    const document: { _id?: string; name: string } = { name: 'a' }
    ids.ensure(document)
    expect(document._id).toMatch(/^[0-9A-Za-z]{15}$/)
  })

  it('keeps an _id the caller supplied', () => {
    const document = { _id: 'mine', name: 'a' }
    ids.ensure(document)
    expect(document._id).toBe('mine')
  })

  it('treats a null _id as missing', () => {
    const document: { _id: string | null } = { _id: null }
    ids.ensure(document)
    expect(document._id).toMatch(/^[0-9A-Za-z]{15}$/)
  })

  it('gives every document in a batch its own id', () => {
    const documents: Array<{ _id?: string }> = [{}, {}, { _id: 'x' }]
    ids.ensureAll(documents)
    expect(new Set(documents.map((d) => d._id)).size).toBe(3)
    expect(documents[2]._id).toBe('x')
  })
})
