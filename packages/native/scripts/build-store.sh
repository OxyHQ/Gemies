#!/usr/bin/env bash
# Builds Gemies-store.apk: the native app for the stores, from a copy of this package whose PreviewSession module is the
# stub of Stores/PreviewSession.store.bloom (never active, no example data). The installed test APK built straight from this
# package HAS the temporary "Preview signed in" switch (docs/native-migration.md, "Vista previa"); a store build must not,
# and scripts/check-preview-absent.sh fails an APK that does. TEMPORARY, like the preview: it goes with it.
#
#   packages/native/scripts/build-store.sh
#
# Needs `bloom` on PATH, the Android SDK ($ANDROID_HOME), a JDK 17+ and Gradle 9.4.1 ($BLOOM_GRADLE or $GRADLE_HOME).
# Writes .bloom/dist/android/Gemies-store.apk.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command -v bloom >/dev/null || { echo "build-store: bloom is not on PATH" >&2; exit 2; }

# The copy sits beside this package (packages/native-store, ignored by git): a path dependency in Package.bloom is
# read relative to the package.
root="$here/../native-store"
rm -rf "$root"
mkdir -p "$root" "$here/.bloom/dist/android"
(cd "$here" && tar --exclude=.bloom --exclude=node_modules -cf - .) | (cd "$root" && tar -xf -)
rm -f "$root"/Sources/PreviewSession/*.bloom
cp "$here/Stores/PreviewSession.store.bloom" "$root/Sources/PreviewSession/PreviewSession.bloom"

(cd "$root" && bloom build android --target native --release)
cp "$root/.bloom/dist/android/Gemies.apk" "$here/.bloom/dist/android/Gemies-store.apk"
"$here/scripts/check-preview-absent.sh" "$here/.bloom/dist/android/Gemies-store.apk"
echo "build-store: $here/.bloom/dist/android/Gemies-store.apk"
