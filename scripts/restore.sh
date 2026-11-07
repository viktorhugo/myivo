#!/usr/bin/env bash
# Restauración de un respaldo cifrado (specs/007-despliegue-produccion, US5,
# FR-020) — el reverso exacto de scripts/backup-db.sh. Pensado para correr
# contra un servidor limpio: `docker compose up -d postgres` (sin `api`
# todavía — así `prisma migrate deploy` no compite por crear el esquema
# antes de que este script restaure el dump completo, que ya trae su propio
# esquema y su propia tabla `_prisma_migrations`).
#
# Uso:
#   ./scripts/restore.sh <archivo-en-backups/-o-nombre-en-el-remoto> --identidad <archivo-llave-privada> [--forzar]
#
# La llave PRIVADA de `age` no vive en el servidor (backup-db.sh cifra solo
# con la pública): se trae al momento de restaurar y se pasa con
# --identidad (o con CUFEO_BACKUP_IDENTITY_FILE). Por compatibilidad, si no
# se pasa ninguna se usa MYIVO_BACKUP_ENCRYPTION_KEY del esquema anterior.
#
# Si el archivo no existe localmente en backups/, se descarga primero desde
# CUFEO_BACKUP_REMOTE. `--forzar` es obligatorio si la base de datos destino
# ya tiene un esquema: borra el esquema `public` completo y restaura encima
# — por defecto este script nunca sobrescribe algo existente (constitution
# Principio I).
#
# La restauración de la base corre en UNA transacción con ON_ERROR_STOP: o
# entra completa o no entra nada. Nunca reporta éxito con un dump a medias.
#
# Con Podman: CUFEO_COMPOSE="podman compose" ./scripts/restore.sh ...
set -euo pipefail

DIR_PROYECTO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR_PROYECTO"

set -a
# shellcheck disable=SC1091
[ -f .env ] && source .env
set +a

DIR_BACKUPS="${CUFEO_BACKUP_DIR:-${MYIVO_BACKUP_DIR:-$DIR_PROYECTO/backups}}"
REMOTO="${CUFEO_BACKUP_REMOTE:-${MYIVO_BACKUP_REMOTE:-}}"
RUTA_IMAGENES="${IMAGE_STORAGE_PATH:-/data/invoices}"
POSTGRES_USUARIO="${POSTGRES_USER:-cufeo}"
POSTGRES_BASE="${POSTGRES_DB:-cufeo}"
# Rol no superusuario con el que la API ejecuta sus consultas para que RLS se
# aplique (lo crea una migración de Prisma). pg_dump no incluye roles, así
# que en un servidor nuevo hay que crearlo antes de restaurar los GRANT.
ROL_APP="${CUFEO_APP_ROLE:-cufeo_app}"
read -r -a COMPOSE <<<"${CUFEO_COMPOSE:-docker compose}"

ARCHIVO_ARG=""
FORZAR=""
IDENTIDAD="${CUFEO_BACKUP_IDENTITY_FILE:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --forzar) FORZAR="1" ;;
    --identidad)
      shift
      IDENTIDAD="${1:-}"
      ;;
    *) ARCHIVO_ARG="$1" ;;
  esac
  shift
done

if [ -z "$ARCHIVO_ARG" ]; then
  echo "Uso: $0 <archivo-en-backups/-o-nombre-en-el-remoto> --identidad <archivo-llave-privada> [--forzar]" >&2
  exit 2
fi

psql_destino() {
  "${COMPOSE[@]}" exec -T postgres psql -U "$POSTGRES_USUARIO" -d "$POSTGRES_BASE" "$@"
}

TMPDIR_RESTORE="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_RESTORE"' EXIT

if [ -n "$IDENTIDAD" ]; then
  if [ ! -f "$IDENTIDAD" ]; then
    echo "ERROR: no existe el archivo de identidad '$IDENTIDAD'." >&2
    exit 2
  fi
  ARCHIVO_IDENTIDAD="$IDENTIDAD"
elif [ -n "${MYIVO_BACKUP_ENCRYPTION_KEY:-}" ]; then
  echo "AVISO: usando MYIVO_BACKUP_ENCRYPTION_KEY del .env (esquema anterior). La llave privada no debería vivir en el servidor." >&2
  ARCHIVO_IDENTIDAD="$TMPDIR_RESTORE/identidad.txt"
  printf '%s\n' "$MYIVO_BACKUP_ENCRYPTION_KEY" >"$ARCHIVO_IDENTIDAD"
  chmod 600 "$ARCHIVO_IDENTIDAD"
else
  echo "ERROR: falta la llave privada de age — pasala con --identidad <archivo> (o CUFEO_BACKUP_IDENTITY_FILE)." >&2
  exit 2
