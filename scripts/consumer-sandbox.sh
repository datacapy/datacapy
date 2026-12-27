#!/usr/bin/env bash
set -euo pipefail
# cspell:ignore superproject

# Packs every @datacapy/* package and installs the tarballs into an empty project, so you can
# see exactly what a consumer gets.
#
# Usage: ./scripts/consumer-sandbox.sh <empty-or-new-directory>

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <directory>" >&2
  exit 2
fi

cd "$(dirname "$0")/.."
REPO_DIR=$PWD

mkdir -p "$1"
SANDBOX=$(cd "$1" && pwd)
if [[ -n "$(ls -A "$SANDBOX")" ]]; then
  echo "Directory is not empty: $SANDBOX" >&2
  exit 1
fi

# In a nested checkout, build from the outermost workspace: installing or running scripts from
# the submodule would create a second dependency tree.
BUILD_ROOT=$REPO_DIR
while SUPER=$(git -C "$BUILD_ROOT" rev-parse --show-superproject-working-tree) && [[ -n "$SUPER" ]]; do
  BUILD_ROOT=$SUPER
done
(cd "$BUILD_ROOT" && pnpm --filter '@datacapy/*' build)

mkdir "$SANDBOX/tarballs" "$SANDBOX/project"
for package_dir in package/*/; do
  (cd "$package_dir" && pnpm pack --pack-destination "$SANDBOX/tarballs" >/dev/null)
done

cd "$SANDBOX/project"
npm init -y >/dev/null
npm install --no-audit --no-fund "$SANDBOX"/tarballs/*.tgz express
npm install --no-audit --no-fund -D typescript tsx @types/express @types/node

echo "Consumer project ready: $SANDBOX/project"
