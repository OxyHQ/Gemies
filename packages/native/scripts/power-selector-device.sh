#!/usr/bin/env bash
# The power selector on a device or emulator (the regression of 402149825: the chip took the touch and the slider never opened).
# Opens Alia's home, expands the composer, taps «Auto ⌄», checks the slider's panel is up (a SeekBar named "Power"), drags the knob to the third stop,
# and reads the chip back with uiautomator: it must name another level. `adb` and the serial come from the environment (ANDROID_SERIAL).
# Uses the app's example data (the preview), so nothing leaves the device; it never signs in.
#
#   ANDROID_SERIAL=emulator-5572 packages/native/scripts/power-selector-device.sh
set -euo pipefail
PKG=ai.gemies.app.nativedev
ADB=${ADB:-adb}
dump() { $ADB shell uiautomator dump /sdcard/ps.xml >/dev/null 2>&1; $ADB exec-out cat /sdcard/ps.xml; }
$ADB shell am force-stop "$PKG"; sleep 1
$ADB shell am start -n "$PKG/.MainActivity" >/dev/null; sleep 9
size=$($ADB shell wm size | tail -1 | sed -E 's/.*: ([0-9]+)x([0-9]+).*/\1 \2/'); set -- $size; W=$1; H=$2
# the composer's resting pill sits above the tab bar; a tap on it expands it
$ADB shell input tap $((W / 2)) $((H * 88 / 100)); sleep 3
before=$(dump | grep -o 'content-desc="Power [A-Za-z ]*"' | head -1 || true)
echo "chip before: ${before:-none}"
[ -n "$before" ] || { echo "FAIL: the power chip is not on screen" >&2; exit 1; }
# the chip is the node named «Power <level>»: tap its centre
bounds=$(dump | grep -o 'content-desc="Power [A-Za-z ]*"[^>]*bounds="\[[0-9,]*\]\[[0-9,]*\]"' | head -1 | sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"/\1 \2 \3 \4/')
set -- $bounds; $ADB shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 2
dump | grep -q 'class="android.widget.SeekBar"' || { echo "FAIL: the slider did not open" >&2; exit 1; }
echo "slider: open"
# the knob starts at the first stop, in the panel's row; drag it to the third
# the saved level survives runs: from the first stop (Auto) go to the third, from any other go back to the first
stop=57; case "$before" in *Auto*) stop=57 ;; *) stop=16 ;; esac
start=16; case "$before" in *Auto*) start=16 ;; *Medium*) start=30 ;; *XHigh*) start=72 ;; *) start=44 ;; esac
$ADB shell input swipe $((W * start / 100)) $((H * 59 / 100)) $((W * stop / 100)) $((H * 59 / 100)) 600; sleep 2
after=$(dump | grep -o 'content-desc="Power [A-Za-z ]*"' | head -1 || true)
echo "chip after: ${after:-none}"
[ -n "$after" ] && [ "$after" != "$before" ] || { echo "FAIL: the level did not change" >&2; exit 1; }
echo "ok"
