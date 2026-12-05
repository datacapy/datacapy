// cspell:ignore enc
import Schema from './schema'

// Behaviour that differs between Schema's validate, filter and encrypt entry points
describe('Schema processing entry points', () => {
  const service = {
    encrypt: jest.fn(async (value: string) => `enc:${value}`),
    decrypt: jest.fn(async (value: string) => value.replace(/^enc:/, '')),
    isEncrypted: (value: string) => value.startsWith('enc:'),
  }
  const spec = () => ({
    lazy: { $type: String, $filter: { encrypt: true } },
    eager: { $type: String, $filter: { encrypt: { eager: true } } },
    plain: String,
    related: { $type: String, $relation: 'other' },
  })
  const makeSchema = () => new Schema(spec(), { encryptionService: service })

  // The methods under test have different generic signatures, so call them by name
  const run = (schema: Schema, method: keyof Schema, ...args: unknown[]) =>
    (schema[method] as (...a: unknown[]) => Promise<unknown>).apply(
      schema,
      args
    )

  beforeEach(() => {
    service.encrypt.mockClear()
    service.decrypt.mockClear()
  })

  describe('encryption', () => {
    it.each(['applyEncrypt', 'applyEncryptPaths'] as const)(
      '%s encrypts marked fields and skips null and already encrypted values',
      async (method) => {
        const doc = { lazy: 'a', eager: 'enc:b', plain: 'c', related: 'd' }

        const result = await run(makeSchema(), method, doc)

        expect(result).toBe(doc)
        expect(result).toEqual({
          lazy: 'enc:a',
          eager: 'enc:b',
          plain: 'c',
          related: 'd',
        })
        await run(makeSchema(), method, { lazy: null })
        expect(service.encrypt).toHaveBeenCalledTimes(1)
      }
    )

    it.each(['applyEncrypt', 'applyEncryptPaths'] as const)(
      '%s encrypts an empty string',
      async (method) => {
        expect(await run(makeSchema(), method, { lazy: '' })).toEqual({
          lazy: 'enc:',
        })
      }
    )

    it('applyDecrypt decrypts eager fields only unless asked for all', async () => {
      const doc = () => ({ lazy: 'enc:a', eager: 'enc:b' })

      expect(await makeSchema().applyDecrypt(doc())).toEqual({
        lazy: 'enc:a',
        eager: 'b',
      })
      expect(
        await makeSchema().applyDecrypt(doc(), { include: 'all' })
      ).toEqual({ lazy: 'a', eager: 'b' })
    })

    it('applyDecrypt skips empty strings', async () => {
      await makeSchema().applyDecrypt({ eager: '' }, { include: 'all' })

      expect(service.decrypt).not.toHaveBeenCalled()
    })

    it.each(['applyEncrypt', 'applyEncryptPaths', 'applyDecrypt'] as const)(
      '%s rejects when no encryption service is configured',
      async (method) => {
        const schema = new Schema(spec())

        await expect(run(schema, method, { eager: 'a' })).rejects.toThrow(
          'Encryption required for field "eager" but no encryptionService configured in schema'
        )
      }
    )
  })

  describe('filtering', () => {
    const filteredFields = async (
      method: 'applyFilters' | 'applyFiltersPaths'
    ) => {
      const schema = makeSchema()
      const spy = jest.spyOn(schema, 'filterField')
      await run(schema, method, { plain: 'a', related: 'b' })
      return spy.mock.calls.map(([opts]) => opts.fieldName)
    }

    it('applyFilters visits transient fields', async () => {
      expect(await filteredFields('applyFilters')).toContain('related')
    })

    it('applyFiltersPaths skips transient fields', async () => {
      const fields = await filteredFields('applyFiltersPaths')

      expect(fields).toContain('plain')
      expect(fields).not.toContain('related')
    })

    // The full-shape walk reaches the root first, whose path is empty
    it.each([
      ['applyFilters', ''],
      ['applyFiltersPaths', 'plain'],
    ] as const)(
      '%s wraps a field error with its path',
      async (method, path) => {
        const schema = makeSchema()
        jest.spyOn(schema, 'filterField').mockRejectedValue(new Error('boom'))

        await expect(run(schema, method, { plain: 'a' })).rejects.toThrow(
          `Filter field failed at "${path}": Error: boom`
        )
      }
    )
  })

  describe('validation', () => {
    // The full-shape walk reaches the root first, whose path is empty
    it.each([
      ['validate', ''],
      ['validatePaths', 'plain'],
    ] as const)(
      '%s wraps a field error with its path',
      async (method, path) => {
        const schema = new Schema({ plain: String })
        jest.spyOn(schema, 'validateField').mockRejectedValue(new Error('boom'))

        await expect(run(schema, method, { plain: 'a' })).rejects.toThrow(
          `Validate field failed at "${path}": Error: boom`
        )
      }
    )

    it('validateQuery does not wrap a field error', async () => {
      const schema = new Schema({ plain: String })
      jest.spyOn(schema, 'validateField').mockRejectedValue(new Error('boom'))

      await expect(schema.validateQuery({ plain: 'a' })).rejects.toThrow(
        /^boom$/
      )
    })

    it('validatePaths sets meta.root to the container', async () => {
      const schema = new Schema({ plain: String })
      const spy = jest.spyOn(schema, 'validateField')
      const paths = { plain: 'a' }

      await schema.validatePaths(paths)

      expect(spy.mock.calls[0][0].mapperMeta.root).toBe(paths)
    })

    it('validateQuery passes no mapper meta', async () => {
      const schema = new Schema({ plain: String })
      const spy = jest.spyOn(schema, 'validateField')

      await schema.validateQuery({ plain: 'a' })

      expect(spy.mock.calls[0][0].mapperMeta).toBeUndefined()
    })

    it('validateQuery turns strict off on the config object passed in', async () => {
      const config = { strict: true }

      await new Schema({ plain: String }).validateQuery({ other: 1 }, config)

      expect(config.strict).toBe(false)
    })

    it.each(['validate', 'validatePaths'] as const)(
      '%s leaves the config object alone',
      async (method) => {
        const config = { strict: true }

        await run(new Schema({ plain: String }), method, { plain: 'a' }, config)

        expect(config.strict).toBe(true)
      }
    )
  })
})
