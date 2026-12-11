import { MongodbFilterNormaliser } from './mongodb-filter-normaliser'

describe('MongodbFilterNormaliser', () => {
  const normaliser = new MongodbFilterNormaliser()

  it('turns a string $regex into an escaped literal RegExp', () => {
    const result = normaliser.normalise({ name: { $regex: '^a.b' } })
    expect(result.name.$regex).toEqual(/\^a\.b/)
    expect(result.name.$regex.test('x^a.by')).toBe(true)
    expect(result.name.$regex.test('aXb')).toBe(false)
  })

  it('honours i from $options and drops the sibling $options', () => {
    const result = normaliser.normalise({
      name: { $regex: 'anvil', $options: 'i' },
    })
    expect(result.name).toEqual({ $regex: /anvil/i })
  })

  it('drops flags other than i, which mean nothing for a literal', () => {
    const result = normaliser.normalise({
      name: { $regex: 'a b', $options: 'xms' },
    })
    expect(result.name).toEqual({ $regex: /a b/ })
  })

  it('leaves a RegExp operand as a real pattern', () => {
    const pattern = /^a.b/i
    const result = normaliser.normalise({ name: { $regex: pattern } })
    expect(result.name.$regex).toBe(pattern)
  })

  it('leaves a RegExp used directly as a field value alone', () => {
    const pattern = /^a/
    expect(normaliser.normalise({ name: pattern }).name).toBe(pattern)
  })

  it('reaches $regex inside $and, $or, $nor and $not', () => {
    const result = normaliser.normalise({
      $and: [
        { $or: [{ a: { $regex: 'x' } }] },
        { $nor: [{ b: { $regex: 'y' } }] },
      ],
      c: { $not: { $regex: 'z.' } },
    })
    expect(result.$and[0].$or[0].a.$regex).toEqual(/x/)
    expect(result.$and[1].$nor[0].b.$regex).toEqual(/y/)
    expect(result.c.$not.$regex).toEqual(/z\./)
  })

  it('keeps Dates and other non-plain values intact', () => {
    const when = new Date(5)
    const result = normaliser.normalise({ at: { $gt: when }, n: 1 })
    expect(result.at.$gt).toBe(when)
    expect(result.n).toBe(1)
  })

  it('does not mutate the filter it is given', () => {
    const filter = { name: { $regex: 'a', $options: 'i' } }
    normaliser.normalise(filter)
    expect(filter).toEqual({ name: { $regex: 'a', $options: 'i' } })
  })

  it('passes undefined through', () => {
    expect(normaliser.normalise(undefined)).toBeUndefined()
  })
})
