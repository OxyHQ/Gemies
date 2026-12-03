#!/usr/bin/env bash
# Reuse the production binary and replace its JS bundle only in a temporary, separately signed copy.
set -euo pipefail
app=$(cd "$(dirname "$0")/../.." && pwd)
device=$1
product=$2
fixture=$(cd "$3" && pwd)
scheme=$4
work=$(mktemp -d "${TMPDIR:-/tmp}/gemies-fixture.XXXXXXXX")
# A draft may test a pinned Bloom candidate without changing the installed Release
# or the workspace lockfile. Restore the real package even if bundling fails.
cleanup() {
  if [[ -e "$work/original-bloom" || -L "$work/original-bloom" ]]; then
    rm -rf "$installed"
    mv "$work/original-bloom" "$installed"
  fi
  rm -rf "$work"
}
trap cleanup EXIT
if [[ -n "${BLOOM_FIXTURE_PACKAGE:-}" ]]; then
  installed=$(cd "$app" && dirname "$(node -p "require.resolve('@oxy.so/bloom/package.json')")")
  mv "$installed" "$work/original-bloom"
  mkdir -p "$installed"
  tar -xzf "$BLOOM_FIXTURE_PACKAGE" --strip-components=1 -C "$installed"
fi
cp -R "$product" "$work/Gemies.app"
cd "$app"
EXPO_PUBLIC_ALIA_FIXTURES=1 bunx expo export:embed --platform ios --dev false --minify false \
  --entry-file "$app/fixtures/native-entry.tsx" --bundle-output "$work/fixture.jsbundle" --assets-dest "$work/Gemies.app"
"$app/ios/Pods/hermes-engine/destroot/bin/hermesc" -emit-binary -O -out "$work/Gemies.app/main.jsbundle" "$work/fixture.jsbundle"
# Both test renderers use this embedded fixture. A downloaded production update has no fixture routes.
if [[ -f "$work/Gemies.app/Expo.plist" ]]; then
  /usr/libexec/PlistBuddy -c 'Set :EXUpdatesEnabled false' "$work/Gemies.app/Expo.plist" ||
    /usr/libexec/PlistBuddy -c 'Add :EXUpdatesEnabled bool false' "$work/Gemies.app/Expo.plist"
fi
# Simulator validation requires signing the copy after replacing its assets.
codesign --force --sign - "$work/Gemies.app"
xcrun simctl terminate "$device" ai.gemies.app || true
xcrun simctl install "$device" "$work/Gemies.app"
cp -R "$fixture/App" "$fixture/UITests" "$fixture/project.yml" "$work/"
cd "$work"
xcodegen generate --quiet
result="${RUNNER_TEMP:-$work}/${scheme}.xcresult"
if ! xcodebuild test -quiet -scheme "$scheme" -project "$scheme.xcodeproj" -parallel-testing-enabled NO \
  -destination "platform=iOS Simulator,id=$device" -resultBundlePath "$result"; then
  if [[ -d "$result" ]]; then xcrun xcresulttool get test-results tests --path "$result" --compact; fi
  exit 1
fi
if [[ "${5:-}" == metrics ]]; then
  xcrun xcresulttool get test-results metrics --path "$result" --compact
fi
