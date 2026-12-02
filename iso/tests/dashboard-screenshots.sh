#!/bin/bash
# Screenshot the Waypoint OS dashboard pages with headless Chrome/Chromium.
# Usage: dashboard-screenshots.sh <base-url> <outdir> [prefix]
set -uo pipefail
BASE=$1; OUT=$2; P=${3:-dash}; mkdir -p "$OUT"
CHROME=$(command -v google-chrome chromium chromium-browser 2>/dev/null | head -1)
[[ -n $CHROME ]] || { echo "no chrome/chromium"; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd)
CHROME=$CHROME timeout 300 node "$HERE/cdp-shot.mjs" "$BASE" "$OUT" "$P" /home:home /settings/radio:radio "/library:library:Show Books admin login" /settings/about:about || echo "screenshot driver failed"
res=0
check(){ local page=$1 name=$2; shift 2; local html; html=$(cat "$OUT/$P-$name.html" 2>/dev/null)
  for want in "$@"; do grep -q -- "$want" <<<"$html" && echo "PASS $page contains \"$want\"" || { echo "FAIL $page missing \"$want\""; res=1; }; done; }
check /home home 'Waypoint OS' 'data-testid="tile-library"' 'data-testid="tile-hardware"' 'data-testid="tile-radio"' 'data-testid="tile-firstboot"' '\*99' 'License required'
check /settings/radio radio 'Radio AI Gateway' 'Station ID interval' 'Written to /etc/radio-ai-gateway/config.yaml' 'License required'
check /library library 'Add Your Books' 'devhost-Sample-PW\|Books login: '
check /settings/about about 'Crosstalk Solutions' 'Project N.O.M.A.D.'
rm -f "$OUT/$P"-*.html  # may contain the Books password
exit $res
