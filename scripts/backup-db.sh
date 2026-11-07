#!/usr/bin/env bash
# Backup diario de PostgreSQL + imágenes de facturas — cifrado con `age` y
# subido fuera del servidor con `rclone` (specs/007-despliegue-produccion,
# US5, FR-017/FR-018/FR-018a/FR-019/FR-021). Pensado para correr vía cron en
# el VPS. No requiere pg_dump en el host: usa el propio contenedor de
# docker-compose.yml (misma versión de Postgres que la que corre en
# producción), igual que cualquier otra operación de ese compose.
#
# Cron sugerido (todos los días a las 3:00 a.m., hora del servidor):
#   0 3 * * * cd /ruta/al/proyecto && ./scripts/backup-db.sh >> /var/log/cufeo-backup.log 2>&1
#
# Requiere en el .env de la raíz:
#   CUFEO_BACKUP_RECIPIENT  llave PÚBLICA de `age` (empieza con "age1...").
#                           La llave privada NUNCA vive en el servidor: si
#                           alguien lo compromete, no puede descifrar los
#                           respaldos ya subidos. Solo se usa al restaurar.
#   CUFEO_BACKUP_REMOTE     remoto de `rclone` ya configurado.
# Opcionales:
#   CUFEO_BACKUP_DIR                    (default: ./backups)
#   CUFEO_BACKUP_RETENCION_DIAS         días a conservar en local (default 14)
#   CUFEO_BACKUP_RETENCION_REMOTA_DIAS  días a conservar en el remoto
#                                       (default: igual que local; 0 = no podar)
#   CUFEO_COMPOSE                       comando de compose (default
#                                       "docker compose"; con Podman:
#                                       "podman compose")
#
# Compatibilidad: los nombres viejos MYIVO_BACKUP_* siguen funcionando. Si
# solo existe MYIVO_BACKUP_ENCRYPTION_KEY (la llave PRIVADA, esquema
# anterior), se deriva la pública de ella y se avisa — conviene migrar a
# CUFEO_BACKUP_RECIPIENT y sacar la privada del servidor.
set -euo pipefail

DIR_PROYECTO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR_PROYECTO"

# Mismas variables que ya usa docker-compose.yml para el servicio postgres,
# más las de respaldo de abajo.
set -a
# shellcheck disable=SC1091
[ -f .env ] && source .env
set +a

# Devuelve el valor del nombre nuevo, o el del viejo si el nuevo no existe.
con_fallback() {
  local nuevo="$1" viejo="$2" defecto="${3:-}"
  if [ -n "${!nuevo:-}" ]; then
    printf '%s' "${!nuevo}"
  elif [ -n "${!viejo:-}" ]; then
    printf '%s' "${!viejo}"
  else
    printf '%s' "$defecto"
  fi
}

DIR_BACKUPS="$(con_fallback CUFEO_BACKUP_DIR MYIVO_BACKUP_DIR "$DIR_PROYECTO/backups")"
DIAS_RETENCION="$(con_fallback CUFEO_BACKUP_RETENCION_DIAS MYIVO_BACKUP_RETENCION_DIAS 14)"
DIAS_RETENCION_REMOTA="${CUFEO_BACKUP_RETENCION_REMOTA_DIAS:-$DIAS_RETENCION}"
REMOTO="$(con_fallback CUFEO_BACKUP_REMOTE MYIVO_BACKUP_REMOTE)"
RECEPTOR="${CUFEO_BACKUP_RECIPIENT:-}"
read -r -a COMPOSE <<<"${CUFEO_COMPOSE:-docker compose}"

FECHA="$(date +%Y%m%d-%H%M%S)"
ARCHIVO_ESTADO="$DIR_BACKUPS/ultimo-estado.json"
ARCHIVO_FINAL="$DIR_BACKUPS/cufeo-${FECHA}.tar.age"

mkdir -p "$DIR_BACKUPS"

MENSAJE_ERROR=""
TMPDIR_BACKUP=""

# FR-021: el resultado de cada corrida (éxito o fallo) queda en un archivo
# plano en disco, no en la base de datos que se está respaldando — preguntar
# "¿mi respaldo funcionó?" no debería depender de esa misma BD estando sana
# (research.md § 13). `GET /health` lo lee de acá.
escribir_estado() {
  local resultado="$1"
  local fecha_iso
  fecha_iso="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "$MENSAJE_ERROR" ]; then
    printf '{"fecha":"%s","resultado":"%s","mensaje":"%s"}\n' "$fecha_iso" "$resultado" "$MENSAJE_ERROR" >"$ARCHIVO_ESTADO"
  else
    printf '{"fecha":"%s","resultado":"%s"}\n' "$fecha_iso" "$resultado" >"$ARCHIVO_ESTADO"
  fi
}

al_salir() {
  local codigo=$?
  [ -n "$TMPDIR_BACKUP" ] && rm -rf "$TMPDIR_BACKUP"
  if [ "$codigo" -ne 0 ]; then
    escribir_estado "fallido"
  fi
}
trap al_salir EXIT

