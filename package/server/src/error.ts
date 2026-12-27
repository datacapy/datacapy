import { ServerApiConfigEndpointResponse } from './api-config'

/** Base class of the errors that map to HTTP statuses. The object passed in is sent to the client. */
export class ServerError extends Error {
  constructor(data?) {
    super()
    data = typeof data == 'string' ? { message: data } : data
    Object.assign(this, data)
    this.name = 'ServerError'
  }
}

/** 500. */
export class ServerErrorInternal extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorInternal'
  }
} // 500

/** 400. */
export class ServerErrorBadRequest extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorBadRequest'
  }
} // 400

/** 401. */
export class ServerErrorUnauthorized extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorUnauthorized'
  }
} // 401

/** 403. */
export class ServerErrorForbidden extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorForbidden'
  }
} // 403

/** 404. */
export class ServerErrorNotFound extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorNotFound'
  }
} // 404

/** 405. */
export class ServerErrorMethodNotAllowed extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorMethodNotAllowed'
  }
} // 405

/** 429. */
export class ServerErrorTooManyRequests extends ServerError {
  constructor(data?) {
    super(data)
    this.name = 'ServerErrorTooManyRequests'
  }
} // 429

/**
 * The status of each `ServerError` subclass. An error matched by no response config is sent as 500,
 * which includes `RepoErrorValidation` unless the endpoint maps it.
 */
export const serverErrorApiEndpointResponseConfig = {
  ServerErrorInternal: { http: { code: 500 } },
  ServerErrorBadRequest: { http: { code: 400 } },
  ServerErrorUnauthorized: { http: { code: 401 } },
  ServerErrorForbidden: { http: { code: 403 } },
  ServerErrorNotFound: { http: { code: 404 } },
  ServerErrorMethodNotAllowed: { http: { code: 405 } },
  ServerErrorTooManyRequests: { http: { code: 429 } },
} as { [key: string]: ServerApiConfigEndpointResponse }

export default ServerError
