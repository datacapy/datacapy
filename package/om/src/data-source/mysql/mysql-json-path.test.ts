import { MysqlSqlBuilder } from './mysql-sql-builder'
import { MysqlJsonPath } from './mysql-json-path'

describe('MysqlJsonPath', () => {
  describe('without a digit segment', () => {
    it.each(['name', 'a.b.c', 'groups.337abc.name', '0.name'])(
      'keeps %s a plain literal',
      (field) => {
        const path = new MysqlJsonPath(field)
        expect(path.sql.startsWith("'$.")).toBe(true)
        expect(path.sql).not.toContain('IF(')
        expect(path.json()).toBe(`jdoc->${path.sql}`)
        expect(path.text()).toBe(`jdoc->>${path.sql}`)
        expect(path.guardWrite('write')).toBe('write')
        expect(path.isArrayElement()).toBeUndefined()
        expect(path.traversesArray()).toBeUndefined()
      }
    )

    it('leaves the update SQL as it was', () => {
      const { clause } = new MysqlSqlBuilder().buildSetClause({
        $set: { 'a.b': 1 },
        $unset: { 'a.c': '' },
        $pop: { 'a.d': 1 },
      })
      expect(clause).toBe(
        "jdoc = JSON_SET(jdoc, '$.a.b', ?), " +
          "jdoc = JSON_REMOVE(jdoc, '$.a.c'), " +
          "jdoc = IF(JSON_LENGTH(JSON_EXTRACT(jdoc, '$.a.d')) > 0, " +
          "JSON_REMOVE(jdoc, CONCAT('$.a.d[', JSON_LENGTH(JSON_EXTRACT(jdoc, '$.a.d')) - 1, ']')), jdoc)"
      )
    })
  })

  it('lets the row choose between an index and a key', () => {
    expect(new MysqlJsonPath('items.0.name').sql).toBe(
      `CONCAT(IF(JSON_TYPE(JSON_EXTRACT(jdoc, '$.items')) <=> 'ARRAY', '$.items[0]', '$.items."0"'), '.name')`
    )
  })

  it('resolves each digit segment against the path chosen before it', () => {
    const first = `IF(JSON_TYPE(JSON_EXTRACT(jdoc, '$.grid')) <=> 'ARRAY', '$.grid[1]', '$.grid."1"')`
    expect(new MysqlJsonPath('grid.1.0').sql).toBe(
      `IF(JSON_TYPE(JSON_EXTRACT(jdoc, ${first})) <=> 'ARRAY', ` +
        `CONCAT(${first}, '[0]'), CONCAT(${first}, '."0"'))`
    )
  })

  it('limits the digit segments, as each one doubles the SQL', () => {
    expect(() => new MysqlJsonPath('a.0.1.2.3')).not.toThrow()
    expect(() => new MysqlJsonPath('a.0.1.2.3.4')).toThrow(
      'Too many array indexes'
    )
  })

  it('rejects an unsafe key', () => {
    expect(() => new MysqlJsonPath("a.0'.b")).toThrow('Invalid JSON path key')
  })
})
