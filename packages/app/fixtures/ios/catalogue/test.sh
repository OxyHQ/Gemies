#!/usr/bin/env bash
# Compare both renderers in the same installed release binary and JS bundle.
set -euo pipefail
fixture=$(cd "$(dirname "$0")" && pwd)
app=$(cd "$fixture/../../.." && pwd)
device=$1
product=$2
work=$(mktemp -d "${TMPDIR:-/tmp}/gemies-shelves.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cp -R "$product" "$work/Gemies.app"
cd "$app"
EXPO_PUBLIC_ALIA_FIXTURES=1 bunx expo export:embed --platform ios --dev false --minify false \
  --entry-file "$app/fixtures/native-entry.tsx" --bundle-output "$work/fixture.jsbundle" --assets-dest "$work/Gemies.app"
"$app/ios/Pods/hermes-engine/destroot/bin/hermesc" -emit-binary -O -out "$work/Gemies.app/main.jsbundle" "$work/fixture.jsbundle"
# Simulator validation requires signing the copy after replacing its assets.
codesign --force --sign - "$work/Gemies.app"
xcrun simctl terminate "$device" ai.gemies.app || true
xcrun simctl install "$device" "$work/Gemies.app"
cp -R "$fixture/App" "$fixture/UITests" "$fixture/project.yml" "$work/"
cd "$work"
xcodegen generate --quiet
result="${RUNNER_TEMP:-$work}/GemiesShelves.xcresult"
if ! xcodebuild test -quiet -scheme ShelfProbe -project ShelfProbe.xcodeproj -parallel-testing-enabled NO \
  -destination "platform=iOS Simulator,id=$device" -resultBundlePath "$result"; then
  if [[ -d "$result" ]]; then xcrun xcresulttool get test-results tests --path "$result" --compact; fi
  exit 1
fi
xcrun xcresulttool get test-results metrics --path "$result" --compact
