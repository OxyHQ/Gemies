#!/usr/bin/env bash
# The parity matrix's data check (node scripts/native-parity.mjs --check) on a developer's machine, before a push: the matrix
# reads the original app, gone from `bloom`, from its last commit, so this lays that commit out once (the main checkout's
# .worktrees/parity-original, shared by every worktree) and checks against it. The commit is the one native-parity.yml
# checks out, read from there: one source.
#
# Why: native-parity.yml ran only on pull requests, while the native app moved through pushes to `bloom`; the settings,
# drawer and chat refactors of 2026-12-08 to 12-12 renamed the views the matrix names as evidence, and every later pull
# request that touched packages/native failed the check for evidence it had not changed. The pre-push hook runs this when a
# push reaches packages/native, packages/sdk/bloom or the matrix, and the workflow runs on pushes to `bloom` too.
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
commit="$(sed -n 's/^ *ref: \([0-9a-f]\{40\}\)$/\1/p' "$root/.github/workflows/native-parity.yml" | head -n 1)"
[[ -n "$commit" ]] || { echo "native-parity: .github/workflows/native-parity.yml names no original commit" >&2; exit 1; }
common="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)"
original="${NATIVE_PARITY_ORIGINAL:-$common/.worktrees/parity-original}"
if [[ ! -d "$original/packages/app/app" ]]; then
  git -C "$common" worktree add --quiet --detach "$original" "$commit"
fi
NATIVE_PARITY_ORIGINAL="$original" node "$root/scripts/native-parity.mjs" --check
