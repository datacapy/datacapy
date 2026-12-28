import type { RequestInterface } from './remote-object/interfaces'

export interface SanitisedError {
  name: string
  message: string
  code?: string | number
  stack: string
}

/**
 * Turns a request or error into the allowlisted shape that error logs may contain.
 * Anything not named here stays out of the log until it is added explicitly.
 */
export class RequestLogSanitiser {
  private static readonly ALLOWED_HEADERS = [
    'user-agent',
    'content-type',
    'content-length',
    'x-request-id',
  ]

  sanitiseRequest(req: RequestInterface): Record<string, unknown> {
    const result: Record<string, unknown> = {
      method: req.method,
      path: this.pathOf(req),
      params: this.copyParams(req.params),
      ip: req.ip,
      headers: this.allowedHeaders(req.headers),
      queryKeys: this.queryKeys(req.query),
    }
    return result
  }

  sanitiseError(err: unknown): SanitisedError {
    const error = this.errorRecord(err)
    const name =
      this.stringOrUndefined(error?.name) ||
      this.stringOrUndefined(
        (error?.constructor as { name?: unknown } | undefined)?.name
      ) ||
      'Error'
    const message =
      this.stringOrUndefined(error?.message) ||
      this.safeToString(err) ||
      'Unknown error'
    const stack =
      this.stringOrUndefined(error?.stack) ||
      (err instanceof Error ? new Error().stack : undefined) ||
      'No stack trace available'
    const sanitised: SanitisedError = { name, message, stack }
    const code = error?.code
    if (typeof code === 'string' || typeof code === 'number') {
      sanitised.code = code
    }
    return sanitised
  }

  private pathOf(req: RequestInterface): string | undefined {
    const url =
      this.stringOrUndefined(req.originalUrl) || this.stringOrUndefined(req.url)
    if (url === undefined) return undefined
    const queryIndex = url.indexOf('?')
    return queryIndex === -1 ? url : url.slice(0, queryIndex)
  }

  private copyParams(params: unknown): Record<string, unknown> | undefined {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return undefined
    }
    const copy: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(params)) {
      if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        value === null
      ) {
        copy[key] = value
      } else if (Array.isArray(value)) {
        copy[key] = value.filter(
          (entry) =>
            typeof entry === 'string' ||
            typeof entry === 'number' ||
            typeof entry === 'boolean' ||
            entry === null
        )
      }
    }
    return copy
  }

  private allowedHeaders(headers: unknown): Record<string, unknown> {
    const result: Record<string, unknown> = {}
    if (!headers || typeof headers !== 'object') return result
    for (const [key, value] of Object.entries(headers)) {
      const name = key.toLowerCase()
      if (!RequestLogSanitiser.ALLOWED_HEADERS.includes(name)) continue
      if (typeof value === 'string') {
        result[name] = value
      } else if (Array.isArray(value)) {
        result[name] = value.filter((entry) => typeof entry === 'string')
      }
    }
    return result
  }

  private queryKeys(query: unknown): string[] {
    if (!query || typeof query !== 'object' || Array.isArray(query)) return []
    return Object.keys(query)
  }

  private errorRecord(err: unknown): Record<string, unknown> | undefined {
    if (!err || typeof err !== 'object') return undefined
    return err as Record<string, unknown>
  }

  private stringOrUndefined(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined
  }

  private safeToString(value: unknown): string | undefined {
    if (value === undefined) return undefined
    try {
      return String(value)
    } catch {
      return undefined
    }
  }
}