fi

# Resuelve el archivo: local tal cual, local dentro de backups/, o lo baja del remoto.
if [ -f "$ARCHIVO_ARG" ]; then
  ARCHIVO_CIFRADO="$ARCHIVO_ARG"
elif [ -f "$DIR_BACKUPS/$ARCHIVO_ARG" ]; then
  ARCHIVO_CIFRADO="$DIR_BACKUPS/$ARCHIVO_ARG"
else
  if [ -z "$REMOTO" ]; then
    echo "ERROR: '$ARCHIVO_ARG' no existe localmente y falta CUFEO_BACKUP_REMOTE para buscarlo en el remoto." >&2
    exit 2
  fi
  echo "No está localmente — descargando desde $REMOTO ..."
  mkdir -p "$DIR_BACKUPS"
  rclone copy "$REMOTO/$ARCHIVO_ARG" "$DIR_BACKUPS/"
  ARCHIVO_CIFRADO="$DIR_BACKUPS/$ARCHIVO_ARG"
fi

if [ ! -f "$ARCHIVO_CIFRADO" ]; then
  echo "ERROR: no se pudo resolver el archivo '$ARCHIVO_ARG'." >&2
  exit 2
fi

# Descifrar ANTES de tocar la base: una llave equivocada o un archivo
# corrupto se detecta sin haber borrado nada.
# Exit 3, no 1: el código 1 queda reservado para la precondición de
# seguridad (contracts/backup-restore.md).
if ! age -d -i "$ARCHIVO_IDENTIDAD" -o "$TMPDIR_RESTORE/combinado.tar" "$ARCHIVO_CIFRADO"; then
  echo "ERROR: no se pudo descifrar '$ARCHIVO_CIFRADO' — ¿la llave privada corresponde a CUFEO_BACKUP_RECIPIENT?" >&2
  exit 3
fi
if ! tar -xf "$TMPDIR_RESTORE/combinado.tar" -C "$TMPDIR_RESTORE" \
  || [ ! -s "$TMPDIR_RESTORE/db.sql.gz" ] || [ ! -s "$TMPDIR_RESTORE/imagenes.tar.gz" ]; then
  echo "ERROR: el respaldo no contiene db.sql.gz e imagenes.tar.gz válidos." >&2
  exit 3
fi

# Precondición de seguridad (constitution Principio I): nunca pisar un
# esquema existente sin confirmación explícita.
TABLAS_EXISTENTES="$(psql_destino -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public'" | tr -d '[:space:]')"
if [ "${TABLAS_EXISTENTES:-0}" != "0" ]; then
  if [ -z "$FORZAR" ]; then
    CONTEO_EXISTENTE="$(psql_destino -tAc 'SELECT COUNT(*) FROM facturas' 2>/dev/null | tr -d '[:space:]' || true)"
    echo "ERROR: la base de datos destino ya tiene un esquema (${TABLAS_EXISTENTES} tablas, ${CONTEO_EXISTENTE:-?} factura(s)) — usa --forzar si de verdad querés reemplazarlo completo." >&2
    exit 1
  fi
  echo "--forzar: borrando el esquema public existente antes de restaurar ..."
  psql_destino -v ON_ERROR_STOP=1 -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
fi

# El dump referencia al rol de la app en sus GRANT; pg_dump no exporta roles.
psql_destino -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROL_APP}') THEN CREATE ROLE ${ROL_APP} NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END \$\$;"

# 1) Base de datos — todo o nada.
gunzip -c "$TMPDIR_RESTORE/db.sql.gz" | psql_destino -v ON_ERROR_STOP=1 --single-transaction -q

# 2) Imágenes — mismo volumen que monta el servicio `api` en docker-compose.yml,
# sin arrancar `api` de verdad (--entrypoint sh evita disparar
# `prisma migrate deploy`). Corre como `node`, el usuario de la imagen: un
# volumen nuevo ya nace con ese dueño (ver Dockerfile.api). Un volumen viejo
# creado cuando la API corría como root necesita una vez:
#   docker compose run --rm --no-deps --user root --cap-add CHOWN --entrypoint sh api -c 'chown -R node:node /data/invoices'
"${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh api \
  -c "tar xzf - -C '$RUTA_IMAGENES'" <"$TMPDIR_RESTORE/imagenes.tar.gz"

CONTEO_RESTAURADO="$(psql_destino -tAc 'SELECT COUNT(*) FROM facturas' | tr -d '[:space:]')"

echo "Restauración completa: $CONTEO_RESTAURADO factura(s) restauradas desde $ARCHIVO_CIFRADO."
echo "Ahora podés levantar el resto del sistema: ${COMPOSE[*]} up -d --build"
