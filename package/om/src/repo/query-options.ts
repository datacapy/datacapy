import { QuerySelectionOptions } from 'data-source/interface'
import { DataSourceContext } from 'data-source/context'

export interface RepoQueryOptions extends QuerySelectionOptions {
  /** `{ alias: true }` to load relations, `false` to load none. `true` loads only `autoPopulate` relations. */
  populate?: { [key: string]: boolean } | boolean
  /** Strip private fields: from results on reads, from input on writes. Off by default. */
  filterPrivate?: boolean
  /** Decrypt encrypted fields on read. Off by default unless the field is declared eager. */
  decrypt?: boolean
  /** Skip query validation, for queries the validator cannot handle. Never use it on client input. */
  skipValidation?: boolean
  /** On a soft-delete repo, include deleted documents. */
  includeDeleted?: boolean
  /** On a soft-delete repo, really remove the documents. */
  forceHardDelete?: boolean
  /** Required for a dynamic datasource: says which one to use. Also carries the active transaction. */
  context?: DataSourceContext
  [key: string]: any // allow implementation specific props
}
