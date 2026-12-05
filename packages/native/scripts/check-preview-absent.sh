#!/usr/bin/env bash
# Fails when an APK holds the TEMPORARY "Preview signed in" switch and its example data (PreviewSession): the module's marker
# string is in its dex. A store build (scripts/build-store.sh) must never carry it; the test APK installed on a device may.
# Temporary like the preview itself: delete this script with the module (docs/native-migration.md, "Vista previa").
set -uo pipefail
apk="${1:?usage: check-preview-absent.sh <apk>}"
[ -f "$apk" ] || { echo "check-preview-absent: $apk is not a file" >&2; exit 2; }
marker="gemies-preview-session-example-data"
for dex in $(unzip -Z1 "$apk" | grep -E '^classes[0-9]*\.dex$'); do
  # `grep -c` reads the whole dex: with `-q` it would stop early and `pipefail` would turn that into "not found".
  hits="$(unzip -p "$apk" "$dex" | LC_ALL=C grep -a -c "$marker" || true)"
  if [ "${hits:-0}" -gt 0 ]; then
    echo "check-preview-absent: $apk carries the preview ($dex)" >&2
    exit 1
  fi
done
echo "check-preview-absent: $apk has no preview"
