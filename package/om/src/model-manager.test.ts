import ModelManager from 'model-manager'
import Repo from 'repo'
import Service from 'service'
import DataSourceMemory from 'data-source/memory'
import DataSourceDynamic from 'data-source/dynamic'
import { DataSourceContext } from 'data-source/context'
import Schema from '@datacapy/schema'

function modelManagerWithDefault(): ModelManager {
  const modelManager = new ModelManager({ defaultDataSource: 'db' })
  modelManager.addDataSource('db', new DataSourceMemory({}))
  return modelManager
}

describe('ModelManager', () => {
  describe('init()', () => {
    describe('loadDataSources()', () => {
      it('should inject named datasource into each repo', async () => {
        const person = new Repo({ name: 'person', dataSource: 'db' })
        expect(person.dataSource).toBeUndefined()

        const modelManager = new ModelManager()
        const dataSource = new DataSourceMemory({})
        modelManager.dataSources = { db: dataSource }
        modelManager.addRepo(person)
        await modelManager.init()

        expect(person.dataSource).toEqual(dataSource)
      })
      it('should set config.dataSource to the default datasource name when a repo declares none, so repo.transaction() can resolve it', async () => {
        const person = new Repo({ name: 'person' })
        expect(person.config.dataSource).toBe('')

        const modelManager = modelManagerWithDefault()
        const dataSource = modelManager.getDataSource('db')
        modelManager.addRepo(person)
        await modelManager.init()

        expect(person.dataSource).toEqual(dataSource)
        expect(person.config.dataSource).toBe('db')
      })
    })
    describe('datasource bindings', () => {
      it('resolves an aliased role to its configured target and rewrites config.dataSource', async () => {
        const person = new Repo({ name: 'person', dataSource: 'project' })
        const account = new DataSourceMemory({})
        const modelManager = new ModelManager({
          defaultDataSource: 'account',
          dataSourceAliases: { project: 'account' },
        })
        modelManager.addDataSource('account', account)
        modelManager.addRepo(person)
        await modelManager.init()

        expect(person.dataSource).toBe(account)
        expect(person.config.dataSource).toBe('account')
      })
      it('throws on an unknown datasource role during init', async () => {
        const person = new Repo({ name: 'person', dataSource: 'unknown' })
        const modelManager = modelManagerWithDefault()
        modelManager.addRepo(person)

        await expect(modelManager.init()).rejects.toThrow(
          'Unknown datasource role "unknown"'
        )
      })
      it('throws when an alias points to an missing datasource', async () => {
        const person = new Repo({ name: 'person', dataSource: 'project' })
        const modelManager = new ModelManager({
          defaultDataSource: 'account',
          dataSourceAliases: { project: 'missing' },
        })
        modelManager.addDataSource('account', new DataSourceMemory({}))
        modelManager.addRepo(person)

        await expect(modelManager.init()).rejects.toThrow(
          'Datasource role "project" aliases "missing"'
        )
      })
      it('throws when a repo declares no dataSource and no default is configured', async () => {
        const person = new Repo({ name: 'person' })
        const modelManager = new ModelManager()
        modelManager.addDataSource('db', new DataSourceMemory({}))
        modelManager.addRepo(person)

        await expect(modelManager.init()).rejects.toThrow(
          'No default datasource configured'
        )
      })
      it('throws when defaultDataSource names an missing datasource', async () => {
        const person = new Repo({ name: 'person' })
        const modelManager = new ModelManager({ defaultDataSource: 'missing' })
        modelManager.addDataSource('db', new DataSourceMemory({}))
        modelManager.addRepo(person)

        await expect(modelManager.init()).rejects.toThrow(
          'Default datasource "missing" is not configured'
        )
      })
      it('tracks dynamic repos and skips static init', async () => {
        const project = new Repo({ name: 'survey', dataSource: 'project' })
        const modelManager = new ModelManager({
          defaultDataSource: 'account',
          dataSourceAliases: {},
        })
        modelManager.addDataSource('account', new DataSourceMemory({}))
        modelManager.addDataSource('project', new DataSourceDynamic())
        modelManager.addRepo(project)
        await modelManager.init()

        expect(project.config.dataSource).toBe('project')
        expect(project.dataSource?.isDynamic?.()).toBe(true)
        expect(modelManager.dynamicRepos).toContain('survey')
      })
      it('binds transaction leases to the resolved configured datasource name', async () => {
        const person = new Repo({ name: 'person', dataSource: 'project' })
        const account = new DataSourceMemory({})
        const lease = {
          transactionCommit: jest.fn().mockResolvedValue(undefined),
          transactionRollback: jest.fn().mockResolvedValue(undefined),
        }
        jest
          .spyOn(account, 'transactionStart')
          .mockResolvedValue(lease as never)
        const modelManager = new ModelManager({
          defaultDataSource: 'account',
          dataSourceAliases: { project: 'account' },
        })
        modelManager.addDataSource('account', account)
        modelManager.addRepo(person)
        await modelManager.init()

        await person.transaction(
          new DataSourceContext(),
          async (txContext, tx) => {
            expect(tx).toBe(lease)
            expect(txContext.getActiveDataSource('account')).toBe(tx)
            expect(txContext.getActiveDataSource('project')).toBeUndefined()
          }
        )
      })
    })
    describe('initSchemas()', () => {
      it('should inject constructors into each schema', async () => {
        const Person = function () {}
        const Post = function () {}
        const userSchema = new Schema({ $name: 'user' })

        expect(userSchema.constructors.Person).toBeUndefined()
        expect(userSchema.constructors.Post).toBeUndefined()

        const modelManager = new ModelManager()
        modelManager.addConstructor(Person)
        modelManager.addConstructor(Post)
        modelManager.addSchema(userSchema)
        await modelManager.init()

        expect(userSchema.constructors.Person).toBe(Person)
        expect(userSchema.constructors.Post).toBe(Post)
      })
      it('should inject schemas into each schema', async () => {
        const userSchema = new Schema({ $name: 'user' })
        const orderSchema = new Schema({ $name: 'order' })

        expect(userSchema.schemas.user).toBeUndefined()
        expect(userSchema.schemas.order).toBeUndefined()
        expect(orderSchema.schemas.user).toBeUndefined()
        expect(orderSchema.schemas.order).toBeUndefined()

        const modelManager = new ModelManager()
        modelManager.addSchema(userSchema)
        modelManager.addSchema(orderSchema)
        await modelManager.init()

        expect(userSchema.schemas.user).toBe(userSchema)
        expect(userSchema.schemas.order).toBe(orderSchema)
        expect(orderSchema.schemas.user).toBe(userSchema)
        expect(orderSchema.schemas.order).toBe(orderSchema)
      })
    })
    describe('initRepos()', () => {
      it('should inject constructors into each repo', async () => {
        const Order = function () {}
        const Post = function () {}
        const userRepo = new Repo({ name: 'user' })

        expect(userRepo.constructors.Order).toBeUndefined()
        expect(userRepo.constructors.Post).toBeUndefined()

        const modelManager = modelManagerWithDefault()
        modelManager.addConstructor(Order)
        modelManager.addConstructor(Post)
        modelManager.addRepo(userRepo)
        await modelManager.init()

        expect(userRepo.constructors.Order).toBe(Order)
        expect(userRepo.constructors.Post).toBe(Post)
      })
      it('should inject schemas into each repo', async () => {
        const userSchema = new Schema({ $name: 'user' })
        const orderSchema = new Schema({ $name: 'order' })
        const userRepo = new Repo({ name: 'user' })

        expect(userRepo.schemas.user).toBeUndefined()
        expect(userRepo.schemas.order).toBeUndefined()

        const modelManager = modelManagerWithDefault()
        modelManager.addSchema(userSchema)
        modelManager.addSchema(orderSchema)
        modelManager.addRepo(userRepo)
        await modelManager.init()

        expect(userRepo.schemas.user).toBe(userSchema)
        expect(userRepo.schemas.order).toBe(orderSchema)
      })
      it('should inject repos into each repo', async () => {
        const userRepo = new Repo({ name: 'user' })
        const orderRepo = new Repo({ name: 'order' })

        expect(userRepo.repos.user).toBeUndefined()
        expect(userRepo.repos.order).toBeUndefined()

        const modelManager = modelManagerWithDefault()
        modelManager.addRepo(userRepo)
        modelManager.addRepo(orderRepo)
        await modelManager.init()

        expect(userRepo.repos.user).toBe(userRepo)
        expect(userRepo.repos.order).toBe(orderRepo)
      })
      it('should inject services into each repo', async () => {
        const orderService = new Service({ name: 'order' })
        const signupService = new Service({ name: 'signup' })
        const userRepo = new Repo({ name: 'user' })

        expect(userRepo.services.order).toBeUndefined()
        expect(userRepo.services.signup).toBeUndefined()

        const modelManager = modelManagerWithDefault()
        modelManager.addService(orderService)
        modelManager.addService(signupService)
        modelManager.addRepo(userRepo)
        await modelManager.init()

        expect(userRepo.services.order).toBe(orderService)
        expect(userRepo.services.signup).toBe(signupService)
      })
    })
    describe('initServices()', () => {
      it('should inject repos into each service', async () => {
        const person = new Repo({ name: 'person' })
        const post = new Repo({ name: 'post' })
        const checkoutService = new Service({ name: 'checkout' })

        expect(checkoutService.repos.person).toBeUndefined()
        expect(checkoutService.repos.post).toBeUndefined()

        const modelManager = modelManagerWithDefault()
        modelManager.addRepo(person)
        modelManager.addRepo(post)
        modelManager.addService(checkoutService)
        await modelManager.init()

        expect(checkoutService.repos.person).toBe(person)
        expect(checkoutService.repos.post).toBe(post)
      })
      it('should inject services into each service', async () => {
        const checkoutService = new Service({ name: 'checkout' })
        const refundService = new Service({ name: 'refund' })

        expect(checkoutService.services.checkout).toBeUndefined()
        expect(checkoutService.services.refund).toBeUndefined()
        expect(refundService.services.checkout).toBeUndefined()
        expect(refundService.services.refund).toBeUndefined()

        const modelManager = new ModelManager()
        modelManager.addService(checkoutService)
        modelManager.addService(refundService)
        await modelManager.init()

        expect(checkoutService.services.checkout).toBe(checkoutService)
        expect(checkoutService.services.refund).toBe(refundService)
        expect(refundService.services.checkout).toBe(checkoutService)
        expect(refundService.services.refund).toBe(refundService)
      })
    })
  })
})
