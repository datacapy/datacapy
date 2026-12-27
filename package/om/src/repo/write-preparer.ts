import clone = require('clone')
import { QuerySelection, QueryUpdate, BulkWriteOp } from 'data-source/interface'
import Schema, { SchemaValidationResult } from '@datacapy/schema'
import { RepoErrorValidation } from './error'
import type { RepoQueryGuard } from './query-guard'
// Type only: repo.ts imports this file, so a value import would be a cycle
import type { Repo } from './repo'

// Prepares writes for the datasource: strips, filters, encrypts and validates. Nested
// preparation goes back through the repo so subclass overrides still apply.
export class RepoWritePreparer<T> {
  constructor(
    private repo: Repo<T>,
    private queryGuard: RepoQueryGuard
  ) {}

  async insertOne(doc: Partial<T>, options?): Promise<Partial<T>> {
    this.repo.initSchema()
    if (this.repo.schema == undefined) {
      throw new Error('No schema provided')
    }

    doc = clone(doc) // We use clone() to make a copy of the original arg
    doc = this.repo.stripTransients(doc)

    if (options && options.filterPrivate) {
      doc = this.repo.schema.filterPrivate(doc, 'write')
    }

    doc = await this.repo.schema.applyEncrypt(doc)

    var validateResult = await this.repo.schema.validate(doc)
    if (!validateResult.isValid) {
      throw new RepoErrorValidation(validateResult.errors)
    }

    return doc
  }

  async update(
    filter: QuerySelection,
    update: QueryUpdate,
    options?
  ): Promise<{
    f: QuerySelection
    u: QueryUpdate
    o?
  }> {
    this.repo.initSchema()
    filter = clone(filter)
    update = clone(update)
    var promises: Promise<SchemaValidationResult>[] = []
    var validateResult = {} as SchemaValidationResult
    var validateResultQuery = {}
    var validateResultUpdate = {}
    filter = filter ? filter : {}
    filter = this.queryGuard.applySoftDeleteFilter(filter, options)
    this.queryGuard.rejectUnknownQueryKeys(filter)

    if (update && update.$set) {
      update.$set = this.repo.stripTransients(
        update.$set as Partial<T>,
        'iteratePaths'
      )
      if (options?.filterPrivate && this.repo.schema) {
        update.$set = this.repo.schema.filterPrivate(
          update.$set,
          'write',
          'iteratePaths'
        )
      }
    }

    if (update && update.$setOnInsert) {
      update.$setOnInsert = this.repo.stripTransients(
        update.$setOnInsert as Partial<T>,
        'iteratePaths'
      )
      if (options?.filterPrivate && this.repo.schema) {
        update.$setOnInsert = this.repo.schema.filterPrivate(
          update.$setOnInsert,
          'write',
          'iteratePaths'
        )
      }
    }

    if (this.repo.schema) {
      if (update && update.$set) {
        update.$set = await this.repo.schema.applyEncryptPaths(
          update.$set as Record<string, any>
        )
      }
      if (update && update.$setOnInsert) {
        update.$setOnInsert = await this.repo.schema.applyEncryptPaths(
          update.$setOnInsert as Record<string, any>
        )
      }
      promises.push(
        this.repo.schema.validateQuery(filter).then((result) => {
          return (validateResultQuery = result)
        })
      )
      if (update && update.$set) {
        promises.push(
          this.repo.schema.validatePaths(update.$set).then((result) => {
            return (validateResultUpdate = result)
          })
        )
      }
      if (update && update.$setOnInsert) {
        promises.push(
          this.repo.schema.validatePaths(update.$setOnInsert).then((result) => {
            validateResultUpdate = Schema.mergeValidationResults([
              validateResultUpdate,
              result,
            ])
            return validateResultUpdate
          })
        )
      }
    }

    await Promise.all(promises)
    validateResult = Schema.mergeValidationResults([
      validateResultQuery,
      validateResultUpdate,
    ])
    if (!validateResult.isValid) {
      throw new RepoErrorValidation(validateResult.errors)
    }

    return {
      f: filter,
      u: update,
      o: options,
    }
  }

  async delete(
    filter: QuerySelection,
    options?
  ): Promise<{ f: QuerySelection; o? }> {
    this.repo.initSchema()
    options = options ? options : {}
    filter = filter ? filter : {}
    this.queryGuard.rejectUnknownQueryKeys(filter)
    if (this.repo.schema) {
      var validateResult = await this.repo.schema.validateQuery(filter)
      if (!validateResult.isValid) {
        let error = new RepoErrorValidation(
          'One or more fields failed validation'
        )
        error.validationErrors = validateResult.errors
        throw error
      }
    }
    return {
      f: filter,
      o: options,
    }
  }

  async bulkWrite(
    ops: BulkWriteOp<Partial<T>>[],
    options?
  ): Promise<BulkWriteOp[]> {
    const preparedOps: BulkWriteOp[] = []
    // Sequential loop: each _prepare helper throws as soon as its own op fails validation, so
    // the first invalid op (by array index) stops the loop before any later op is even prepared
    // and before dataSource.bulkWrite is ever called - stronger than "first DB-level failure
    // rolls back" since no partial DB work happens on a validation failure at all.
    for (const op of ops) {
      if ('insertOne' in op) {
        const document = await this.repo._insertOnePrepare(
          op.insertOne.document,
          options
        )
        preparedOps.push({ insertOne: { document } })
      } else if ('updateOne' in op) {
        const { f, u } = await this.repo._updatePrepare(
          op.updateOne.filter,
          op.updateOne.update,
          options
        )
        preparedOps.push({ updateOne: { filter: f, update: u } })
      } else if ('updateMany' in op) {
        const { f, u } = await this.repo._updatePrepare(
          op.updateMany.filter,
          op.updateMany.update,
          options
        )
        preparedOps.push({ updateMany: { filter: f, update: u } })
      } else if ('deleteOne' in op) {
        if (this.repo.config.softDelete && !options?.forceHardDelete) {
          const { f, u } = await this.repo._updatePrepare(
            op.deleteOne.filter,
            { $set: { deletedAt: new Date() } },
            options
          )
          preparedOps.push({ updateOne: { filter: f, update: u } })
        } else {
          const { f } = await this.repo._deletePrepare(
            op.deleteOne.filter,
            options
          )
          preparedOps.push({ deleteOne: { filter: f } })
        }
      } else if ('deleteMany' in op) {
        if (this.repo.config.softDelete && !options?.forceHardDelete) {
          const { f, u } = await this.repo._updatePrepare(
            op.deleteMany.filter,
            { $set: { deletedAt: new Date() } },
            options
          )
          preparedOps.push({ updateMany: { filter: f, update: u } })
        } else {
          const { f } = await this.repo._deletePrepare(
            op.deleteMany.filter,
            options
          )
          preparedOps.push({ deleteMany: { filter: f } })
        }
      } else {
        throw new Error('Unsupported bulkWrite operation')
      }
    }
    return preparedOps
  }
}
