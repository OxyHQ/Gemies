#!/usr/bin/env bash
# Builds the Bloom web app (`packages/native`) into packages/native/.bloom/dist/web and checks the result:
#
#   deploy/web/build.sh
#
# BLOOM_CMD is the compiler: `bloom` by default, or any command that runs it, e.g. a pinned release from npm
# (deploy-web.yml): BLOOM_CMD='npm exec --yes --package=@oxy.so/bloom-language-compiler@<version> -- bloomc'.
# `--release` builds the production page: it reads https://api.gemies.ai.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root/packages/native"
# shellcheck disable=SC2086 # BLOOM_CMD is a command line, split on purpose.
${BLOOM_CMD:-bloom} build web --renderer dom --release

dist="$root/packages/native/.bloom/dist/web"
for file in index.html entry.js bloom.css; do
  [ -f "$dist/$file" ] || { echo "build.sh: $dist/$file was not written" >&2; exit 1; }
done
# The API's address is in whichever of the build's scripts holds the module that names it (the entry, or a chunk of it).
grep -a -q 'https://api.gemies.ai' "$dist"/*.js || { echo "build.sh: the page does not read https://api.gemies.ai" >&2; exit 1; }
# No React in a page that claims to have none.
if grep -a -q -E 'react-dom|react-native|react/jsx|jsx-runtime|jsxDEV|__REACT_' "$dist"/*.js; then
  echo "build.sh: the bundle names React" >&2
  exit 1
fi
# The SDK's voice worklets (`/sdk/voice-worklets/<revision>.js`, which every site that embeds @gemies/sdk loads from gemies.ai):
# copied from their one source, packages/sdk/worklets/voice-processors.js, under the revision the SDK names
# (VOICE_WORKLETS_REVISION, its content hash). public/_headers gives them open CORS and a year's cache. Only today's revision
# exists; a change to the worklets must keep serving the revision older SDKs name (main's Expo app served this one alone).
worklets="$root/packages/sdk/worklets/voice-processors.js"
revision="$(sed -n "s/.*VOICE_WORKLETS_REVISION = '\([0-9a-f]\{16\}\)'.*/\1/p" "$root/packages/sdk/src/lib/voice-worklets.ts")"
actual="$(sha256sum "$worklets" | cut -c1-16)"
[ -n "$revision" ] && [ "$revision" = "$actual" ] || {
  echo "build.sh: the SDK names voice worklets revision '$revision' but worklets/voice-processors.js hashes to $actual" >&2
  exit 1
}
mkdir -p "$dist/sdk/voice-worklets"
cp "$worklets" "$dist/sdk/voice-worklets/$revision.js"
echo "build.sh: $(find "$dist" -type f | wc -l | tr -d ' ') files, $(du -sh "$dist" | cut -f1), in $dist"
