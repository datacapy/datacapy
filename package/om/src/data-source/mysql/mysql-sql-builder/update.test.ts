// cspell:ignore ARRAYAGG elem
import { MysqlSqlBuilder } from '../mysql-sql-builder'
import { JSON_DOCUMENT_COLUMN_NAME } from '../mysql-constants'

describe('MysqlSqlBuilder - UPDATE operations', () => {
  let sqlBuilder: MysqlSqlBuilder

  beforeEach(() => {
    sqlBuilder = new MysqlSqlBuilder()
  })

  describe('buildUpdateQuery', () => {
    it('should build UPDATE query with WHERE clause', async () => {
      const querySelect = { id: 'test123' }
      const queryUpdate = { $set: { name: 'Updated Name' } }
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        querySelect,
        queryUpdate
      )

      expect(result.sql).toContain('UPDATE `users`')
      expect(result.sql).toContain('SET')
      expect(result.sql).toContain('WHERE')
      expect(result.sql).toContain("jdoc->>'$.id' = ?")
      expect(result.values).toContain('Updated Name')
      expect(result.values).toContain('test123')
    })

    it('should build UPDATE query with LIMIT 1 when specified', async () => {
      const querySelect = { id: 'test123' }
      const queryUpdate = { $set: { name: 'Updated Name' } }
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        querySelect,
        queryUpdate,
        true
      )

      expect(result.sql).toContain('LIMIT 1')
    })

    it('should build UPDATE query with no WHERE clause when querySelect is empty', async () => {
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        {},
        { $unset: { name: true } }
      )

      expect(result.sql).not.toContain('WHERE')
      expect(result.sql).toContain('UPDATE `users`')
      expect(result.sql).toContain('SET')
    })

    it('should return empty sql (not an invalid "SET WHERE" query) when $set is an empty object', async () => {
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        { id: 'test123' },
        { $set: {} }
      )

      expect(result.sql).toBe('')
      expect(result.values).toEqual([])
    })

    it('should return empty sql when the update consists only of $setOnInsert (insert-only, never applies to an UPDATE)', async () => {
      const result = await sqlBuilder.buildUpdateQuery(
        'fxRates',
        { currency: 'EUR' },
        { $setOnInsert: { _id: 'abc', baseCurrency: 'GBP' } }
      )

      expect(result.sql).toBe('')
      expect(result.values).toEqual([])
    })
  })

  describe('buildSetClause', () => {
    it('should handle primitive values in $set', () => {
      const queryUpdate = {
        $set: {
          name: 'John',
          age: 30,
          email: 'john@example.com',
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.name', ?), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.age', ?), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.email', ?)`
      )
      expect(result.params).toEqual(['John', 30, 'john@example.com'])
    })

    it('should handle array values in $set', () => {
      const queryUpdate = {
        $set: {
          tags: ['tag1', 'tag2', 'tag3'],
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.tags', CAST(? AS JSON))`
      )
      expect(result.params).toEqual([JSON.stringify(['tag1', 'tag2', 'tag3'])])
    })

    it('should handle nested object values in $set', () => {
      const queryUpdate = {
        $set: {
          address: { street: '123 Main St', city: 'New York' },
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.address', CAST(? AS JSON))`
      )
      expect(result.params).toEqual([
        JSON.stringify({ street: '123 Main St', city: 'New York' }),
      ])
    })

    it('should handle $unset operation', () => {
      const queryUpdate = {
        $unset: {
          age: true,
          tags: true,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME}, '$.age'), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME}, '$.tags')`
      )
      expect(result.params).toEqual([])
    })

    it('should handle $inc operation', () => {
      const queryUpdate = {
        $inc: {
          age: 1,
          score: -5,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      const incClause = (path: string) =>
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '${path}', ` +
        `(CASE WHEN JSON_TYPE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '${path}')) IN ('INTEGER', 'DOUBLE', 'DECIMAL') ` +
        `THEN JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '${path}') + 0 ELSE 0 END) + ?)`
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${incClause('$.age')}, ${incClause('$.score')}`
      )
      expect(result.params).toEqual([1, -5])
    })

    // Regression test: JSON_UNQUOTE(JSON_EXTRACT(...)) (the ->> operator) turns a stored
    // JSON null into the literal text 'null' rather than SQL NULL, so a naive
    // COALESCE(doc->>'$.path', 0) leaves it untouched and MySQL then fails to add a
    // number to it with "Truncated incorrect DOUBLE value: 'null'". The JSON_TYPE guard
    // must treat a JSON-null-valued field the same as a missing one and fall back to 0.
    it('should fall back to 0 when incrementing a field whose stored value is JSON null', () => {
      const queryUpdate = { $inc: { score: 1 } }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(result.clause).not.toContain('COALESCE')
      expect(result.clause).toContain(
        "JSON_TYPE(JSON_EXTRACT(jdoc, '$.score'))"
      )
      expect(result.clause).toContain("IN ('INTEGER', 'DOUBLE', 'DECIMAL')")
    })

    it('should handle multiple operations', () => {
      const queryUpdate = {
        $set: { name: 'John' },
        $unset: { age: true },
        $inc: { score: 10 },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      const incClause =
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.score', ` +
        `(CASE WHEN JSON_TYPE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '$.score')) IN ('INTEGER', 'DOUBLE', 'DECIMAL') ` +
        `THEN JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '$.score') + 0 ELSE 0 END) + ?)`
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.name', ?), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_REMOVE(${JSON_DOCUMENT_COLUMN_NAME}, '$.age'), ` +
          `${incClause}`
      )
      expect(result.params).toEqual(['John', 10])
    })

    it('should handle null values in $set', () => {
      const queryUpdate = {
        $set: {
          name: null,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.name', NULL)`
      )
      expect(result.params).toEqual([])
    })

    it('should handle multiple null values in $set', () => {
      const queryUpdate = {
        $set: {
          name: null,
          description: null,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.name', NULL), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.description', NULL)`
      )
      expect(result.params).toEqual([])
    })

    it('should handle mixed null and non-null values in $set', () => {
      const queryUpdate = {
        $set: {
          name: 'John',
          age: 30,
          description: null,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.name', ?), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.age', ?), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.description', NULL)`
      )
      expect(result.params).toEqual(['John', 30])
    })

    it('should handle numeric null values in $set', () => {
      const queryUpdate = {
        $set: {
          score: null,
          rating: null,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.score', NULL), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.rating', NULL)`
      )
      expect(result.params).toEqual([])
    })

    it('should handle nested field null values in $set', () => {
      const queryUpdate = {
        $set: {
          'address.city': null,
          'meta.score': null,
        },
      }
      const result = sqlBuilder.buildSetClause(queryUpdate)
      expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
        `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.address.city', NULL), ` +
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.meta.score', NULL)`
      )
      expect(result.params).toEqual([])
    })
  })

  describe('array operators', () => {
    describe('$push', () => {
      it('should append a single primitive value', () => {
        const result = sqlBuilder.buildSetClause({ $push: { tags: 'new-tag' } })
        expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.tags', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '$.tags'), JSON_ARRAY()), '$', ?))`
        )
        expect(result.params).toEqual(['new-tag'])
      })

      it('should append a single object value using CAST(? AS JSON)', () => {
        const obj = { id: 1, name: 'item' }
        const result = sqlBuilder.buildSetClause({ $push: { items: obj } })
        expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.items', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '$.items'), JSON_ARRAY()), '$', CAST(? AS JSON)))`
        )
        expect(result.params).toEqual([JSON.stringify(obj)])
      })

      it('should append multiple values with $each', () => {
        const result = sqlBuilder.buildSetClause({
          $push: { tags: { $each: ['a', 'b', 'c'] } },
        })
        expect(sqlBuilder.stripWhitespace(result.clause)).toBe(
          `${JSON_DOCUMENT_COLUMN_NAME} = JSON_SET(${JSON_DOCUMENT_COLUMN_NAME}, '$.tags', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, '$.tags'), JSON_ARRAY()), '$', ?, '$', ?, '$', ?))`
        )
        expect(result.params).toEqual(['a', 'b', 'c'])
      })
    })

    describe('$addToSet', () => {
      it('should generate IF/JSON_CONTAINS guard for a single value', () => {
        const result = sqlBuilder.buildSetClause({
          $addToSet: { tags: 'unique-tag' },
        })
        expect(sqlBuilder.stripWhitespace(result.clause)).toContain(
          'JSON_CONTAINS('
        )
        expect(sqlBuilder.stripWhitespace(result.clause)).toContain(
          'JSON_ARRAY_APPEND('
        )
        expect(result.params).toEqual([
          JSON.stringify('unique-tag'),
          'unique-tag',
        ])
      })

      it('should generate nested IF guards for $each', () => {
        const result = sqlBuilder.buildSetClause({
          $addToSet: { roles: { $each: ['admin', 'editor'] } },
        })
        // Two IF blocks — one per element
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect((clause.match(/JSON_CONTAINS/g) ?? []).length).toBe(2)
        expect(result.params).toEqual([
          JSON.stringify('admin'),
          'admin',
          JSON.stringify('editor'),
          'editor',
        ])
      })
    })

    describe('$pop', () => {
      it('should remove the last element when value is 1', () => {
        const result = sqlBuilder.buildSetClause({ $pop: { tags: 1 } })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect(clause).toContain('JSON_LENGTH(')
        expect(clause).toContain('- 1')
        expect(clause).toContain('JSON_REMOVE(')
        expect(result.params).toEqual([])
      })

      it('should remove the first element when value is -1', () => {
        const result = sqlBuilder.buildSetClause({ $pop: { tags: -1 } })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect(clause).toContain('$.tags[0]')
        expect(result.params).toEqual([])
      })

      it('should throw for values other than 1 or -1', () => {
        expect(() =>
          sqlBuilder.buildSetClause({ $pop: { tags: 2 as any } })
        ).toThrow(/must be 1.*or -1/)
      })
    })

    describe('$pull', () => {
      it('should filter a string value using JSON_TABLE subquery', () => {
        const result = sqlBuilder.buildSetClause({ $pull: { tags: 'old-tag' } })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect(clause).toContain('JSON_TABLE(')
        expect(clause).toContain('JSON_ARRAYAGG(')
        expect(clause).toContain('JSON_CONTAINS(')
        expect(result.params).toEqual([JSON.stringify('old-tag')])
      })

      it('should filter a numeric value', () => {
        const result = sqlBuilder.buildSetClause({ $pull: { scores: 42 } })
        expect(result.params).toEqual([JSON.stringify(42)])
      })

      it('should throw for object predicate values', () => {
        expect(() =>
          sqlBuilder.buildSetClause({
            $pull: { items: { status: 'inactive' } },
          })
        ).toThrow(/query predicate is not supported/)
      })
    })

    describe('$pullAll', () => {
      it('should filter multiple values using MEMBER OF', () => {
        const result = sqlBuilder.buildSetClause({
          $pullAll: { tags: ['a', 'b', 'c'] },
        })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect(clause).toContain('MEMBER OF')
        expect(clause).toContain('JSON_TABLE(')
        expect(result.params).toEqual([JSON.stringify(['a', 'b', 'c'])])
      })

      it('should throw when value is not an array', () => {
        expect(() =>
          sqlBuilder.buildSetClause({
            $pullAll: { tags: 'not-an-array' as any },
          })
        ).toThrow(/must be an array/)
      })
    })

    describe('$rename', () => {
      it('should copy value to new field and remove old field', () => {
        const result = sqlBuilder.buildSetClause({
          $rename: { firstName: 'givenName' },
        })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect(clause).toContain('JSON_CONTAINS_PATH(')
        expect(clause).toContain("'$.firstName'")
        expect(clause).toContain("'$.givenName'")
        expect(clause).toContain('JSON_SET(')
        expect(clause).toContain('JSON_REMOVE(')
        expect(result.params).toEqual([])
      })

      it('should handle nested field paths', () => {
        const result = sqlBuilder.buildSetClause({
          $rename: { 'address.zip': 'address.postalCode' },
        })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect(clause).toContain("'$.address.zip'")
        expect(clause).toContain("'$.address.postalCode'")
        expect(result.params).toEqual([])
      })

      it('should rename multiple fields in one call', () => {
        const result = sqlBuilder.buildSetClause({
          $rename: { a: 'b', c: 'd' },
        })
        const clause = sqlBuilder.stripWhitespace(result.clause)
        expect((clause.match(/JSON_CONTAINS_PATH/g) ?? []).length).toBe(2)
        expect(result.params).toEqual([])
      })

      it('should include $rename in full buildUpdateQuery', async () => {
        const result = await sqlBuilder.buildUpdateQuery(
          'users',
          { id: 'u1' },
          { $rename: { firstName: 'givenName' } }
        )
        expect(result.sql).toContain('UPDATE `users`')
        expect(result.sql).toContain('JSON_CONTAINS_PATH')
        expect(result.values).toEqual(['u1'])
      })
    })

    it('should include array operator results in full buildUpdateQuery', async () => {
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        { id: 'u1' },
        { $push: { tags: 'new' } }
      )
      expect(result.sql).toContain('UPDATE `users`')
      expect(result.sql).toContain('JSON_ARRAY_APPEND')
      expect(result.sql).toContain("jdoc->>'$.id' = ?")
      // set params come before where params
      expect(result.values).toEqual(['new', 'u1'])
    })
  })

  describe('buildUpdateQuery integration with null handling', () => {
    it('should generate correct UPDATE query with null values', async () => {
      const querySelect = { id: 'test123' }
      const queryUpdate = {
        $set: {
          name: 'John',
          description: null,
        },
      }
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        querySelect,
        queryUpdate,
        false
      )
      expect(result.sql).toContain('UPDATE `users`')
      expect(result.sql).toContain('SET')
      expect(result.sql).toContain('WHERE')
      expect(result.sql).toContain("jdoc->>'$.id' = ?")
      expect(result.values).toEqual(['John', 'test123'])
    })

    it('should generate correct UPDATE query with null in WHERE clause', async () => {
      const querySelect = { name: null }
      const queryUpdate = {
        $set: { status: 'updated' },
      }
      const result = await sqlBuilder.buildUpdateQuery(
        'users',
        querySelect,
        queryUpdate
      )
      expect(result.sql).toContain('UPDATE `users`')
      expect(result.sql).toContain('SET')
      expect(result.sql).toContain('WHERE')
      expect(result.sql).toContain('JSON_TYPE')
      expect(result.sql).toContain('JSON_EXTRACT')
      expect(result.sql).toContain("= 'NULL'")
      expect(result.values).toEqual(['updated'])
    })

    it('should generate correct UPDATE query matching the failing scenario', async () => {
      const querySelect = { surveyId: 'survey123' }
      const queryUpdate = {
        $set: {
          'surveySnapshot.questions': null,
        },
      }
      const result = await sqlBuilder.buildUpdateQuery(
        'surveySnapshot',
        querySelect,
        queryUpdate,
        true
      )
      expect(result.sql).toContain('UPDATE `surveySnapshot`')
      expect(result.sql).toContain('SET')
      expect(result.sql).toContain('WHERE')
      expect(result.sql).toContain('LIMIT 1')
      expect(result.sql).toContain("jdoc->>'$.surveyId' = ?")
      expect(result.values).toEqual(['survey123'])
    })
  })

  describe('buildSetClause exact output', () => {
    it('$set of each value type', () => {
      expect(
        sqlBuilder.buildSetClause({
          $set: {
            'a': 1,
            'b': 'x',
            'c': false,
            'd': null,
            'e': [1],
            'f.g': { h: 1 },
          },
        } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', ?), jdoc = JSON_SET(jdoc, '$.b', ?), jdoc = JSON_SET(jdoc, '$.c', ?), jdoc = JSON_SET(jdoc, '$.d', NULL), jdoc = JSON_SET(jdoc, '$.e', CAST(? AS JSON)), jdoc = JSON_SET(jdoc, '$.f.g', CAST(? AS JSON))",
          "params": [
            1,
            "x",
            false,
            "[1]",
            "{"h":1}",
          ],
        }
      `)
    })

    it('$setOnInsert', () => {
      expect(sqlBuilder.buildSetClause({ $setOnInsert: { a: 1 } } as any))
        .toMatchInlineSnapshot(`
        {
          "clause": "",
          "params": [],
        }
      `)
    })

    it('$unset', () => {
      expect(
        sqlBuilder.buildSetClause({ $unset: { 'a': true, 'b.c': true } } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_REMOVE(jdoc, '$.a'), jdoc = JSON_REMOVE(jdoc, '$.b.c')",
          "params": [],
        }
      `)
    })

    it('$inc', () => {
      expect(sqlBuilder.buildSetClause({ $inc: { 'a': 1, 'b.c': -2 } } as any))
        .toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', (CASE WHEN JSON_TYPE(JSON_EXTRACT(jdoc, '$.a')) IN ('INTEGER', 'DOUBLE', 'DECIMAL') THEN JSON_EXTRACT(jdoc, '$.a') + 0 ELSE 0 END) + ?), jdoc = JSON_SET(jdoc, '$.b.c', (CASE WHEN JSON_TYPE(JSON_EXTRACT(jdoc, '$.b.c')) IN ('INTEGER', 'DOUBLE', 'DECIMAL') THEN JSON_EXTRACT(jdoc, '$.b.c') + 0 ELSE 0 END) + ?)",
          "params": [
            1,
            -2,
          ],
        }
      `)
    })

    it('$push with a value, an object and $each', () => {
      expect(
        sqlBuilder.buildSetClause({
          $push: { a: 'x', b: { c: 1 }, d: { $each: ['y', { e: 2 }, null] } },
        } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.a'), JSON_ARRAY()), '$', ?)), jdoc = JSON_SET(jdoc, '$.b', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.b'), JSON_ARRAY()), '$', CAST(? AS JSON))), jdoc = JSON_SET(jdoc, '$.d', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.d'), JSON_ARRAY()), '$', ?, '$', CAST(? AS JSON), '$', ?))",
          "params": [
            "x",
            "{"c":1}",
            "y",
            "{"e":2}",
            null,
          ],
        }
      `)
    })

    it('$addToSet with a value, an object and $each', () => {
      expect(
        sqlBuilder.buildSetClause({
          $addToSet: { a: 'x', b: { c: 1 }, d: { $each: ['y', { e: 2 }] } },
        } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', IF( JSON_CONTAINS(COALESCE(JSON_EXTRACT(jdoc, '$.a'), JSON_ARRAY()), CAST(? AS JSON)), COALESCE(JSON_EXTRACT(jdoc, '$.a'), JSON_ARRAY()), JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.a'), JSON_ARRAY()), '$', ?) )), jdoc = JSON_SET(jdoc, '$.b', IF( JSON_CONTAINS(COALESCE(JSON_EXTRACT(jdoc, '$.b'), JSON_ARRAY()), CAST(? AS JSON)), COALESCE(JSON_EXTRACT(jdoc, '$.b'), JSON_ARRAY()), JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.b'), JSON_ARRAY()), '$', CAST(? AS JSON)) )), jdoc = JSON_SET(jdoc, '$.d', IF( JSON_CONTAINS(COALESCE(JSON_EXTRACT(jdoc, '$.d'), JSON_ARRAY()), CAST(? AS JSON)), COALESCE(JSON_EXTRACT(jdoc, '$.d'), JSON_ARRAY()), JSON_ARRAY_APPEND(IF( JSON_CONTAINS(COALESCE(JSON_EXTRACT(jdoc, '$.d'), JSON_ARRAY()), CAST(? AS JSON)), COALESCE(JSON_EXTRACT(jdoc, '$.d'), JSON_ARRAY()), JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.d'), JSON_ARRAY()), '$', ?) ), '$', CAST(? AS JSON)) ))",
          "params": [
            ""x"",
            "x",
            "{"c":1}",
            "{"c":1}",
            ""y"",
            "y",
            "{"e":2}",
            "{"e":2}",
          ],
        }
      `)
    })

    it('$pop', () => {
      expect(sqlBuilder.buildSetClause({ $pop: { 'a': 1, 'b.c': -1 } } as any))
        .toMatchInlineSnapshot(`
        {
          "clause": "jdoc = IF(JSON_LENGTH(JSON_EXTRACT(jdoc, '$.a')) > 0, JSON_REMOVE(jdoc, CONCAT('$.a[', JSON_LENGTH(JSON_EXTRACT(jdoc, '$.a')) - 1, ']')), jdoc), jdoc = IF(JSON_LENGTH(JSON_EXTRACT(jdoc, '$.b.c')) > 0, JSON_REMOVE(jdoc, '$.b.c[0]'), jdoc)",
          "params": [],
        }
      `)
    })

    it('$pull', () => {
      expect(
        sqlBuilder.buildSetClause({ $pull: { a: 'x', b: [1], c: null } } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', COALESCE(( SELECT JSON_ARRAYAGG(elem) FROM JSON_TABLE(COALESCE(JSON_EXTRACT(jdoc, '$.a'), JSON_ARRAY()), '$[*]' COLUMNS(elem JSON PATH '$')) t WHERE NOT JSON_CONTAINS(elem, CAST(? AS JSON)) ), JSON_ARRAY())), jdoc = JSON_SET(jdoc, '$.b', COALESCE(( SELECT JSON_ARRAYAGG(elem) FROM JSON_TABLE(COALESCE(JSON_EXTRACT(jdoc, '$.b'), JSON_ARRAY()), '$[*]' COLUMNS(elem JSON PATH '$')) t WHERE NOT JSON_CONTAINS(elem, CAST(? AS JSON)) ), JSON_ARRAY())), jdoc = JSON_SET(jdoc, '$.c', COALESCE(( SELECT JSON_ARRAYAGG(elem) FROM JSON_TABLE(COALESCE(JSON_EXTRACT(jdoc, '$.c'), JSON_ARRAY()), '$[*]' COLUMNS(elem JSON PATH '$')) t WHERE NOT JSON_CONTAINS(elem, CAST(? AS JSON)) ), JSON_ARRAY()))",
          "params": [
            ""x"",
            "[1]",
            "null",
          ],
        }
      `)
    })

    it('$pullAll', () => {
      expect(sqlBuilder.buildSetClause({ $pullAll: { a: ['x', 'y'] } } as any))
        .toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', COALESCE(( SELECT JSON_ARRAYAGG(elem) FROM JSON_TABLE(COALESCE(JSON_EXTRACT(jdoc, '$.a'), JSON_ARRAY()), '$[*]' COLUMNS(elem JSON PATH '$')) t WHERE NOT (elem MEMBER OF (CAST(? AS JSON))) ), JSON_ARRAY()))",
          "params": [
            "["x","y"]",
          ],
        }
      `)
    })

    it('$rename', () => {
      expect(
        sqlBuilder.buildSetClause({
          $rename: { 'a': 'b', 'c.d': 'e.f' },
        } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = IF( JSON_CONTAINS_PATH(jdoc, 'one', '$.a'), JSON_REMOVE( JSON_SET(jdoc, '$.b', JSON_EXTRACT(jdoc, '$.a')), '$.a'), jdoc), jdoc = IF( JSON_CONTAINS_PATH(jdoc, 'one', '$.c.d'), JSON_REMOVE( JSON_SET(jdoc, '$.e.f', JSON_EXTRACT(jdoc, '$.c.d')), '$.c.d'), jdoc)",
          "params": [],
        }
      `)
    })

    it('a mixed update in key order', () => {
      expect(
        sqlBuilder.buildSetClause({
          $inc: { a: 1 },
          $setOnInsert: { z: 1 },
          $set: { b: 2 },
          $push: { c: 3 },
        } as any)
      ).toMatchInlineSnapshot(`
        {
          "clause": "jdoc = JSON_SET(jdoc, '$.a', (CASE WHEN JSON_TYPE(JSON_EXTRACT(jdoc, '$.a')) IN ('INTEGER', 'DOUBLE', 'DECIMAL') THEN JSON_EXTRACT(jdoc, '$.a') + 0 ELSE 0 END) + ?), jdoc = JSON_SET(jdoc, '$.b', ?), jdoc = JSON_SET(jdoc, '$.c', JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(jdoc, '$.c'), JSON_ARRAY()), '$', ?))",
          "params": [
            1,
            2,
            3,
          ],
        }
      `)
    })

    it('rejects an unknown operator', () => {
      expect(() =>
        sqlBuilder.buildSetClause({ $set: { a: 1 }, $mul: { a: 2 } } as any)
      ).toThrowErrorMatchingInlineSnapshot(
        `"Unsupported operator: $mul. Supported operators: $set, $setOnInsert, $unset, $inc, $push, $addToSet, $pop, $pull, $pullAll, $rename."`
      )
    })

    it('rejects an invalid $pop', () => {
      expect(() =>
        sqlBuilder.buildSetClause({ $pop: { a: 2 } } as any)
      ).toThrowErrorMatchingInlineSnapshot(
        `"$pop value for field "a" must be 1 (remove last) or -1 (remove first)."`
      )
    })

    it('rejects a $pull predicate', () => {
      expect(() =>
        sqlBuilder.buildSetClause({ $pull: { a: { b: 1 } } } as any)
      ).toThrowErrorMatchingInlineSnapshot(
        `"$pull with a query predicate is not supported for field "a". Only scalar values are supported."`
      )
    })

    it('rejects a $pullAll that is not an array', () => {
      expect(() =>
        sqlBuilder.buildSetClause({ $pullAll: { a: 'x' } } as any)
      ).toThrowErrorMatchingInlineSnapshot(
        `"$pullAll value for field "a" must be an array."`
      )
    })
  })
})
