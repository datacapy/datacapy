#!/usr/bin/env bash
set -euo pipefail
# cspell:ignore npmjs USERCONFIG superproject

# Publishes the @datacapy/* packages to npm.
#
# Run ./scripts/release.sh first when there are pending changesets: it bumps versions and
# tags. After publishing, this script creates the matching GitHub releases through
# ./scripts/github-release.sh. Otherwise it only publishes whatever versions are in the package.json files and not
# yet on the registry, in dependency order. pnpm rewrites `workspace:*` dependencies to the
# real version numbers in the published tarballs (plain `npm publish` would not).
#
# Usage:
#   ./scripts/publish.sh --dry-run   build, test, and show each tarball without publishing
#   ./scripts/publish.sh             the same, then confirm and publish for real
#   --allow-first-major=<package>[,<package>...]   permit a package's first 1.0.0 release
#
# A real publish uses your existing npm login, or an access token. If your account requires
# 2FA for publishing, use a granular access token with "Bypass two-factor authentication"
# ticked and pass it as NPM_TOKEN. When NPM_TOKEN is set, the token is written to a throwaway
# 0600 npmrc that is deleted on exit; ~/.npmrc is never modified. When not logged in, the
# script prompts for a token once.

cd "$(dirname "$0")/.."

DRY_RUN=false
ALLOW_FIRST_MAJOR=""
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --allow-first-major=*) ALLOW_FIRST_MAJOR="${arg#*=}" ;;
    *)
      echo "Unknown argument: $arg" >&2
      echo "Usage: $0 [--dry-run] [--allow-first-major=<package>[,<package>...]]" >&2
      exit 2
      ;;
  esac
done

# In a submodule, pnpm install would build a second dependency tree inside the parent
# workspace and break its build, so run from a throwaway clone of origin instead.
if [[ -n "$(git rev-parse --show-superproject-working-tree)" ]]; then
  if [[ -n "$(git status --porcelain)" ]]; then
    echo "Working tree not clean. Commit or stash changes first." >&2
    exit 1
  fi
  CLONE_DIR=$(mktemp -d)
  trap 'rm -rf "$CLONE_DIR"' EXIT
  echo "Submodule checkout: publishing from a temporary clone."
  git clone --quiet --branch master "$(git remote get-url origin)" "$CLONE_DIR"
  if [[ "$(git rev-parse HEAD)" != "$(git -C "$CLONE_DIR" rev-parse HEAD)" ]]; then
    echo "HEAD differs from origin/master. Push or pull first." >&2
    exit 1
  fi
  "$CLONE_DIR/scripts/publish.sh" "$@"
  exit
fi

if [[ "$DRY_RUN" == false && -n "${NPM_TOKEN:-}" ]]; then
  TMP_NPMRC=$(mktemp)
  trap 'rm -f "$TMP_NPMRC"' EXIT
  chmod 600 "$TMP_NPMRC"
  printf '//registry.npmjs.org/:_authToken=%s\n' "$NPM_TOKEN" >"$TMP_NPMRC"
  unset NPM_TOKEN
  export NPM_CONFIG_USERCONFIG="$TMP_NPMRC"
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree not clean. Commit or stash changes first." >&2
  exit 1
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [[ "$BRANCH" != "master" ]]; then
  echo "Publish from master (currently on '$BRANCH')." >&2
  exit 1
fi

if ! NPM_USER=$(npm whoami); then
  if [[ "$DRY_RUN" == false && -z "${NPM_CONFIG_USERCONFIG:-}" ]]; then
    read -r -s -p "npm access token (input hidden): " NPM_TOKEN
    echo
    if [[ -n "${NPM_TOKEN:-}" ]]; then
      TMP_NPMRC=$(mktemp)
      trap 'rm -f "$TMP_NPMRC"' EXIT
      chmod 600 "$TMP_NPMRC"
      printf '//registry.npmjs.org/:_authToken=%s\n' "$NPM_TOKEN" >"$TMP_NPMRC"
      unset NPM_TOKEN
      export NPM_CONFIG_USERCONFIG="$TMP_NPMRC"
      if NPM_USER=$(npm whoami); then
        echo "npm user: $NPM_USER"
      else
        echo "npm rejected the access token. Run 'npm login', or pass a valid NPM_TOKEN (with 2FA bypass if your account requires it)." >&2
        exit 1
      fi
    else
      echo "No npm token provided. Run 'npm login' or pass NPM_TOKEN." >&2
      exit 1
    fi
  else
    if [[ "$DRY_RUN" == true ]]; then
      echo "Not logged in to npm. Run 'npm login' first." >&2
    else
      echo "npm rejected the access token. Run 'npm login', or pass a valid NPM_TOKEN (with 2FA bypass if your account requires it)." >&2
    fi
    exit 1
  fi
else
  echo "npm user: $NPM_USER"
fi

echo
echo "Packages and registry status:"
TO_PUBLISH=0
UNPUBLISHED=()
for f in package/*/package.json; do
  name=$(node -p "require('./$f').name")
  version=$(node -p "require('./$f').version")
  if npm view "${name}@${version}" version >/dev/null 2>&1; then
    echo "  ${name}@${version}  already published, will be skipped"
  else
    echo "  ${name}@${version}  to publish"
    TO_PUBLISH=$((TO_PUBLISH + 1))
    UNPUBLISHED+=("${name}@${version}")
  fi
done

if [[ "$TO_PUBLISH" -eq 0 ]]; then
  echo
  echo "Nothing to publish: every version is already on the registry." >&2
  exit 1
fi

./scripts/changeset-check-first-major.sh publish "$ALLOW_FIRST_MAJOR" "${UNPUBLISHED[@]}"

echo
pnpm install --frozen-lockfile
pnpm build
pnpm test
./scripts/check-package-docs.sh
./scripts/check-examples.sh

echo
echo "Dry run of the tarballs (check that dist/ is present and tests are absent):"
pnpm -r publish --access public --dry-run --no-git-checks

if [[ "$DRY_RUN" == true ]]; then
  echo
  echo "Dry run complete. Nothing was published."
  exit 0
fi

echo
read -r -p "Publish ${TO_PUBLISH} package(s) to npm as ${NPM_USER}? [y/N] " CONFIRM
if [[ "$CONFIRM" != "y" && "$CONFIRM" != "Y" ]]; then
  echo "Aborted."
  exit 1
fi

pnpm -r publish --access public --no-git-checks

echo
echo "Published. Check https://www.npmjs.com/org/datacapy"

echo
echo "Creating GitHub releases:"
./scripts/github-release.sh
