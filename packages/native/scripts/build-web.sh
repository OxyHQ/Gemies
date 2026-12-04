#!/usr/bin/env bash
# Builds the web page of the native Gemies from the same `.bloom` sources the Android app is
# built from: `bloom build web --renderer dom`, no React, no react-dom, no JSX runtime.
# Writes .bloom/dist/web/ (index.html, entry.js, bloom.css, fonts) and checks the bundle.
#
#   packages/native/scripts/build-web.sh
#
# Needs `bloom` on PATH and bun (Bloom bundles with it). The bundle imports
# `@oxy.so/bloom-language/text` and Bloom's DOM build does not write that module into `.bloom/std`
# (docs/native-migration.md, "Huecos de Bloom", gap 5): it resolves from a `node_modules` above
# this package. Inside the Gemies checkout that is the monorepo's own; in an isolated copy of the
# package the build stops at `Could not resolve: "@oxy.so/bloom-language/text"`. This script does
# nothing about it (no link, no install).
#
# The page is `Settings/GeneralSettingsPage`: the Android app draws the same `GeneralSettings`
# inside a NavigationStack, which the DOM renderer does not draw yet (gap 4).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"
command -v bloom >/dev/null || { echo "build-web: bloom is not on PATH" >&2; exit 2; }

"$here/scripts/gen-web-catalogs.sh" --check
bloom build web --renderer dom --release --view Settings/GeneralSettingsPage

dist="$here/.bloom/dist/web"
bundle="$dist/entry.js"
[ -f "$bundle" ] || { echo "build-web: $bundle was not written" >&2; exit 1; }

# The bundle must not carry React. Bloom's own check fails the build on a reach; this reads the
# result again, because the claim is the product's.
bad="$(LC_ALL=C grep -a -o -E 'react-dom|react-native|react/jsx|jsx-runtime|jsxDEV|__REACT_|react-is|scheduler' "$bundle" | LC_ALL=C sort -u | tr '\n' ' ' || true)"
# Bloom's DOM runtime names a React *host* hook (`E()?.react`) for pages mounted from React; it is
# dead code here, and it is the only 'react' the bundle may hold.
other="$(LC_ALL=C grep -a -o -i -E '[a-z_.-]*react[a-z_.-]*' "$bundle" | LC_ALL=C sort -u | tr '\n' ' ' || true)"
if [ -n "$bad" ]; then
  echo "build-web: the bundle names React: $bad" >&2
  exit 1
fi
echo "build-web: bundle $(wc -c <"$bundle" | tr -d ' ') bytes ($(gzip -c "$bundle" | wc -c | tr -d ' ') gzip); css $(wc -c <"$dist/bloom.css" | tr -d ' ') bytes"
echo "build-web: strings holding 'react' in the bundle: ${other:-none}"
echo "build-web: page in $dist"
