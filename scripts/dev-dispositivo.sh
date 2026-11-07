#!/usr/bin/env bash
# Prepares the iOS app to test against the local API from a real device
# through a public tunnel (specs/009-publicacion-app-store/quickstart.md).
#
# Usage:
#   1. In another terminal: cloudflared tunnel --url http://localhost:3000
#   2. ./scripts/dev-dispositivo.sh https://<subdominio>.trycloudflare.com
#
# What it does: checks the API answers locally and through the tunnel,
# builds apps/web with VITE_API_BASE_URL pointing at the tunnel, and runs
# `npx cap sync ios`. It never edits apps/api/.env: BETTER_AUTH_URL has to
# be set there by hand (verification-email links and the session cookie
# depend on it) and the API restarted.
#
# Use cloudflared, not tunnelmole: tunnelmole answers 502 to the successful
# POST /auth/sign-in/email even though the API returned 200 (verified on
# 2026-11-06), so sign-in never works through it.
set -euo pipefail

DIR_PROYECTO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR_PROYECTO"

URL_TUNEL="${1:-}"
if [ -z "$URL_TUNEL" ]; then
  echo "Uso: $0 https://<subdominio>.trycloudflare.com" >&2
  echo "Primero levantá el túnel en otra terminal: cloudflared tunnel --url http://localhost:3000" >&2
  exit 2
fi
URL_TUNEL="${URL_TUNEL%/}"

case "$URL_TUNEL" in
  https://*) ;;
  *)
    echo "ERROR: la URL del túnel tiene que ser https:// (el WebView de iOS bloquea http)." >&2
    exit 2
    ;;
esac
case "$URL_TUNEL" in
  *tunnelmole*)
    echo "AVISO: tunnelmole devuelve 502 al login aunque la API responda 200. Usá cloudflared." >&2
    ;;
esac

codigo_http() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$1" || true
}

echo "1/4 API local ..."
if [ "$(codigo_http http://localhost:3000/health)" != "200" ]; then
  echo "ERROR: la API no responde en http://localhost:3000/health. Levantala con: pnpm --filter @cufeo/api dev" >&2
  exit 1
fi

echo "2/4 API a través del túnel ..."
if [ "$(codigo_http "$URL_TUNEL/health")" != "200" ]; then
  echo "ERROR: $URL_TUNEL/health no responde 200. ¿El túnel sigue corriendo? Un túnel rápido nuevo puede tardar unos segundos en estar disponible." >&2
  exit 1
fi

cat <<EOF

IMPORTANTE (a mano, este script no toca .env):
  - apps/api/.env debe tener BETTER_AUTH_URL=$URL_TUNEL
  - si lo cambiaste, reiniciá la API (Ctrl+C y pnpm --filter @cufeo/api dev)
  - al terminar de probar, volvé a BETTER_AUTH_URL=http://localhost:3000 para el desarrollo web normal

EOF

if node -e "process.exit(require('./apps/web/package.json').scripts['build:native'] ? 0 : 1)"; then
  SCRIPT_BUILD="build:native"
else
  SCRIPT_BUILD="build"
fi

echo "3/4 Build de apps/web ($SCRIPT_BUILD) con VITE_API_BASE_URL=$URL_TUNEL ..."
VITE_API_BASE_URL="$URL_TUNEL" pnpm --filter @cufeo/web "$SCRIPT_BUILD"

echo "4/4 npx cap sync ios ..."
(cd apps/web && npx cap sync ios)

echo
echo "Listo. Abrí el proyecto en Xcode (cd apps/web && npx cap open ios) y corré la app en el dispositivo."
