#!/usr/bin/env bash
# Build the real generated row and Gemies' iOS scrolling surface without the unrelated application pods.
set -euo pipefail
fixture=$(cd "$(dirname "$0")" && pwd)
module=$(cd "$fixture/../../../modules/gemies-bloom-ios" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/gemies-exchange.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
node "$module/generate.mjs"
package="$module/build/$(cat "$module/build/artifact")"
cp -R "$fixture/App" "$fixture/UITests" "$fixture/project.yml" "$work"
# Use the same licensed variable face the application registers through BloomProvider.
app_dir=$(cd "$fixture/../../.." && pwd)
fonts="$app_dir/../../node_modules/@oxy.so/bloom/src/fonts/assets"
if [[ -f "$fonts/InterVariable.ttf" ]]; then
  cp "$fonts/InterVariable.ttf" "$fonts/Inter-OFL.txt" "$work/App/"
else
  version=$(node -p 'require(process.argv[1]).dependencies["@oxy.so/bloom"]' "$app_dir/package.json")
  archive=$(npm pack --ignore-scripts --silent --pack-destination "$work" "@oxy.so/bloom@$version")
  tar -xzf "$work/$archive" --strip-components=4 -C "$work/App" \
    package/src/fonts/assets/InterVariable.ttf package/src/fonts/assets/Inter-OFL.txt
fi
mkdir "$work/Native"
cp "$module"/exchange/*.swift "$work/Native/"
ln -s "$package" "$work/Generated"
cd "$work"
xcodegen generate --quiet
device=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
for runtime, devices in reversed(list(json.load(sys.stdin)["devices"].items())):
    if ".iOS-" in runtime:
        for device in devices:
            if device["name"].startswith("iPhone"):
                print(device["udid"])
                sys.exit(0)
sys.exit("No available iPhone simulator")')
xcrun simctl boot "$device" || xcrun simctl bootstatus "$device" -b
xcrun simctl bootstatus "$device" -b
result="${RUNNER_TEMP:-$work}/GemiesExchange.xcresult"
if ! xcodebuild test -quiet -scheme ExchangeCheck -project ExchangeCheck.xcodeproj \
  -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO -resultBundlePath "$result"; then
  if [[ -d "$result" ]]; then xcrun xcresulttool get test-results tests --path "$result" --compact; fi
  exit 1
fi
