/**
 * Raised by every document datasource when a write violates a unique index or `_id`.
 *
 * The shape is the same on MySQL, MongoDB and the memory datasource: `code` is `ER_DUP_ENTRY`
 * and `errno` is 1062, matching the MySQL shape the rest of DataCapy runs against. The message
 * names the index where one is known but never includes the conflicting field value.
 */
export class DuplicateKeyError extends Error {
  readonly code = 'ER_DUP_ENTRY'
  readonly errno = 1062

  constructor(message = 'Duplicate key error') {
    super(message)
    this.name = 'DuplicateKeyError'
    Object.setPrototypeOf(this, DuplicateKeyError.prototype)
  }

  /**
   * Maps a driver's duplicate-key error to the shared shape, returning other errors unchanged.
   */
  static normalise(error: any): any {
    if (error instanceof DuplicateKeyError) return error
    if (DuplicateKeyError.isDuplicate(error)) {
      return new DuplicateKeyError('Duplicate key error')
    }
    return error
  }

  private static isDuplicate(error: any): boolean {
    if (!error || typeof error !== 'object') return false
    if (error.code === 'ER_DUP_ENTRY' || error.errno === 1062) return true
    if (error.code === 11000) return true
    if (Array.isArray(error.writeErrors) && error.writeErrors.length > 0) {
      return error.writeErrors.some(
        (writeError: any) => writeError?.code === 11000
      )
    }
    return false
  }
}

export default DuplicateKeyError
