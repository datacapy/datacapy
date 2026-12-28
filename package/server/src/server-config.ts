import { ModelManagerConfig } from '@datacapy/om'

/** Options for `Server`. `path` is the URL prefix of every endpoint; `model` configures the `ModelManager`. */
export interface ServerConfig {
  path: string
  port?: number
  appDir?: string
  /** The HTTP framework to run on. Default `express`; `hono` needs the optional peers. */
  adaptor?: 'express' | 'hono'
  model?: ModelManagerConfig
  /** Overrides the Jest test-mode check for endpoint error logging. */
  isInTest?: boolean
  [key: string]: any // Any custom config options
}

export default ServerConfig
