#!/bin/bash
# Navigation checks on an emulator or a test device (never the owner's phone): deep links by handle, back, the logo to the home, the exchange's single arrow.
# usage: SERIAL=emulator-5572 scripts/navigation-device.sh   (the app is installed; it needs the preview data on, as the screenshots do)
set -u
A="${ANDROID_HOME:?}/platform-tools/adb"; S="${SERIAL:-emulator-5572}"; P=ai.gemies.app.nativedev
fail=0
adbs() { "$A" -s "$S" "$@"; }
dump() { adbs shell uiautomator dump /sdcard/nav.xml >/dev/null 2>&1; adbs exec-out cat /sdcard/nav.xml; }
open() { adbs shell am force-stop $P; sleep 1; adbs shell am start -a android.intent.action.VIEW -d "$1" -n $P/.MainActivity >/dev/null; sleep "${2:-9}"; }
check() { # name, xml, grep pattern, expected count (default at least 1)
  local n; n=$(grep -o "$3" <<<"$2" | wc -l | tr -d ' ')
  if [ -n "${4:-}" ]; then [ "$n" = "$4" ] && echo "ok   $1" || { echo "FAIL $1 (found $n, wanted $4)"; fail=1; }
  else [ "$n" -ge 1 ] && echo "ok   $1" || { echo "FAIL $1"; fail=1; }; fi
}
adbs shell settings put global animator_duration_scale 0
open "gemies://@pepe"; x=$(dump)
check "@pepe: a chat with its Back" "$x" 'content-desc="Back"'
check "@pepe: Pepe's call button" "$x" 'content-desc="Call"'
open "gemies://@pepe/details"; x=$(dump)
check "@pepe/details: Back" "$x" 'content-desc="Back"'
check "@pepe/details: the four actions" "$x" 'content-desc="Chat"'
open "gemies://@zzz"; x=$(dump)
check "@zzz: not here" "$x" 'This gemie is not here'
check "@zzz: with its Back" "$x" 'content-desc="Back"'
open "gemies://c/preview-exchange"; x=$(dump)
check "exchange: one Back" "$x" 'content-desc="Back"' 1
open "gemies://c/preview-group"; x=$(dump)
check "group /c/<id>: Back" "$x" 'content-desc="Back"'
open "gemies://@pepe"; adbs shell input keyevent 4; sleep 3; x=$(dump)
check "back from a deep link: the home" "$x" 'Ask me'
open "gemies://@pepe"; x=$(dump)
b=$(grep -o 'content-desc="Open navigation"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' <<<"$x" | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -1)
if [ -n "$b" ]; then
  cx=$(sed -E 's/\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]/\1 \3/' <<<"$b" | awk '{print int(($1+$2)/2)}'); cy=$(sed -E 's/\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]/\2 \4/' <<<"$b" | awk '{print int(($1+$2)/2)}')
  adbs shell input tap "$cx" "$cy"; sleep 3; x=$(dump)
  h=$(grep -o 'content-desc="Go to home"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' <<<"$x" | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -1)
  if [ -n "$h" ]; then
    hx=$(sed -E 's/\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]/\1 \3/' <<<"$h" | awk '{print int(($1+$2)/2)}'); hy=$(sed -E 's/\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]/\2 \4/' <<<"$h" | awk '{print int(($1+$2)/2)}')
    adbs shell input tap "$hx" "$hy"; sleep 3; x=$(dump)
    check "the logo goes to the home" "$x" 'Ask me'
  else echo "FAIL the drawer has no Go to home"; fail=1; fi
else echo "FAIL no menu button to open the drawer"; fail=1; fi
adbs shell settings put global animator_duration_scale 1
exit $fail
