import { SchemaIterator, SchemaIteratorMeta } from './iterator'
import SchemaConfig from './config'
import SchemaSpec from './spec'
import SchemaInquisitor from './inquisitor'
import SchemaFieldTypeCaster from './processors/field-type-caster'
import SchemaFieldFilter from './processors/field-filter'
import SchemaFieldValidator from './processors/field-validator'
import SchemaTransientProcessor from './processors/transient-processor'
import SchemaFieldPrivateFilter from './processors/field-private-filter'
import SchemaEncryptionProcessor from './processors/encryption-processor'
import SchemaValidationRunner from './processors/validation-runner'
import { BuilderBase } from './builder/builder-base'
import { BuilderSchema } from './builder/builder-schema'
import type { HasBuilderFields, HasSpec, SpecInput } from './builder/infer'

export interface SchemaValidationMeta {
  errors?: any
  isValid?: boolean
}

export interface SchemaValidationResult {
  errors?: { [path: string]: string[] | { [path: string]: string[] } }
  isValid?: boolean
}

export interface SchemaPaths {
  [key: string]: any
}

export interface SchemaQuery {
  $eq?: any
  $lt?: any
  $gt?: any
  $in?: Array<any>
  $nin?: Array<any>
  $and?: SchemaQuery | Array<SchemaQuery>
  $or?: SchemaQuery | Array<SchemaQuery>
  [key: string]: SchemaQuery | Array<SchemaQuery> | any
}

/** A validation and casting schema. Build the spec with `SchemaBuilder` and pass the builder in. */
export class Schema<S = any> implements HasSpec<S>, HasBuilderFields<S> {
  /** Type-only: the schema spec this schema was built from. Read by `Infer`. */
  declare readonly _spec: S

  /**
   * A base class for a schema defined in one place: the class carries the
   * spec type, so no separate exported spec object is needed.
   *
   *   class SchemaNote extends Schema.from(sb.schema('note').shape({ ... })) {}
   */
  static from<S extends SpecInput>(
    builder: BuilderSchema<S>
  ): new () => Schema<S> {
    return class extends Schema<S> {
      constructor() {
        super(builder)
      }
    }
  }

  private builders: SpecInput = {}

  config: SchemaConfig
  name: string
  spec: SchemaSpec
  constructors: { [key: string]: any }
  schemas: { [key: string]: Schema }
  schemaIterator: SchemaIterator
  private fieldTypeCaster?: SchemaFieldTypeCaster
  private fieldFilter?: SchemaFieldFilter
  private fieldValidator?: SchemaFieldValidator
  private transientProcessor?: SchemaTransientProcessor
  private fieldPrivateFilter?: SchemaFieldPrivateFilter
  private encryptionProcessor?: SchemaEncryptionProcessor
  private validationRunner?: SchemaValidationRunner

  constructor(
    spec?: SchemaSpec | BuilderBase | BuilderSchema<S>,
    options?: SchemaConfig
  ) {
    this.config = options == undefined ? {} : options
    this.config.name = this.config.name ? this.config.name : ''
    this.config.spec = spec ? this.resolveSpec(spec) : {}
    if (spec instanceof BuilderSchema)
      this.builders = spec.getFields() as SpecInput
    this.config.constructors = this.config.constructors
      ? this.config.constructors
      : {}
    this.config.schemas = this.config.schemas ? this.config.schemas : {}

    this.name = this.config.name
      ? this.config.name
      : this.config.spec.$name
        ? this.config.spec.$name
        : this.constructor.name
    this.spec = this.config.spec ? this.config.spec : {}

    this.constructors = {}
    if (this.config.constructors) this.addConstructors(this.config.constructors)

    this.schemas = {}
    if (this.config.schemas) this.addSchemas(this.config.schemas)

    this.schemaIterator = null
  }

  /**
   * Accept a schema builder wherever a spec is expected, building it here so
   * callers do not need a trailing build().
   */
  private resolveSpec(
    spec: SchemaSpec | BuilderBase | BuilderSchema
  ): SchemaSpec {
    if (spec instanceof BuilderSchema) return spec.build()
    return BuilderBase.resolve(spec)
  }

  /** The builders this schema was made from; empty for a plain spec. */
  builderFields(): S {
    return this.builders as S
  }