if [ -z "$RECEPTOR" ] && [ -n "${MYIVO_BACKUP_ENCRYPTION_KEY:-}" ]; then
  # Esquema anterior: solo está la llave privada. Se deriva la pública en
  # memoria para no romper instalaciones existentes, pero se avisa.
  RECEPTOR="$(printf '%s\n' "$MYIVO_BACKUP_ENCRYPTION_KEY" | age-keygen -y)"
  echo "AVISO: usando la llave privada MYIVO_BACKUP_ENCRYPTION_KEY del servidor. Configurá CUFEO_BACKUP_RECIPIENT=$RECEPTOR y sacá la privada del .env del servidor." >&2
fi

if [ -z "$RECEPTOR" ]; then
  MENSAJE_ERROR="falta CUFEO_BACKUP_RECIPIENT (llave pública de age) en el .env de la raíz"
  echo "ERROR: $MENSAJE_ERROR" >&2
  exit 1
fi
case "$RECEPTOR" in
  age1*) ;;
  *)
    MENSAJE_ERROR="CUFEO_BACKUP_RECIPIENT no parece una llave pública de age (debe empezar con age1)"
    echo "ERROR: $MENSAJE_ERROR" >&2
    exit 1
    ;;
esac
if [ -z "$REMOTO" ]; then
  MENSAJE_ERROR="falta CUFEO_BACKUP_REMOTE en el .env de la raíz"
  echo "ERROR: $MENSAJE_ERROR" >&2
  exit 1
fi

TMPDIR_BACKUP="$(mktemp -d)"

# 1) Dump de la base de datos. Va ANTES que las imágenes a propósito: una
# factura creada entre ambos pasos deja, como mucho, una imagen sin fila
# (huérfana inofensiva), nunca una fila apuntando a una imagen que no está
# en el respaldo.
"${COMPOSE[@]}" exec -T postgres pg_dump -U "${POSTGRES_USER:-cufeo}" "${POSTGRES_DB:-cufeo}" | gzip >"$TMPDIR_BACKUP/db.sql.gz"
if [ ! -s "$TMPDIR_BACKUP/db.sql.gz" ]; then
  MENSAJE_ERROR="el dump de la base de datos quedó vacío"
  echo "ERROR: $MENSAJE_ERROR — revisa que el contenedor postgres esté corriendo." >&2
  exit 1
fi

# 2) Imágenes originales — el mismo volumen que monta el contenedor `api` en
# IMAGE_STORAGE_PATH (docker-compose.yml).
"${COMPOSE[@]}" exec -T api tar -czf - -C "${IMAGE_STORAGE_PATH:-/data/invoices}" . >"$TMPDIR_BACKUP/imagenes.tar.gz"
if [ ! -s "$TMPDIR_BACKUP/imagenes.tar.gz" ]; then
  MENSAJE_ERROR="el empaquetado de imágenes quedó vacío"
  echo "ERROR: $MENSAJE_ERROR — revisa que el contenedor api esté corriendo." >&2
  exit 1
fi

# 3) Cifrado con la llave PÚBLICA (`age -r`): el servidor puede cifrar pero
# no descifrar.
tar -cf - -C "$TMPDIR_BACKUP" db.sql.gz imagenes.tar.gz |
  age -e -r "$RECEPTOR" -o "$ARCHIVO_FINAL"

if [ ! -s "$ARCHIVO_FINAL" ]; then
  MENSAJE_ERROR="el cifrado no produjo ningún archivo"
  echo "ERROR: $MENSAJE_ERROR" >&2
  exit 1
fi

# 4) Subida al destino externo — fuera del servidor, FR-018.
if ! rclone copy "$ARCHIVO_FINAL" "$REMOTO"; then
  MENSAJE_ERROR="la subida a $REMOTO falló"
  echo "ERROR: $MENSAJE_ERROR" >&2
  exit 1
fi

echo "Backup guardado y subido: $ARCHIVO_FINAL ($(du -h "$ARCHIVO_FINAL" | cut -f1)) -> $REMOTO"

# 5) Rotación local y remota. Solo toca archivos de respaldo de este script
# (cufeo-*.tar.age, y myivo-*.tar.age del nombre anterior).
find "$DIR_BACKUPS" \( -name 'cufeo-*.tar.age' -o -name 'myivo-*.tar.age' \) -mtime "+${DIAS_RETENCION}" -delete

if [ "$DIAS_RETENCION_REMOTA" != "0" ]; then
  if ! rclone delete "$REMOTO" --min-age "${DIAS_RETENCION_REMOTA}d" \
    --include 'cufeo-*.tar.age' --include 'myivo-*.tar.age'; then
    # El respaldo de hoy ya está subido: una poda fallida no lo invalida,
    # pero queda registrada para no crecer sin límite en silencio.
    echo "AVISO: no se pudieron podar los respaldos remotos con más de ${DIAS_RETENCION_REMOTA} días." >&2
  fi
fi

escribir_estado "ok"
