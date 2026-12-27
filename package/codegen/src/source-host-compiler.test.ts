import { SourceHost } from './source-host'

// TypeScript 7 exports a version but no compiler API
jest.mock('typescript', () => ({ version: '7.0.2' }))

describe('SourceHost compiler check', () => {
  it('says which TypeScript versions work when the compiler API is missing', () => {
    const host = new SourceHost({ tsconfig: 'x', rootDir: '.', include: [], marker: 'schema' })

    expect(() => host.createProgram()).toThrow('datacapy-gen needs TypeScript 5 or 6')
  })
})
