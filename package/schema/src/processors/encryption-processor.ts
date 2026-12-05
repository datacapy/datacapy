import SchemaSpec from '../spec'
import type { SchemaEncryptionService } from '../encryption'
// Type only: schema.ts imports this file, so a value import would be a cycle
import type { Schema } from '../schema'

/**
 * SchemaEncryptionProcessor
 *
 * Encrypts and decrypts the fields a schema marks with the encrypt filter, in place.
 */
export class SchemaEncryptionProcessor {
  constructor(private schema: Schema) {}

  async applyEncrypt<T>(object: T): Promise<T> {
    this.schema.init()
    const promises: Promise<void>[] = []
    this.schema.schemaIterator.iterate(object, (opts) => {
      this.encryptField(opts.spec, opts.container, opts.fieldName, promises)
    })
    await Promise.all(promises)
    return object
  }

  async applyEncryptPaths<T extends Record<string, any>>(paths: T): Promise<T> {
    this.schema.init()
    const promises: Promise<void>[] = []
    this.schema.schemaIterator.iteratePaths(
      paths,
      (opts) => {
        this.encryptField(opts.spec, opts.container, opts.fieldName, promises)
      },
      { skipTransients: true }
    )
    await Promise.all(promises)
    return paths
  }

  async applyDecrypt<T>(
    object: T,
    options: { include?: 'eager' | 'all' } = {}
  ): Promise<T> {
    this.schema.init()
    const include = options.include ?? 'eager'
    const promises: Promise<void>[] = []
    this.schema.schemaIterator.iterate(object, (opts) => {
      const { spec, fieldName, container } = opts
      if (!spec?.$filter?.encrypt) return
      if (include === 'eager' && !this.isEagerEncrypt(spec)) return
      if (
        !container ||
        container[fieldName] == null ||
        container[fieldName] === ''
      )
        return
      const service = this.requireService(fieldName)
      promises.push(
        (async () => {
          container[fieldName] = await service.decrypt(
            String(container[fieldName])
          )
        })()
      )
    })
    await Promise.all(promises)
    return object
  }

  private encryptField(
    spec: SchemaSpec,
    container: any,
    fieldName: string | number,
    promises: Promise<void>[]
  ): void {
    if (!spec?.$filter?.encrypt) return
    if (!container || container[fieldName] == null) return
    const service = this.requireService(fieldName)
    if (service.isEncrypted?.(String(container[fieldName]))) return
    promises.push(
      (async () => {
        container[fieldName] = await service.encrypt(
          String(container[fieldName])
        )
      })()
    )
  }

  private requireService(fieldName: string | number): SchemaEncryptionService {
    const service = this.schema.config.encryptionService
    if (!service) {
      throw new Error(
        `Encryption required for field "${String(fieldName)}" but no encryptionService configured in schema`
      )
    }
    return service
  }

  private isEagerEncrypt(spec: SchemaSpec): boolean {
    const encrypt = spec.$filter?.encrypt
    return typeof encrypt === 'object' && encrypt.eager === true
  }
}

export default SchemaEncryptionProcessor
