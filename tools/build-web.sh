#!/usr/bin/env bash
# Assemble a standalone copy of the game in OUT (default: dist).
#   bash tools/build-web.sh dist            # GitHub Pages: Three.js from the CDN
#   bash tools/build-web.sh www --bundle    # Android app: Three.js copied in (works offline)
#
# index.html is authored as an Artifact page (the host adds <!doctype>/<html>);
# here we add them so it runs in standards mode on any web server.
set -euo pipefail

OUT="${1:-dist}"
MODE="${2:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

rm -rf "$OUT"
mkdir -p "$OUT"
{
  echo '<!doctype html>'
  echo '<html lang="en">'
  cat index.html
  echo '</html>'
} > "$OUT/index.html"
cp -R js assets icons tests.html manifest.webmanifest "$OUT/"
sed "s/__BUILD__/${GITHUB_SHA:-dev}/" sw.js > "$OUT/sw.js"
touch "$OUT/.nojekyll"

# Optional TURN relay for online play (repository secrets, never committed).
# TURN_URLS: comma-separated, e.g. "turn:relay.example.com:443?transport=tcp,turns:relay.example.com:443"
if [ -n "${TURN_URLS:-}" ]; then
  TURN_JSON="$(python3 -c 'import json,os; print(json.dumps([{"urls":[u.strip() for u in os.environ["TURN_URLS"].split(",") if u.strip()],"username":os.environ.get("TURN_USERNAME",""),"credential":os.environ.get("TURN_CREDENTIAL","")}]))')"
  python3 - "$OUT/js/net/online.js" "$TURN_JSON" <<'PY'
import sys
path, js = sys.argv[1], sys.argv[2]
src = open(path).read()
assert '/*__TURN__*/ null' in src, 'TURN placeholder missing'
open(path, 'w').write(src.replace('/*__TURN__*/ null', js))
PY
  echo "TURN relay configured"
fi

if [ "$MODE" = "--bundle" ]; then
  # Requires `npm install three@0.160.0` beforehand (done in CI, never locally).
  V="$OUT/vendor/three"
  mkdir -p "$V/build" "$V/jsm"
  cp node_modules/three/build/three.module.js "$V/build/"
  for d in environments lights lines loaders utils; do
    cp -R "node_modules/three/examples/jsm/$d" "$V/jsm/"
  done
  # PeerJS for online play, loaded from the app itself instead of the CDN
  mkdir -p "$OUT/vendor/peerjs"
  cp node_modules/peerjs/dist/peerjs.min.js "$OUT/vendor/peerjs/"
  sed -i.bak 's#https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js#./vendor/peerjs/peerjs.min.js#' "$OUT/js/net/online.js"
  rm -f "$OUT/js/net/online.js.bak"
  grep -q './vendor/peerjs/peerjs.min.js' "$OUT/js/net/online.js" || { echo "PeerJS path not replaced"; exit 1; }
  for f in "$OUT/index.html" "$OUT/tests.html"; do
    sed -i.bak \
      -e 's#https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js#./vendor/three/build/three.module.js#' \
      -e 's#https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/#./vendor/three/jsm/#' \
      "$f"
    rm -f "$f.bak"
  done
fi

echo "Built $OUT"
