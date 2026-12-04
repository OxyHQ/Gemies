#!/usr/bin/env bash
# Builds Gemies-fixtures.apk: the native app (`bloom build android --target native`, nothing
# else) from a copy of this package whose Activity and Gemies screens hold invented rows
# (Fixtures/*.fixture.bloom replace Sources/*/…Source.bloom in the copy), to look at those screens.
# It is a debug build and never a release: scripts/check-fixtures-absent.sh fails any APK that
# carries the marker, and the real app is built with `bloom build android --target native`.
#
#   packages/native/scripts/build-fixtures.sh
#
# Needs `bloom` on PATH, the Android SDK ($ANDROID_HOME), a JDK 17+ and Gradle 9.4.1
# ($BLOOM_GRADLE or $GRADLE_HOME). Writes .bloom/dist/android/Gemies-fixtures.apk.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command -v bloom >/dev/null || { echo "build-fixtures: bloom is not on PATH" >&2; exit 2; }

root="$here/.bloom/fixtures-pkg"
rm -rf "$root"
mkdir -p "$root" "$here/.bloom/dist/android"
(cd "$here" && tar --exclude=.bloom --exclude=node_modules -cf - .) | (cd "$root" && tar -xf -)
cp "$here/Fixtures/ActivitySource.fixture.bloom" "$root/Sources/ActivityKit/ActivitySource.bloom"
cp "$here/Fixtures/ActivityDebugBar.fixture.bloom" "$root/Sources/Activity/ActivityDebugBar.bloom"
cp "$here/Fixtures/CatalogSource.fixture.bloom" "$root/Sources/CatalogKit/CatalogSource.bloom"
cp "$here/Fixtures/CatalogDebugBar.fixture.bloom" "$root/Sources/Catalog/CatalogDebugBar.bloom"

(cd "$root" && bloom build android --target native)
cp "$root/.bloom/dist/android/Gemies.apk" "$here/.bloom/dist/android/Gemies-fixtures.apk"
echo "build-fixtures: $here/.bloom/dist/android/Gemies-fixtures.apk"
