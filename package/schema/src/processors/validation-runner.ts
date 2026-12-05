import SchemaConfig from '../config'
import { SchemaIteratorCallback } from '../iterator'
import { SchemaLimitTracker, SchemaValidationLimits } from '../limits'
import type {
  Schema,
  SchemaPaths,
  SchemaValidationMeta,
  SchemaValidationResult,
} from '../schema'

type SchemaIteratorCallbackOpts = Parameters<SchemaIteratorCallback>[0]

/**
 * SchemaValidationRunner
 *
 * Walks an object, a set of paths or a query and validates each field through
 * schema.validateField, within the schema's validation limits.
 */
export class SchemaValidationRunner {
  private static readonly VALIDATE_BATCH_SIZE = 1000

  constructor(private schema: Schema) {}

  /**
   * Run the collected validation tasks in batches so only a bounded number of
   * validators are in flight, however many nodes the input has.
   */
  private async runBounded<T>(
    tasks: T[],
    run: (task: T) => Promise<void>
  ): Promise<void> {
    for (
      let from = 0;
      from < tasks.length;
      from += SchemaValidationRunner.VALIDATE_BATCH_SIZE
    ) {
      await Promise.all(
        tasks
          .slice(from, from + SchemaValidationRunner.VALIDATE_BATCH_SIZE)
          .map(run)
      )
    }
  }

  private reportLimits(
    tracker: SchemaLimitTracker,
    meta: SchemaValidationMeta
  ) {
    if (tracker.nodeBudgetExceeded) {
      meta.errors['$root'] = [
        `Too many fields to validate (limit ${tracker.limits.maxNodes})`,
      ]
    }
    tracker.rejectedPaths.forEach((path) => {
      meta.errors[path] = [
        `${path} must contain no more than ${tracker.limits.maxCollectionSize} items`,
      ]
    })
  }

  async validate(
    object: any,
    config?: SchemaConfig
  ): Promise<SchemaValidationResult> {
    this.schema.init()
    var meta: SchemaValidationMeta = { errors: {} }
    config = config ? config : {}

    const tracker = new SchemaLimitTracker(
      SchemaValidationLimits.resolve(config, this.schema.config)
    )
    const tasks: Array<{ opts: SchemaIteratorCallbackOpts; value: any }> = []
    this.schema.schemaIterator.iterate(
      object,
      (opts) => {
        const { container, fieldName } = opts
        tasks.push({
          opts,
          value: container ? container[fieldName] : undefined,
        })
      },
      {
        // If the spec is for related data we do not validate
        // - this data will be stripped before any insertion or updating to persistence
        skipTransients: true,
        limitTracker: tracker,
      }
    )

    await this.runBounded(tasks, async ({ opts, value }) => {
      const { spec, specParent, fieldName, container, path } = opts
      try {
        const validated = await this.schema.validateField({
          spec,
          specParent,
          fieldName,
          value,
          path,
          config,
          meta,
          mapperMeta: opts.meta,
        })
        if (container) container[fieldName] = validated
      } catch (e) {
        throw new Error(
          'Validate field failed at "' + path + '": ' + e.toString()
        )
      }
    })

    this.reportLimits(tracker, meta)
    meta.isValid = Object.keys(meta.errors).length == 0

    return meta
  }

  async validatePaths(
    paths: SchemaPaths | Array<SchemaPaths>,
    config?: SchemaConfig,
    meta?: SchemaValidationMeta
  ): Promise<SchemaValidationResult> {
    this.schema.init()
    var meta = meta ? meta : { errors: {} }
    var objects = Array.isArray(paths) ? paths : [paths]
    config = config ? config : {}

    const tracker = new SchemaLimitTracker(
      SchemaValidationLimits.resolve(config, this.schema.config)
    )
    const tasks: Array<{ opts: SchemaIteratorCallbackOpts; value: any }> = []
    this.schema.schemaIterator.iteratePaths(
      objects,
      (opts) => {
        const { container, fieldName } = opts
        tasks.push({
          opts,
          value: container ? container[fieldName] : undefined,
        })
      },
      {
        // If the spec is for related data we do not validate
        // - this data will be stripped before any insertion or updating to persistence
        skipTransients: true,
        limitTracker: tracker,
      }
    )

    await this.runBounded(tasks, async ({ opts, value }) => {
      const { spec, specParent, fieldName, container, path } = opts
      try {
        opts.meta.root = container
        const validated = await this.schema.validateField({
          spec,
          specParent,
          fieldName,
          value,
          path,
          config,
          meta,
          mapperMeta: opts.meta,
        })
        if (container) container[fieldName] = validated
      } catch (e) {
        throw new Error(
          'Validate field failed at "' + path + '": ' + e.toString()
        )
      }
    })

    this.reportLimits(tracker, meta)
    meta.isValid = Object.keys(meta.errors).length == 0

    return meta
  }

  async validateQuery(
    query: any,
    config?: SchemaConfig
  ): Promise<SchemaValidationResult> {
    this.schema.init()
    var meta = meta ? meta : { errors: {} }
    config = config ? config : {}
    // This is a query - we are expecting fields which are not defined
    // - We don't want those to trigger an error so disabled strict validation
    config.strict = false

    const tracker = new SchemaLimitTracker(
      SchemaValidationLimits.resolve(config, this.schema.config)
    )
    const limited = { skipTransients: true, limitTracker: tracker }
    const tasks: Array<{
      opts: SchemaIteratorCallbackOpts
      value: any
      queryPathContainer: any
      queryPathFieldName: any
    }> = []
    this.schema.schemaIterator.mapQueryPaths(
      query,
      (path, queryPathFieldName, queryPathContainer) => {
        var paths = {}
        paths[path] = queryPathContainer[queryPathFieldName]
        this.schema.schemaIterator.iteratePaths(
          paths,
          (opts) => {
            const { container, fieldName } = opts
            tasks.push({
              opts,
              value: container ? container[fieldName] : undefined,
              queryPathContainer,
              queryPathFieldName,
            })
          },
          limited
        )
      },
      limited
    )

    await this.runBounded(
      tasks,
      async ({ opts, value, queryPathContainer, queryPathFieldName }) => {
        const { spec, specParent, fieldName, path } = opts
        const validated = await this.schema.validateField({
          spec,
          specParent,
          fieldName,
          value,
          path,
          config,
          meta,
        })
        if (queryPathContainer)
          queryPathContainer[queryPathFieldName] = validated
      }
    )

    this.reportLimits(tracker, meta)
    meta.isValid = Object.keys(meta.errors).length == 0

    return meta
  }
}

export default SchemaValidationRunner
