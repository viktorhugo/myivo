#!/usr/bin/env bash
# Prints the CSP hash ('sha256-...') of every inline <script> in the web
# index.html, to paste into the Content-Security-Policy of the Caddyfile.
# Uses the built file when it exists (that is what Caddy serves), otherwise
# the source file.
#
# Usage: ./scripts/csp-hash-script-inline.sh [path/to/index.html]
set -euo pipefail

DIR_PROYECTO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ $# -ge 1 ]; then
  ARCHIVO="$1"
elif [ -f "$DIR_PROYECTO/apps/web/dist/index.html" ]; then
  ARCHIVO="$DIR_PROYECTO/apps/web/dist/index.html"
else
  ARCHIVO="$DIR_PROYECTO/apps/web/index.html"
fi

python3 - "$ARCHIVO" <<'EOF'
import base64, hashlib, re, sys
html = open(sys.argv[1], encoding="utf-8").read()
scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
if not scripts:
    sys.exit("No inline <script> found in " + sys.argv[1])
for contenido in scripts:
    digest = hashlib.sha256(contenido.encode("utf-8")).digest()
    print("'sha256-" + base64.b64encode(digest).decode() + "'")
EOF
