/**
 * Decides whether a request holds one role. Subclass it, pass the role name to `super`, and register it
 * with `server.addRoleAssessor`. The default `hasRole` returns `true`, so always override it.
 *
 * ```ts
 * class RoleAssessorAuthed extends ServerAclRoleAssessor {
 *   constructor() {
 *     super('authed')
 *   }
 *
 *   async initContext(request, context) {
 *     context.userId = userIdFromToken(request.headers.authorization)
 *   }
 *
 *   async hasRole(context) {
 *     return !!context.userId
 *   }
 * }
 * ```
 */
export class ServerAclRoleAssessor {
  role: string
  repos: { [key: string]: any }
  priority: number

  constructor(role?) {
    this.role = role ? role : ''
    this.repos = {}
    this.priority = 0
  }

  /** Runs before the ACL check. Read the request and record what `hasRole` needs on `context`. */
  async initContext(_request, _context?, _remoteObject?): Promise<void> {}

  /** Return `false` to withhold the role, `true` to grant it, or an object of conditions that limit it. */
  async hasRole(_context): Promise<any | boolean> {
    return Promise.resolve(true)
  }

  setRepos(repos) {
    this.repos = repos
  }
}

export default ServerAclRoleAssessor
