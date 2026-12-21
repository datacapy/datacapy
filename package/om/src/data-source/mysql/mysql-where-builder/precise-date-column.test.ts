import { MysqlWhereBuilder } from '../mysql-where-builder'

describe('MysqlWhereBuilder date columns', () => {
  const at = new Date('2024-05-01T10:20:30.500Z')

  it('cuts the operand to what the column holds', async () => {
    const whereBuilder = new MysqlWhereBuilder()
    whereBuilder.setColumnExistsChecker(async () => true, 'dated')
    const params = async (precise: boolean) => {
      whereBuilder.setPreciseDateColumnChecker(async () => precise)
      return (await whereBuilder.buildWhereClause({ createdAt: at })).params
    }

    expect(await params(true)).toEqual(['2024-05-01 10:20:30.500'])
    expect(await params(false)).toEqual(['2024-05-01 10:20:30'])
  })
})
