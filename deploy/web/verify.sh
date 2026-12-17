#!/usr/bin/env bash
# Checks a deployed Bloom web app with curl alone: the page's head tags, every icon, the manifest and the card picture,
# the headers that keep a beta out of search results and cache hashed chunks, a deep link, and a missing chunk; and
# what gemies.ai answered before the Bloom app (main's Expo Worker): the site's files, the SDK's voice worklets with
# open CORS and a year's cache, the legal pages' 301 to oxy.so and a real 404.
#
#   deploy/web/verify.sh beta.example.org            # as the host resolves
#   RESOLVE_IP=1.2.3.4 deploy/web/verify.sh beta.example.org   # before a local resolver knows a new host
#   ORIGIN=http://127.0.0.1:8791 deploy/web/verify.sh beta.gemies.ai   # `wrangler dev` of the built Worker
#
# Exits 1 when an own file is not 200, an icon is not an image, or a header is missing. A zone's bot protection that
# answers a challenge (403) to a path shows here as a failure of that path: it is the zone's, not the app's.
set -uo pipefail
host="${1:?usage: verify.sh <host>}"
ip="${RESOLVE_IP:-}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0
origin="${ORIGIN:-}"
c() {
  if [[ -n "$origin" ]]; then
    local args=()
    for arg in "$@"; do args+=("${arg/https:\/\/$host/$origin}"); done
    curl --max-time 30 -s "${args[@]}"
  elif [[ -n "$ip" ]]; then curl --resolve "$host:443:$ip" --max-time 30 -s "$@"; else curl --max-time 30 -s "$@"; fi
}
bad() { echo "  FAIL $*"; failed=1; }

echo "== $host /"
headers="$(c -I "https://$host/")"
echo "$headers" | grep -i -E '^HTTP|content-type|x-robots|cache-control' | tr -d '\r'
echo "$headers" | grep -q -i 'x-robots-tag: noindex' || echo "  (no noindex: expected only once the app is on its normal domain)"
c "https://$host/" -o "$tmp/index.html"
# The title may carry the document origin's mark (`<title data-bloom-head="server">`, web.documents).
grep -q -E '<title[ >]' "$tmp/index.html" || bad "no <title>"
echo "== head tags"
grep -o -E '<(title|meta (name|property)="(description|theme-color|application-name|og:[a-z:]+|twitter:[a-z:]+|apple-mobile-web-app-title)"|link rel="(manifest|icon|apple-touch-icon|canonical|preload)")[^>]*>' "$tmp/index.html" | cut -c1-170

echo "== files the page and its manifest name"
{
  grep -o -E '(href|content)="(https?://[^"]*|/[^"]*)\.(ico|png|jpg|webmanifest)"' "$tmp/index.html" | sed -E 's/^(href|content)="//; s/"$//'
  c "https://$host/manifest.webmanifest" | grep -o -E '"src":"[^"]*"' | sed -E 's/"src":"//; s/"$//'
} | sort -u >"$tmp/urls"
while read -r url; do
  case "$url" in
    http*) full="$url" ; own=0 ;;
    *) full="https://$host$url" ; own=1 ;;
  esac
  if [[ $own = 1 ]]; then out="$(c -o "$tmp/file" -w '%{http_code} %{content_type} %{size_download}B' "$full")"; else out="$(curl --max-time 30 -s -o "$tmp/file" -w '%{http_code} %{content_type} %{size_download}B' "$full")"; fi
  echo "$url -> $out | $(file -b "$tmp/file" | cut -c1-70)"
  [[ "$out" == 200* ]] || bad "$url"
  case "$url" in *.png | *.jpg | *.ico) file -b "$tmp/file" | grep -q -i -E 'image|icon' || bad "$url is not an image" ;; esac
done <"$tmp/urls"
manifest="$(c -o /dev/null -w '%{http_code} %{content_type}' "https://$host/manifest.webmanifest")"
echo "/manifest.webmanifest -> $manifest"
[[ "$manifest" == 200* ]] || bad "/manifest.webmanifest"

