import { DataSourceInterface } from '@datacapy/om/dist/data-source'
import { genUniqueId } from '@datacapy/id'

/**
 * MetaRecord
 *
 * Schema for migration meta table records
 */
export interface MetaRecord {
  _id?: string
  stream: string
  version: string
  description: string
  appliedAt: Date
  duration?: number
}

/**
 * MetaTable
 *
 * Manages the migration metadata table for one logical patch stream.
 * Several streams can share one physical table; uniqueness and current-version
 * reads are scoped to the stream.
 */
export class MetaTable {
  private dataSource: DataSourceInterface
  private tableName: string
  private stream: string
  private claimLegacy: boolean

  constructor(
    dataSource: DataSourceInterface,
    tableName: string = 'migrationMeta',
    stream: string = 'default',
    claimLegacy: boolean = true,
  ) {
    this.dataSource = dataSource
    this.tableName = tableName
    this.stream = stream
    this.claimLegacy = claimLegacy
  }

  /**
   * Initialize meta table if it doesn't exist
   * Checks if table exists by attempting to count records
   */
  async initialize(): Promise<void> {
    try {
      // Try to count records - if table doesn't exist, this will fail
      await this.dataSource.count(this.tableName)
    } catch (error) {
      // Table doesn't exist, create it by inserting a dummy record and removing it
      // This works for both MySQL and MongoDB datasources
      const dummyRecord: MetaRecord = {
        _id: genUniqueId(),
        stream: this.stream,
        version: '0000-00-00_0000',
        description: 'Initial meta table creation',
        appliedAt: new Date(),
      }

      try {
        await this.dataSource.insertOne(this.tableName, dummyRecord)
        await this.dataSource.deleteOne(this.tableName, {
          stream: this.stream,
          version: '0000-00-00_0000',
        })
      } catch (insertError) {
        // If insertion fails, table might have been created by another process
        // Check if we can now count records
        try {
          await this.dataSource.count(this.tableName)
        } catch {
          // Still can't access table, re-throw the original error
          throw new Error(`Failed to initialize meta table: ${insertError}`)
        }
      }
    }

    // Older tables indexed version alone; stream-scoped uniqueness needs the pair.
    try {
      await this.dataSource.dropIndex(this.tableName, 'idx_migration_version')
    } catch (error) {
      // Index might not exist on a fresh or already upgraded table
    }

    try {
      await this.dataSource.createIndex(
        this.tableName,
        { stream: 1, version: 1 },
        { name: 'idx_migration_stream_version', unique: true },
      )
    } catch (error) {
      // Index might already exist, ignore error
    }

    if (this.claimLegacy) {
      await this.claimLegacyRecords()
    }

    // Create index on appliedAt for chronological queries
    try {
      await this.dataSource.createIndex(
        this.tableName,
        { appliedAt: -1 },
        { name: 'idx_migration_appliedAt' },
      )
    } catch (error) {
      // Index might already exist, ignore error
    }
  }

  /**
   * Assign records written before streams existed to this stream. Runs once per
   * table in practice: after the first streamed run no records lack a stream.
   */
  private async claimLegacyRecords(): Promise<void> {
    const records = (await this.dataSource.find(this.tableName, {})) as Array<Partial<MetaRecord>>
    for (const record of records) {
      if (record.stream !== undefined) continue
      if (record._id === undefined || record.version === undefined) continue
      if (await this.isPatchApplied(record.version)) {
        await this.dataSource.deleteOne(this.tableName, { _id: record._id })
        continue
      }
      await this.dataSource.updateOne(
        this.tableName,
        { _id: record._id },
        { $set: { stream: this.stream } },
      )
    }
  }

  /**
   * Copy history from a legacy per-stream meta table into this stream's records.
   * Returns the number of records imported. Versions already present in this
   * stream are left untouched.
   */
  async importLegacyStream(legacyTableName: string): Promise<number> {
    let legacyRecords: Array<Partial<MetaRecord>>
    try {
      legacyRecords = (await this.dataSource.find(legacyTableName, {})) as Array<
        Partial<MetaRecord>
      >
    } catch (error) {
      return 0
    }

    let imported = 0
    for (const legacy of legacyRecords) {
      if (!legacy.version) continue
      if (await this.isPatchApplied(legacy.version)) continue
      const record: MetaRecord = {
        _id: genUniqueId(),
        stream: this.stream,
        version: legacy.version,
        description: legacy.description ?? '',
        appliedAt: legacy.appliedAt ?? new Date(),
        duration: legacy.duration,
      }
      await this.dataSource.insertOne(this.tableName, record)
      imported++
    }
    return imported
  }

  /**
   * Get current database version for this stream (latest applied patch by version number)
   * Returns "0000-00-00_0000" if no patches have been applied
   */
  async getCurrentVersion(): Promise<string> {
    const records = (await this.dataSource.find(this.tableName, {
      stream: this.stream,
    })) as MetaRecord[]

    if (records.length === 0) {
      return '0000-00-00_0000'
    }

    // Sort by version string (chronological order) and return latest
    const sorted = records.sort((a, b) => b.version.localeCompare(a.version))
    return sorted[0].version
  }

  /**
   * Record a successfully applied patch
   */
  async recordPatch(version: string, description: string, duration?: number): Promise<void> {
    const record: MetaRecord = {
      _id: genUniqueId(),
      stream: this.stream,
      version,
      description,
      appliedAt: new Date(),
      duration,
    }

    await this.dataSource.insertOne(this.tableName, record)
  }

  /**
   * Get all applied patches in chronological order
   */
  async getAppliedPatches(): Promise<MetaRecord[]> {
    const records = await this.dataSource.find(
      this.tableName,
      { stream: this.stream },
      {
        sort: { appliedAt: 1 },
      },
    )
    return records as MetaRecord[]
  }

  /**
   * Check if a specific patch has been applied to this stream
   */
  async isPatchApplied(version: string): Promise<boolean> {
    const count = await this.dataSource.count(this.tableName, {
      stream: this.stream,
      version,
    })
    return count > 0
  }

  /**
   * Get the number of applied patches for this stream
   */
  async getAppliedPatchCount(): Promise<number> {
    return this.dataSource.count(this.tableName, { stream: this.stream })
  }

  /**
   * Delete a patch record (for testing or manual correction)
   * WARNING: Use with caution
   */
  async deletePatchRecord(version: string): Promise<void> {
    await this.dataSource.deleteOne(this.tableName, {
      stream: this.stream,
      version,
    })
  }

  /**
   * Clear all patch records for this stream (for testing)
   * WARNING: Use with extreme caution
   */
  async clearAll(): Promise<void> {
    await this.dataSource.deleteMany(this.tableName, { stream: this.stream })
  }
}
