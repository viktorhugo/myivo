# Contrato: Respaldo y restauración (`scripts/backup-db.sh`, `scripts/restore.sh`)

US5 se prueba end-to-end a través de estos dos scripts — este es su contrato de entrada/salida/código de retorno, no solo su descripción narrativa.

> **Actualizado 2026-11-07** (auditoría integral, `odd/tasks/mejoras-auditoria-integral.md` S8/S34): el respaldo se cifra solo con la llave **pública** de `age` (la privada ya no vive en el servidor), la restauración corre en una sola transacción que se detiene en el primer error, el remoto se poda con la misma retención, y las variables pasan de `MYIVO_BACKUP_*` a `CUFEO_BACKUP_*` (los nombres viejos siguen funcionando como fallback).

## Variables

| Variable | Dónde vive | Uso |
|---|---|---|
| `CUFEO_BACKUP_RECIPIENT` | `.env` de la raíz (servidor) | Llave **pública** de `age` (`age1...`). Solo puede cifrar. |
| Llave privada de `age` | **Fuera del servidor** (gestor de contraseñas / offline) | Solo se trae al restaurar, con `--identidad <archivo>`. |
| `CUFEO_BACKUP_REMOTE` | `.env` de la raíz | Remoto de `rclone`. |
| `CUFEO_BACKUP_DIR` | opcional | Default `./backups`. |
| `CUFEO_BACKUP_RETENCION_DIAS` | opcional | Retención local, default 14. |
| `CUFEO_BACKUP_RETENCION_REMOTA_DIAS` | opcional | Retención remota, default igual a la local; `0` desactiva la poda remota. |
| `CUFEO_COMPOSE` | opcional | Comando de compose, default `docker compose` (con Podman: `podman compose`). |

Compatibilidad: si solo existe `MYIVO_BACKUP_ENCRYPTION_KEY` (la llave privada del esquema anterior), `backup-db.sh` deriva la pública de ella con `age-keygen -y` y avisa por stderr; `restore.sh` la usa si no se pasa `--identidad`. Es solo transitorio: la privada debe salir del servidor.

## `scripts/backup-db.sh`

**Pasos, en orden**:

1. `pg_dump` vía `${CUFEO_COMPOSE} exec -T postgres`, gzip. Va antes que las imágenes: una factura creada entre ambos pasos deja como mucho una imagen huérfana, nunca una fila sin su imagen.
2. Imágenes: `${CUFEO_COMPOSE} exec -T api tar -czf - -C "$IMAGE_STORAGE_PATH" .`.
3. Empaquetar ambos y cifrar con `age -e -r "$CUFEO_BACKUP_RECIPIENT"` → `backups/cufeo-<timestamp>.tar.age`. Los intermedios sin cifrar viven solo en un directorio temporal que se borra siempre (éxito o fallo).
4. Subir con `rclone copy` a `CUFEO_BACKUP_REMOTE`.
5. Rotación: borra `cufeo-*.tar.age` (y `myivo-*.tar.age` del nombre anterior) con más de `CUFEO_BACKUP_RETENCION_DIAS` días en local, y con más de `CUFEO_BACKUP_RETENCION_REMOTA_DIAS` días en el remoto (`rclone delete --min-age`). Una poda remota fallida avisa por stderr pero no invalida el respaldo ya subido.
6. Escribir `backups/ultimo-estado.json`.

**Exit codes**:

| Código | Significado | Efecto en `ultimo-estado.json` |
|---|---|---|
| `0` | Dump + imágenes + cifrado + subida completos. | `{"resultado": "ok", "fecha": "<ahora>"}` |
| `≠0` | Cualquier paso falló (dump vacío, `age`/`rclone` no instalado, recipient inválido, subida interrumpida). | `{"resultado": "fallido", "fecha": "<ahora>", "mensaje": "<motivo, sin secretos>"}` |

**No side effects si falla temprano**: sin `CUFEO_BACKUP_RECIPIENT` (o con un valor que no empieza con `age1`) o sin `CUFEO_BACKUP_REMOTE`, el script sale antes de generar cualquier archivo.

## `scripts/restore.sh`

**Invocación**: `./scripts/restore.sh <archivo-o-nombre> --identidad <archivo-llave-privada> [--forzar]` — acepta un archivo local, uno dentro de `backups/`, o un nombre que descarga desde `CUFEO_BACKUP_REMOTE`. La identidad también puede venir de `CUFEO_BACKUP_IDENTITY_FILE`.

**Orden**: descifra y valida el contenido **antes** de tocar la base — una llave equivocada o un archivo corrupto se detecta sin haber borrado nada.

**Precondición de seguridad**: si la base destino ya tiene cualquier tabla en el esquema `public`, el script se detiene y exige `--forzar`. Con `--forzar`, borra el esquema `public` completo (`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`) y restaura encima — nunca mezcla un dump con un esquema existente.

**Rol de la app**: `pg_dump` no exporta roles, y el dump trae `GRANT` al rol no superusuario con el que la API consulta (`cufeo_app`, o `CUFEO_APP_ROLE`). El script lo crea si no existe antes de restaurar.

**Base de datos**: `psql -v ON_ERROR_STOP=1 --single-transaction` — o entra el dump completo o no entra nada.

**Imágenes**: se extraen al volumen `invoice_images` con `${CUFEO_COMPOSE} run --rm --no-deps --entrypoint sh api`, como el usuario `node` de la imagen. Un volumen creado cuando la API corría como root necesita una vez: `docker compose run --rm --no-deps --user root --cap-add CHOWN --entrypoint sh api -c 'chown -R node:node /data/invoices'`.

**Exit codes**:

| Código | Significado |
|---|---|
| `0` | Restauración completa — BD e imágenes coinciden con el respaldo elegido. |
| `1` | Precondición de seguridad falló (destino con esquema, sin `--forzar`). |
| `2` | Uso incorrecto (falta el archivo o la identidad). |
| `3` | Fallo técnico (descifrado con llave incorrecta, respaldo corrupto, `psql` con error). |

**Salida esperada en éxito**: un mensaje final con el conteo de facturas restauradas (SC-005).

**FR-020** exige que este procedimiento se haya ejecutado al menos una vez de principio a fin antes de darse por completo — ver quickstart.md, sección de restauración.
