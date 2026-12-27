import { Schema } from '@datacapy/om'

/**
 * One argument of the service method. `required` still accepts `null`: set `notNull` too when `null`
 * must be rejected.
 */
export interface ServerApiConfigEndpointData {
  // if name is not specified defaults to srcPath
  name?: string
  srcPath?: string
  src?:
    | 'param'
    | 'query'
    | 'header'
    | 'body'
    | 'request'
    | 'response'
    | 'aclContext'
    | 'aclConditions'
    | string
  required?: boolean
  notNull?: boolean
  notEmpty?: boolean
  defaultValue?: any
  type?: any
}

export interface ServerApiConfigAclRule {
  allow: boolean
  role: string
}

/** Access rules. Nothing is permitted unless a rule allows a role the request holds. */
export interface ServerApiConfigAcl {
  rules?: Array<ServerApiConfigAclRule>
}

export interface ServerApiConfigEndpointResponse {
  http?: {
    code?: number
    contentType?: string
  }
  schema?: Schema
}

/**
 * One route. Give `path` explicitly, using `'/'` for the collection root: without it the method name is
 * appended to the resource path with no slash.
 */
export interface ServerApiConfigEndpoint {
  path?: string
  groups?: Array<'default' | 'read' | 'write' | string>
  method?: string
  verbs?: Array<'get' | 'put' | 'post' | 'delete' | string>
  object?: any
  repo?: string
  service?: string
  bodyParser?: {
    json?: { enable?: boolean; limit?: string; type?: string }
    urlencoded?: {
      enable?: boolean
      limit?: string
      extended?: boolean
      type?: string
    }
    text?: { enable?: boolean; limit?: string; type?: string }
    raw?: { enable?: boolean; limit?: string; type?: string }
  }
  data?: { [key: string]: ServerApiConfigEndpointData }
  acl?: ServerApiConfigAcl
  enable?: boolean
  priority?: number
  response?: {
    success?: ServerApiConfigEndpointResponse
    error?: { [key: string]: ServerApiConfigEndpointResponse }
  }
}

/**
 * Declares the endpoints of one service or repo. Prefer generating it from `@endpoints` tags with
 * `datacapy-gen`; the shape written by hand:
 *
 * ```ts
 * const bookApiConfig: ServerApiConfig = {
 *   service: 'book',
 *   path: '/book',
 *   endpoints: {
 *     get: {
 *       method: 'get', // the service method to call
 *       verbs: ['get'],
 *       path: '/:id',
 *       data: { id: { src: 'param', required: true } },
 *       acl: { rules: [{ allow: true, role: 'authed' }] },
 *     },
 *   },
 * }
 * ```
 */
export interface ServerApiConfig {
  object?: any
  repo?: string
  service?: string
  enable?: boolean
  path?: string | null
  disable?: { [key: string]: boolean }
  disableGroup?: { [key: string]: boolean } | { default?: boolean }
  acl?: ServerApiConfigAcl
  maxResults?: number
  endpoints?: { [key: string]: ServerApiConfigEndpoint }
}

export default ServerApiConfig
