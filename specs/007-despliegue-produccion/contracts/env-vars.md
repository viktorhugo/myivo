# Contrato: Variables de entorno

La superficie de configuración ES la interfaz principal de una feature de despliegue (FR-005: el sistema MUST negarse a arrancar si falta o es inválida alguna configuración obligatoria). Todo lo de abajo se valida al arranque — lo nuevo de esta feature se agrega a `apps/api/src/config/env.schema.ts` (Zod, ya falla rápido y con mensaje claro — patrón existente, no se cambia) salvo lo que corresponde al `.env` de la raíz (leído por `docker-compose.yml`/`scripts/backup-db.sh`, fuera del proceso Nest).

## `apps/api/.env` — nuevas, validadas por `env.schema.ts`

| Variable | Tipo | Default | Requisito que satisface |
|---|---|---|---|
| `UPLOAD_MAX_FILE_SIZE_MB` | entero positivo | `20` | FR-012 — límite de tamaño por archivo subido. |
| `UPLOAD_MAX_FILES_PER_BATCH` | entero positivo | `100` | FR-013 — límite de cantidad por lote (cómodo por encima del escenario de 80 de US3). |
| `EXTRACTION_MAX_CONCURRENCY` | entero positivo | `3` | FR-011 — extracciones simultáneas máximas (research.md § 4). |

Sigue el mismo estilo que las variables ya existentes (`extractionProviderSchema`, límites con `z.coerce.number().int().positive()`), configurable sin cambiar código (spec Assumptions).

## `apps/api/.env` — existentes, cuyo VALOR debe cambiar en producción (no son nuevas, pero esta feature depende de que dejen de ser el default de desarrollo)

| Variable | Valor en dev | Valor requerido en producción |
|---|---|---|
| `NODE_ENV` | `development` | `production` — activa el rate limiter de Better Auth (research.md § 3); sin esto, FR-008 no se cumple. |
| `BETTER_AUTH_URL` | `http://localhost:3000` | `https://<dominio-real>` — de esto depende que la cookie de sesión salga `Secure` (research.md § 2). |
| `WEB_ORIGIN` | `http://localhost:5173` | `https://<dominio-real>` — si no coincide con el origen real, Better Auth rechaza todo por CSRF. |

## `.env` (raíz del repo) — leído por `docker-compose.yml` y `scripts/backup-db.sh`

| Variable | Tipo | Default | Requisito que satisface |
|---|---|---|---|
| `APP_DOMAIN` | dominio | *(ya existe, hoy `localhost`)* | Caddy — dominio público real. |
| `CADDY_ACME_EMAIL` | email | *(ya existe)* | Caddy — contacto para el certificado TLS. |
| `CUFEO_BACKUP_RETENCION_DIAS` | entero | `14` | FR-019 — retención local. |
| `CUFEO_BACKUP_RETENCION_REMOTA_DIAS` | entero | igual a la local | FR-019 — retención en el remoto (`rclone delete --min-age`); `0` desactiva la poda. |
| `CUFEO_BACKUP_RECIPIENT` | string (llave **pública** `age`, `age1...`) | — (obligatoria) | FR-018/FR-018a. Solo cifra. La llave **privada** NO va en este archivo: se guarda en el gestor de contraseñas del usuario y se pasa a `restore.sh --identidad` solo al restaurar. |
| `CUFEO_BACKUP_REMOTE` | string (remoto `rclone`, p. ej. `b2:cufeo-backups/produccion`) | — (obligatoria) | FR-018 — destino externo del respaldo cifrado. |
| `CUFEO_COMPOSE` | string | `docker compose` | Comando de compose que usan los scripts (`podman compose` en una máquina con Podman). |

`CUFEO_BACKUP_RECIPIENT`/`CUFEO_BACKUP_REMOTE` sin valor: el script de respaldo MUST fallar de inmediato con un mensaje claro (mismo patrón que ya usa para un dump vacío), nunca completar "a medias" subiendo un archivo sin cifrar.

**Renombrado 2026-11-07** (`odd/tasks/mejoras-auditoria-integral.md` S8/S34): los nombres `MYIVO_BACKUP_RETENCION_DIAS`, `MYIVO_BACKUP_REMOTE` y `MYIVO_BACKUP_DIR` siguen funcionando como fallback. `MYIVO_BACKUP_ENCRYPTION_KEY` (la llave privada en el servidor) queda solo como transición: `backup-db.sh` deriva la pública de ella y avisa; hay que reemplazarla por `CUFEO_BACKUP_RECIPIENT` y sacar la privada del servidor.

## Reglas

- Ninguna variable de esta tabla se versiona (`.env` ya está en `.gitignore`; `.env.example` se actualiza con los nombres y un valor de ejemplo, nunca un secreto real — mismo patrón ya usado en todo el `.env.example` existente).
- `FR-005`: agregar estas variables a `baseEnvSchema`/`superRefine` en `env.schema.ts` para que falten con el mismo error claro que ya producen `BETTER_AUTH_SECRET`/`RESEND_API_KEY` hoy — no una ruta de validación aparte.
- `FR-028`: ningún log ni respuesta de error MUST incluir el valor de una llave privada de `age` ni de ninguna variable existente marcada como secreto (`*_SECRET`, `*_API_KEY`, `*_CLIENT_SECRET`, `DATABASE_URL`).
