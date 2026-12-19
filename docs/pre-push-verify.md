# Pre-push checks

`git push` runs the fast checks on your own machine first. A push that fails one never
reaches GitHub, so it never becomes a pull request, takes no CI slot and expels nobody
from the merge queue. It is the FIRST filter, not the gate: CI runs everything again,
because a hook can be skipped and differs per machine.

## How it turns on

`bun install` runs the root `prepare` script (`scripts/install-git-hooks.mjs`), which sets
`core.hooksPath` to the committed `.githooks/`. Nothing else to do, for a person or an
agent. It does nothing, and never fails the install, in CI, in a Docker build or tarball
(no `.git`), or in a clone whose owner already chose another `core.hooksPath`.

## What it runs

`scripts/pre-push.mjs`, on the files this push changes: against the remote branch when it
exists (only the new commits), else against the merge-base with the branch's real base, which
is detected and never assumed to be `main`: the branch's upstream, else the base of its open
pull request (`gh pr view`, skipped without `gh` or network), else the nearest of the
long-lived lines (`origin/HEAD`, `main`, `master`, `bloom`, `release/*`). A new branch cut
from `bloom` is compared with `bloom`, never with `main`. Never create the remote branch first
to dodge the comparison. Biome on the changed files; then this repo's
`verify:fast` package script when it defines one (put the fast guards there); then
`scripts/check-secret-scan.mjs` when the repo has it. Seconds, no database.
`bun run verify` runs the same checks by hand.

It is a cheaper subset of `bun run check` (what CI runs) on purpose: `check` typechecks
every workspace and runs every suite, minutes rather than seconds, and a hook that slow
gets skipped. Run `bun run check` yourself before a change you want to land first time.

- It fails closed when a check fails, when the pinned Bun cannot be had (below), or when
  the worktree has no node_modules: Biome is always the repo's own (`node_modules/.bin/biome`,
  the `@biomejs/biome` the root `package.json` pins), never `bunx biome`, which without
  node_modules runs an unrelated npm package named `biome`. Run `bun install --frozen-lockfile`
  in the worktree. No base to compare with or an unexpected error lets the push through with
  a warning.
- The checks read the working tree, so they speak only for the commit that is checked out.
- `git push origin HEAD` is understood; deleting a branch and pushing a tag are never checked.

## Which Bun

The one this repository pins in `package.json` (`packageManager`), never the `bun` first on
PATH: a check under another Bun fails for nothing or tests the wrong thing. The hook asks
`oxy-pinned-bun` (from the `@oxy.so/doctor` devDependency) for it and puts it first on PATH,
so every check, and every `bun` a check starts, runs under the pin. That is the `bun` on PATH
when it already is the pin, else a cached copy in `~/.cache/oxy/bun/`, else one fetched once
from the npm registry into that cache. Offline with an empty cache, or before `bun install`,
the push stops with the command that fixes it; it never falls back to another version. CI
reads the same pin (`bun-version-file: package.json`).

## Skipping

`OXY_SKIP_PRE_PUSH=1 git push` skips one push (`--no-verify` too). CI runs every check
regardless, so a skipped push only moves the failure to CI, where it costs a slot.

The canonical copy of this hook is in the `OxyHQ/oxy` repo (`scripts/pre-push.mjs`, which
also carries Oxy's own guards); this one is the generic version.
