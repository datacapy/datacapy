# Developing DataCapy

This is a pnpm monorepo.

```bash
# Install dependencies
pnpm install

# Build and test everything
pnpm build
pnpm test

# Build or test one package (id, schema, om, server, migrate, codegen)
pnpm build:om
pnpm test:om

# Run the real-database suites: throwaway MySQL and MongoDB containers, needs Docker
pnpm --filter @datacapy/om test:integration
pnpm --filter @datacapy/om test:integration:down   # remove the containers

# Format and clean
pnpm format
pnpm clean
```

To consume a checkout from another workspace, see
[Use DataCapy from a git checkout](workspace-install.md).

The integration suites (`package/om/integration/`) run in plain Node with `node:test`, not Jest: the
MongoDB driver cannot complete its handshake inside Jest's sandbox.
