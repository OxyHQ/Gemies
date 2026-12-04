#!/usr/bin/env bash
# The version shown in Settings → About (Sources/Settings/About.bloom) must be Package.bloom's.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
manifest="$(sed -n 's/^ *version: "\([^"]*\)".*/\1/p' "$here/Package.bloom" | head -1)"
shown="$(sed -n 's/^public let APP_VERSION = "\([^"]*\)".*/\1/p' "$here/Sources/Settings/About.bloom")"
[ -n "$manifest" ] && [ "$manifest" = "$shown" ] || { echo "check-version: Package.bloom says '$manifest', About.bloom says '$shown'" >&2; exit 1; }
echo "check-version: $manifest"
