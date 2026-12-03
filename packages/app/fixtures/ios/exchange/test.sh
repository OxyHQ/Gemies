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
