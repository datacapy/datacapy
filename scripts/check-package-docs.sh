#!/usr/bin/env bash
set -euo pipefail
# cspell:ignore mktemp

# Packs each @datacapy/* package and fails if a relative Markdown link in the tarball does not
# resolve inside it, because a consumer only has what the tarball holds.

cd "$(dirname "$0")/.."

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT

status=0
for package_dir in package/*/; do
  name=$(basename "$package_dir")
  mkdir "$WORK_DIR/$name"
  (cd "$package_dir" && pnpm pack --pack-destination "$WORK_DIR/$name" >/dev/null)
  tar -xzf "$WORK_DIR/$name"/*.tgz -C "$WORK_DIR/$name"
  node scripts/check-markdown-links.js "$WORK_DIR/$name/package" "$name" || status=1
done

exit $status
