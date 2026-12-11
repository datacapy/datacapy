#!/bin/bash
#
# Run the real-database suites (integration/*.integration.ts) against throwaway MySQL and
# MongoDB containers. Needs only Docker. They run in plain Node (node:test), not Jest: the
# MongoDB driver cannot complete its handshake inside Jest's sandbox.
#
# The containers stay up between runs so repeat runs start instantly; remove them with
# `pnpm test:integration:down`. Extra arguments go to `node --test`, e.g.
#   pnpm test:integration -- --test-name-pattern='regex'
set -euo pipefail

DIR_PATH=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
PACKAGE_PATH="$DIR_PATH/.."
cd "$PACKAGE_PATH"

echo "==> Starting test MySQL and MongoDB (docker compose up --wait)..."
docker compose -f docker-compose.test.yml up -d --wait

# mysql2 will not fetch MySQL's RSA key over plain TCP until the server has cached the account's
# password hash, so the first login after a start fails. One login over TCP fills the cache.
for attempt in $(seq 1 30); do
  if docker compose -f docker-compose.test.yml exec -T -e MYSQL_PWD=test mysql \
    mysql -h127.0.0.1 -u root -e 'select 1' >/dev/null 2>&1; then
    break
  fi
  [ "$attempt" = 30 ] && { echo "MySQL did not accept a login" >&2; exit 1; }
  sleep 1
done

echo "==> Building om and the integration suites..."
pnpm build >/dev/null
rm -rf .integration-build
npx tsc -p tsconfig.integration.json

node --test "$@" ".integration-build/*.integration.js"