echo "== chunk, deep link, missing chunk"
chunk="$(c "https://$host/entry.js" | grep -o -E 'chunk-[a-z0-9]+\.js' | head -n 1)"
echo "$chunk: $(c -I "https://$host/$chunk" | grep -i cache-control | tr -d '\r')"
c -I "https://$host/$chunk" | grep -q -i 'immutable' || bad "a hashed chunk is not immutable"
# A gemie that exists: with the document origin an unknown handle is a real 404 (routes/webDocuments.ts).
deep="$(c -o /dev/null -w '%{http_code} %{content_type}' -H 'Accept: text/html' -H 'Sec-Fetch-Mode: navigate' "https://$host/@alia")"
echo "/@alia -> $deep"
[[ "$deep" == "200 text/html"* ]] || bad "a deep link does not answer the shell"
missing="$(c -o /dev/null -w '%{http_code}' "https://$host/chunk-notthere.js")"
echo "missing chunk -> $missing"
[[ "$missing" == 404 ]] || bad "a missing chunk is not 404"

echo "== the site's files"
for path in /robots.txt /sitemap.xml /llms.txt /manifest.json; do
  out="$(c -o /dev/null -w '%{http_code} %{content_type}' "https://$host$path")"
  echo "$path -> $out"
  case "$out" in "200 text/html"* | [!2]*) bad "$path is not the file" ;; esac
done
c "https://$host/manifest.json" | grep -o -E '"src": *"[^"]*"' | sed -E 's/"src": *"//; s/"$//' | while read -r icon; do
  out="$(c -o /dev/null -w '%{http_code} %{content_type}' "https://$host$icon")"
  echo "$icon -> $out"
  [[ "$out" == "200 image/"* ]] || echo "  FAIL $icon" >>"$tmp/failed"
done
[[ -s "$tmp/failed" ]] && { cat "$tmp/failed"; failed=1; }
# The revision the SDK of this checkout names (`VOICE_WORKLETS_REVISION`).
sdk="$(dirname "${BASH_SOURCE[0]}")/../../packages/sdk/src/lib/voice-worklets.ts"
worklet="$(sed -n "s/^export const VOICE_WORKLETS_REVISION = '\([0-9a-f]\{16\}\)';/\1/p" "$sdk")"
[[ -n "$worklet" ]] || bad "no VOICE_WORKLETS_REVISION in $sdk"
headers="$(c -D - -o /dev/null -H 'Origin: https://mention.org' "https://$host/sdk/voice-worklets/$worklet.js" | tr -d '\r')"
echo "/sdk/voice-worklets/$worklet.js -> $(echo "$headers" | grep -i -E '^HTTP|^content-type|^access-control-allow-origin|^cache-control' | tr '\n' ' ')"
echo "$headers" | grep -q -E '^HTTP/[0-9.]+ 200' || bad "the voice worklets are not served"
echo "$headers" | grep -q -i '^access-control-allow-origin: \*' || bad "the voice worklets have no open CORS"
echo "$headers" | grep -q -i '^cache-control:.*immutable' || bad "the voice worklets are not immutable"

echo "== legal redirects, a real 404"
for path in /terms /terms/ /privacy /privacy/; do
  out="$(c -o /dev/null -w '%{http_code} %{redirect_url}' "https://$host$path")"
  echo "$path -> $out"
  [[ "$out" == "301 https://oxy.so/transparency/legal/"* ]] || bad "$path is not a 301 to oxy.so"
done
out="$(c -D - -o /dev/null "https://$host/nope/nothing" | tr -d '\r')"
echo "/nope/nothing -> $(echo "$out" | grep -i -E '^HTTP|^x-robots-tag' | tr '\n' ' ')"
echo "$out" | grep -q -E '^HTTP/[0-9.]+ 404' || bad "an address no route has is not a 404"
exit "$failed"
