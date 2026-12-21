import { MysqlWhereBuilder } from '../mysql-where-builder'

describe('MysqlWhereBuilder date equality', () => {
  const at = new Date('2024-05-01T10:20:30.500Z')

  it('keeps the condition for a Date given as the value', async () => {
    const { clause, params } = await new MysqlWhereBuilder().buildWhereClause({
      createdAt: at,
    })

    expect(clause).toContain("'$.createdAt'")
    expect(params).toEqual(['2024-05-01 10:20:30'])
  })
})