  init() {
    if (!this.schemaIterator) {
      this.schemaIterator = new SchemaIterator(this.spec, this.config)
      this.schemaIterator.addSchemas(this.schemas)
      this.schemaIterator.init()
    }
  }

  getName() {
    return this.name
  }

  setName(name: string) {
    this.name = name
  }

  getMapper(): SchemaIterator {
    // We need the normalised spec
    // - so we must initialise the SchemaIterator
    this.init()
    return this.schemaIterator
  }

  getSpec(): SchemaSpec {
    return this.getMapper().getSpec()
  }

  setSpec(spec: SchemaSpec) {
    this.spec = spec
  }

  getInquisitor(): SchemaInquisitor {
    return new SchemaInquisitor(this)
  }

  private getFieldTypeCaster(): SchemaFieldTypeCaster {
    if (!this.fieldTypeCaster) {
      this.fieldTypeCaster = new SchemaFieldTypeCaster()
    }
    return this.fieldTypeCaster
  }

  private getFieldFilter(): SchemaFieldFilter {
    if (!this.fieldFilter) {
      this.fieldFilter = new SchemaFieldFilter(this.getFieldTypeCaster())
    }
    return this.fieldFilter
  }

  private getFieldValidator(): SchemaFieldValidator {
    if (!this.fieldValidator) {
      this.fieldValidator = new SchemaFieldValidator(
        this.config,
        this.getFieldTypeCaster(),
        this.getFieldFilter()
      )
    }
    return this.fieldValidator
  }

  private getTransientProcessor(): SchemaTransientProcessor {
    if (!this.transientProcessor) {
      this.transientProcessor = new SchemaTransientProcessor(
        this.getFieldTypeCaster()
      )
    }
    return this.transientProcessor
  }

  private getFieldPrivateFilter(): SchemaFieldPrivateFilter {
    if (!this.fieldPrivateFilter) {
      this.fieldPrivateFilter = new SchemaFieldPrivateFilter()
    }
    return this.fieldPrivateFilter
  }

  private getEncryptionProcessor(): SchemaEncryptionProcessor {
    if (!this.encryptionProcessor) {
      this.encryptionProcessor = new SchemaEncryptionProcessor(this)
    }
    return this.encryptionProcessor
  }

  private getValidationRunner(): SchemaValidationRunner {
    if (!this.validationRunner) {
      this.validationRunner = new SchemaValidationRunner(this)
    }
    return this.validationRunner
  }

  addConstructor(value) {
    this.constructors[value.alias !== undefined ? value.alias : value.name] =
      value
  }

  getConstructor(constructorName) {
    return this.constructors[constructorName]
      ? this.constructors[constructorName]
      : null
  }

  addConstructors(constructors) {
    if (constructors) {
      // Could be an array of constructor functions or a object map
      var constructorsArray = Array.isArray(constructors)
        ? constructors
        : Object.keys(constructors).map((name) => constructors[name])
      constructorsArray.forEach((construct) => {
        if (typeof construct == 'function') this.addConstructor(construct)
      })
    }
  }

  addSchema(schema: Schema) {
    this.schemas[schema.getName()] = schema
  }

  addSchemas(schemas: Array<Schema> | { [key: string]: Schema }) {
    if (schemas) {
      // Could be an array of schema objects or a object map
      var schemasArray = Array.isArray(schemas)
        ? schemas
        : Object.keys(schemas).map((name) => schemas[name])
      schemasArray.forEach((schema) => {
        if (schema instanceof Schema) this.addSchema(schema)
      })
    }
  }

  applyTransients(object: any) {
    this.init()
    return this.getTransientProcessor().applyTransients(
      object,
      this.schemaIterator,
      this.constructors,
      this.schemas,
      this.name
    )
  }

  stripTransients(object: any, iteratorType?: string): any {
    this.init()
    return this.getTransientProcessor().stripTransients(
      object,
      this.schemaIterator,
      iteratorType
    )
  }

  stripFunctions(obj) {
    return this.getTransientProcessor().stripFunctions(obj)
  }

  /**
   * Validates a whole document, or an array of them, casting values to their declared types.
   * Resolves with `{ isValid, errors }`: it does not throw for invalid data.
   */
  async validate(
    object: any,
    config?: SchemaConfig
  ): Promise<SchemaValidationResult> {
    return this.getValidationRunner().validate(object, config)
  }

