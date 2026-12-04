#!/usr/bin/env bash
# Builds Gemies-fixtures.apk: the native app (`bloom build android --target native`, nothing
# else) from a copy of this package whose Activity and Gemies screens hold invented rows
# (Fixtures/fixtures.list says which source each Fixtures/*.fixture.bloom replaces, in the copy), to look at those screens.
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

# The copy sits beside this package (packages/native-fixtures, ignored by git), not under .bloom: a
# path dependency in Package.bloom (`../../../oxy`, `../sdk/bloom`) is read relative to the package.
root="$here/../native-fixtures"
rm -rf "$root"
mkdir -p "$root" "$here/.bloom/dist/android"
(cd "$here" && tar --exclude=.bloom --exclude=node_modules -cf - .) | (cd "$root" && tar -xf -)
while read -r fixture target; do
  case "$fixture" in ""|"#"*) continue ;; esac
  cp "$here/Fixtures/$fixture" "$root/$target"
done <"$here/Fixtures/fixtures.list"

(cd "$root" && bloom build android --target native)
cp "$root/.bloom/dist/android/Gemies.apk" "$here/.bloom/dist/android/Gemies-fixtures.apk"
echo "build-fixtures: $here/.bloom/dist/android/Gemies-fixtures.apk"
