# Testing

## Test Coverage

Datacapy has comprehensive test coverage for all core features:

- **Relation tests** - All relation types (belongsTo, has, embedded)
- **Backward compatibility tests** - Ensure existing single-key relations work
- **Composite key tests** - Verify multi-column joins work correctly
- **Edge case tests** - No matches, missing fields, array handling
- **Query optimisation tests** - Verify composite key query optimisation

## Test Files

### Relation Tests

Located in `src/repo/populator/relation/`:

- `*.test.ts` - Tests for all relation types
- `composite-keys.test.ts` - Composite key specific tests
- `composite-keys-optimization.test.ts` - Query optimisation tests

### Testing Dynamic Datasources

When testing code that uses dynamic datasources:

1. **Mock the lookup** by implementing DataSourceLookup interface
2. **Register the mock** with
   `modelManager.setDataSourceLookup(name, mockLookup)`
3. **Create context** with test lookup keys
4. **Verify queries** execute on correct datasource

Example:

```typescript
import { DataSourceContext, DataSourceLookup } from '@datacapy/om'

describe('Dynamic datasource tests', () => {
  let mockLookup: DataSourceLookup

  beforeEach(() => {
    mockLookup = {
      async lookup(dataSourceName, lookupKey) {
        return {
          type: 'mysql',
          config: { database: `test_${lookupKey}` },
        }
      },
    }

    modelManager.setDataSourceLookup('workspace', mockLookup)
  })

  it('should query correct datasource', async () => {
    const context = DataSourceContext.fromDataSources({
      workspace: { lookupKey: 'ws123' },
    })

    const results = await repo.find({}, { context })
    expect(results).toBeDefined()
  })
})
```

## DataSourceMemory

`DataSourceMemory` (`type: 'memory'`) is a stateful in-memory datasource. It
applies reads and writes, enforces unique indexes, and releases its state on
`close()`. See
[src/data-source/memory.ts](https://github.com/datacapy/datacapy/blob/master/package/om/src/data-source/memory.ts).

### Using DataSourceMemory

```typescript
import { DataSourceMemory } from '@datacapy/om'

const memoryDataSource = new DataSourceMemory(
  {
    users: [
      { _id: '1', name: 'Alice', workspaceId: 'p1' },
      { _id: '2', name: 'Bob', workspaceId: 'p2' },
    ],
    posts: [
      { _id: '10', title: 'Post 1', authorId: '1', workspaceId: 'p1' },
      { _id: '11', title: 'Post 2', authorId: '2', workspaceId: 'p2' },
    ],
  },
  { historyLimit: 1000, maxDocuments: 100000 }
)
```

### Testing Relations

```typescript
describe('Relation population', () => {
  let repoPost: RepoPost
  let repoUser: RepoUser

  beforeEach(() => {
    const memoryDataSource = new DataSourceMemory({
      posts: [{ _id: '1', title: 'Hello', authorId: 'user1' }],
      users: [{ _id: 'user1', name: 'Alice' }],
    })

    repoPost = new RepoPost()
    repoUser = new RepoUser()

    repoPost.dataSource = memoryDataSource
    repoUser.dataSource = memoryDataSource
  })

  it('should populate belongsToOne relation', async () => {
    const posts = await repoPost.find(
      {},
      {
        populate: { author: true },
      }
    )

    expect(posts[0].author).toBeDefined()
    expect(posts[0].author.name).toBe('Alice')
  })
})
```

## Common Testing Patterns

### Testing Composite Keys

```typescript
it('should match on composite keys', async () => {
  const memoryDataSource = new DataSourceMemory({
    responses: [
      { _id: '1', participantId: 'p1', surveyId: 's1', workspaceId: 'ws1' },
    ],
    participants: [
      { _id: 'p1', surveyId: 's1', workspaceId: 'ws1', name: 'Alice' },
    ],
  })

  const responses = await repoResponse.find(
    {},
    {
      populate: { participant: true },
    }
  )

  expect(responses[0].participant.name).toBe('Alice')
})
```

### Testing Validation

```typescript
it('should validate required fields', async () => {
  await expect(async () => {
    await repo.insertOne({})
  }).rejects.toThrow('name is required')
})

it('should validate email format', async () => {
  await expect(async () => {
    await repo.insertOne({ email: 'invalid' })
  }).rejects.toThrow('Invalid email format')
})
```

### Testing with Contexts

```typescript
describe('Multi-tenant queries', () => {
  it('should route to correct datasource', async () => {
    const context = DataSourceContext.fromDataSources({
      workspace: { lookupKey: 'workspace-123' },
    })

    const surveys = await repoSurvey.find({}, { context })

    // Verify results are from correct datasource
    expect(surveys).toBeDefined()
  })

  it('should handle missing context error', async () => {
    await expect(async () => {
      await repoSurvey.find({})
    }).rejects.toThrow('No datasource context provided')
  })
})
```

## Best Practices

1. **Isolate Tests** - Use beforeEach/afterEach to set up and tear down test
   data
2. **Isolate Data** - Seed `DataSourceMemory` per test and call `close()` or
   `ModelManager.shutdown()`
3. **Test Edge Cases** - Empty results, missing fields, null values
4. **Test Error Conditions** - Validation failures, missing contexts, lookup
   failures
5. **Use Descriptive Names** - Test names should clearly describe what they
   verify

## Running Tests

```bash
# Run all tests
npm test

# Run specific test file
npm test -- composite-keys.test.ts

# Run with coverage
npm test -- --coverage
```

## See Also

- [Architecture](architecture.md) - Understanding the system structure
- [Relations](relations.md) - Testing relation population
- [DataSource Context](dynamic-datasource.md) - Testing dynamic datasources
- [Validation](validation.md) - Testing validation rules
