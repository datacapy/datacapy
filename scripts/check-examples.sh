#!/usr/bin/env bash
set -euo pipefail
# cspell:ignore mktemp Typechecks

# Typechecks and runs every package example, and the code in every agent guide, against the packed
# packages in an empty project. Needs network access for npm install.

cd "$(dirname "$0")/.."

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT

./scripts/consumer-sandbox.sh "$WORK_DIR/sandbox"
PROJECT=$WORK_DIR/sandbox/project
mkdir "$PROJECT/src"

for package_dir in package/*/; do
  name=$(basename "$package_dir")
  for example in "$package_dir"examples/*.ts; do
    [[ -e "$example" ]] && cp "$example" "$PROJECT/src/$name-$(basename "$example")"
  done
  guide=${package_dir}docs/agent-guide.md
  if [[ -e "$guide" ]] && grep -q '^```ts$' "$guide"; then
    awk '/^```ts$/{f=1;next} /^```/{f=0} f' "$guide" >"$PROJECT/src/$name-guide.ts"
  fi
done

cd "$PROJECT"
# datacapy-gen and the typecheck need the compiler API, which TypeScript 7 does not have
npm install --no-audit --no-fund -D typescript@6
npx tsc --noEmit --strict --skipLibCheck --target es2022 --module nodenext \
  --moduleResolution nodenext src/*.ts
for example in src/*.ts; do
  echo "==> $example"
  timeout 60 npx tsx "$example" >"$WORK_DIR/output" 2>&1 || {
    cat "$WORK_DIR/output"
    exit 1
  }
done
echo "All examples passed."