  /** Validates only the given paths, as for an update. Fields not named are not required. */
  async validatePaths(
    paths: SchemaPaths | Array<SchemaPaths>,
    config?: SchemaConfig,
    meta?: SchemaValidationMeta
  ): Promise<SchemaValidationResult> {
    return this.getValidationRunner().validatePaths(paths, config, meta)
  }

  /** Validates a MongoDB style query against the field types. */
  async validateQuery(
    query: any,
    config?: SchemaConfig
  ): Promise<SchemaValidationResult> {
    return this.getValidationRunner().validateQuery(query, config)
  }

  /** Removes `private()` fields. Use mode `'read'` for output and `'write'` for client input. */
  filterPrivate(object: any, mode?: boolean | string, iteratorType?: string) {
    this.init()
    return this.getFieldPrivateFilter().filterPrivate(
      object,
      this.schemaIterator,
      mode,
      iteratorType
    )
  }

  specToFieldType(spec, value) {
    return this.getFieldTypeCaster().specToFieldType(spec, value)
  }

  async validateField(opts: {
    spec: SchemaSpec
    specParent: SchemaSpec
    fieldName: string | number
    value: any
    path: string | number
    config?: SchemaConfig
    meta?: SchemaValidationMeta
    mapperMeta?: SchemaIteratorMeta
  }) {
    return this.getFieldValidator().validateField(opts)
  }

  async filterField(opts: {
    spec: SchemaSpec
    specParent: SchemaSpec
    fieldName: string | number
    value: any
    path: string | number
    config?: SchemaConfig
    meta?: SchemaValidationMeta
    mapperMeta?: SchemaIteratorMeta
  }) {
    return this.getFieldFilter().filterField(opts)
  }

  typeCast(requiredType: any, value, path?, meta?: SchemaValidationMeta) {
    return this.getFieldTypeCaster().typeCast(requiredType, value, path, meta)
  }

  static appendError(meta: SchemaValidationMeta, path, error) {
    var errors = Array.isArray(meta.errors[path]) ? meta.errors[path] : []
    errors.push(error)
    meta.errors[path] = errors
  }

  static isNull(value: any) {
    var result =
      value === null ||
      // The string value NULL or null are treated as a literal null
      (typeof value == 'string' && value.toLowerCase() == 'null')

    return result
  }

  static mergeValidationResults(
    results: Array<SchemaValidationResult>
  ): SchemaValidationResult {
    results = Array.isArray(results) ? results : []
    var finalResult = { errors: {} } as SchemaValidationResult
    results.forEach((result) => {
      if (result.errors) Object.assign(finalResult.errors, result.errors)
    })
    finalResult.isValid = Object.keys(finalResult.errors).length == 0
    return finalResult
  }

  async applyFilters<T extends any>(
    object: T,
    config?: SchemaConfig
  ): Promise<T> {
    return this.getFieldFilter().applyFilters(this, object, config)
  }

  /**
   * Like applyFilters, but only walks the fields actually present in the given
   * object (e.g. a partial $set update payload) instead of the full schema shape
   * - so it does not apply defaultValue filters for fields absent from the object
   */
  async applyFiltersPaths<T extends Record<string, any>>(
    paths: T,
    config?: SchemaConfig
  ): Promise<T> {
    return this.getFieldFilter().applyFiltersPaths(this, paths, config)
  }

  async applyEncrypt<T>(object: T): Promise<T> {
    return this.getEncryptionProcessor().applyEncrypt(object)
  }

  async applyEncryptPaths<T extends Record<string, any>>(paths: T): Promise<T> {
    return this.getEncryptionProcessor().applyEncryptPaths(paths)
  }

  /**
   * Decrypt encrypted fields in place. `include: 'eager'` (the default) only
   * touches fields declared `.encrypt({ eager: true })`; `'all'` decrypts
   * every encrypted field.
   */
  async applyDecrypt<T>(
    object: T,
    options: { include?: 'eager' | 'all' } = {}
  ): Promise<T> {
    return this.getEncryptionProcessor().applyDecrypt(object, options)
  }
}

export default Schema
