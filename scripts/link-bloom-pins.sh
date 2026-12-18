#!/usr/bin/env bash
# Makes a plain `bloom check` / `bloom test` work in a Gemies worktree (<Gemies>/.worktrees/<name>), at the commits it pins.
#
# The app reads Bloom and oxy by path (packages/native/bloom.json: `../../../Bloom/ui`, `../../../oxy/packages/core` and
# `services`; packages/sdk/bloom/bloom.json: `../../../../Bloom/ui`), resolved by the compiler against the package's real path
# with no override. From <Gemies>/.worktrees/<name> those paths land in <Gemies>/.worktrees/, so that is where they must be:
#   <Gemies>/.worktrees/Bloom   a detached worktree of the Bloom checkout beside Gemies, at packages/native/pins/Bloom.pin
#   <Gemies>/.worktrees/oxy     a detached worktree of the oxy checkout beside Gemies, at packages/native/pins/oxy.pin
# (oxy's services name `../../../Bloom/ui` themselves, which from .worktrees/oxy is that same Bloom: one copy of BloomUI.)
# Never the shared checkouts (they follow main, the reason scripts/check-bloom-against-origin.sh exists) and never a link to
# them (Mention's `.worktrees/oxy -> ../../oxy` reads the mirror's moving main).
#
# The pair is ONE for every worktree (the paths are fixed), so it holds the pins of the worktree that last ran this.
# .githooks/post-checkout, post-merge and post-rewrite run it, so `git worktree add`, a switch, a pull or a rebase moves it
# to that worktree's pins (a no-op when they already match); it names the other worktrees whose pins differ, which read these
# pins until they run it again. The pre-push check (check-bloom-against-origin.sh) keeps its own tree at each commit's pins.
#
#   scripts/link-bloom-pins.sh          by hand, in a worktree: fails when it cannot lay the pair out
#   scripts/link-bloom-pins.sh --hook   from the git hooks: warns and never fails the git command
#
# It acts only in <Gemies>/.worktrees/<name>: the primary checkout reads the shared checkouts beside it, and a Gemies
# worktree elsewhere (the origin check's temporary tree, another repository's layout) has its own siblings, left alone.
set -uo pipefail
while read -r var; do unset "$var"; done < <(env | sed -n 's/^\(GIT_[A-Z_]*\)=.*/\1/p')

hook=false
[[ "${1:-}" == --hook ]] && hook=true
say() { echo "link-bloom-pins: $*" >&2; }
fail() {
  say "$1"
  $hook && exit 0
  exit 1
}

repo="$(git rev-parse --show-toplevel 2>/dev/null)" || fail "not in a git checkout"
[[ -f "$repo/packages/native/bloom.json" ]] || exit 0 # no Bloom app on this branch
main_repo="$(cd "$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/.." && pwd -P)"
slot="$main_repo/.worktrees"
if [[ "$(cd "$repo/.." && pwd -P)" != "$slot" ]]; then
  $hook && exit 0
  fail "$repo is not a worktree in $slot; only those read their pins from there"
fi
root="${OXYHQ_ROOT:-$(dirname "$main_repo")}"

pins="$(bash "$repo/.github/scripts/sdk-pins.sh" "$repo")" || fail "the pins in $repo/packages/native/pins/ do not read"
moved=false

for r in Bloom oxy; do
  sha="$(sed -n "s/^$r=//p" <<<"$pins")"
  dir="$slot/$r"
  git -C "$root/$r" rev-parse --git-dir >/dev/null 2>&1 || fail "no $r checkout at $root/$r"
  if [[ -L "$dir" ]]; then
    fail "$dir is a link (to $(readlink "$dir")), not a worktree at $r's pin; remove it and run scripts/link-bloom-pins.sh again"
  fi
  if [[ -e "$dir" ]]; then
    common="$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
    [[ "$common" == "$(git -C "$root/$r" rev-parse --path-format=absolute --git-common-dir)" ]] ||
      fail "$dir is not a worktree of $root/$r; move it away and run scripts/link-bloom-pins.sh again"
    [[ "$(git -C "$dir" rev-parse HEAD)" == "$sha" ]] && continue
    [[ -z "$(git -C "$dir" status --porcelain --untracked-files=no)" ]] ||
      fail "$dir has local changes; it only mirrors $r's pin, so nothing is edited there (move the work to a worktree of $r)"
  fi
  git -C "$root/$r" cat-file -e "$sha^{commit}" 2>/dev/null || git -C "$root/$r" fetch --quiet origin "$sha" ||
    fail "$r has no commit $sha (packages/native/pins/$r.pin) and cannot fetch it"
  if [[ -e "$dir" ]]; then
    was="$(git -C "$dir" rev-parse --short=9 HEAD)"
    git -C "$dir" checkout --quiet --detach "$sha" || fail "cannot move $dir to $sha"
    say "$dir: $was -> ${sha:0:9}, the pin of $(basename "$repo")"
    moved=true
  else
    git -C "$root/$r" worktree prune
    git -C "$root/$r" worktree add --quiet --detach "$dir" "$sha" || fail "cannot add $dir at $sha"
    say "$dir: added at ${sha:0:9}, the pin of $(basename "$repo")"
    moved=true
  fi
done

# When the pair moved, the other worktrees whose pins differ now read these until they run this again.
$moved || exit 0
while read -r wt; do
  [[ "$wt" == "$repo" || "$(dirname "$wt")" != "$slot" || ! -f "$wt/packages/native/pins/Bloom.pin" ]] && continue
  other="$(bash "$repo/.github/scripts/sdk-pins.sh" "$wt" 2>/dev/null)" || continue
  [[ "$other" == "$pins" ]] ||
    say "note: $(basename "$wt") pins other commits; in it, scripts/link-bloom-pins.sh moves .worktrees/{Bloom,oxy} back to them"
done < <(git -C "$repo" worktree list --porcelain | sed -n 's/^worktree //p')
exit 0
