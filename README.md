# Cufeo

Sistema de captura y registro estructurado de facturas físicas y electrónicas (declaración de renta, Colombia), autoalojado y de registro abierto — cualquier persona crea su propia cuenta y sus datos quedan completamente aislados de los de cualquier otra. Fotografías o subes una factura (o el PDF de una factura electrónica), el sistema la guarda de inmediato, extrae los datos con un LLM de visión, la clasifica tributariamente y detecta duplicados. Ver `specs/001-captura-facturas/spec.md` para el detalle funcional completo, `specs/002-rediseno-visual-web/spec.md` para el rediseño visual y las capacidades que agrega (eliminar factura, detección de varias facturas en una foto, estado vacío), `specs/003-validacion-dian/spec.md` para la validación asistida de CUFEs contra la DIAN, `specs/004-reporte-anual-renta/spec.md` para el reporte anual de compras elegibles y su exportación, `specs/005-captura-pdf-facturas/spec.md` para la captura de facturas electrónicas en PDF, y `specs/006-multi-usuario/spec.md` para el registro abierto y el aislamiento entre cuentas.

## Stack

- **Backend**: NestJS + Prisma sobre PostgreSQL (`apps/api`) — `exceljs` para parsear el Excel de conciliación con la DIAN y para generar el `.xlsx` del reporte anual; `pdfmake` para generar el `.pdf` del reporte anual (fuente estándar `Helvetica`, sin embeber archivos `.ttf`); `pdf-to-png-converter` (con `@napi-rs/canvas`, binarios prebuilt) para renderizar la primera página de una factura electrónica en PDF antes de capturarla/extraerla
- **Frontend**: Vite + React (`apps/web`) — dos temas visuales conmutables (Industry/Nocturne, ver abajo), `lucide-react` + `@phosphor-icons/react` para iconografía, fuentes auto-hospedadas vía `@fontsource/barlow`, `@fontsource/barlow-condensed` y `@fontsource/inter` (nunca CDN externo — constitution Principio VII)
- **Dominio**: TypeScript puro sin dependencias de framework (`packages/domain`) — reglas tributarias, cuadre monetario, máquina de estados
- **Monorepo**: pnpm + Turborepo
- **Cuentas**: Better Auth (registro con correo/contraseña, verificación de correo vía Resend, sesión por cookie) + Row-Level Security de PostgreSQL como segunda capa de aislamiento entre cuentas, además del `usuarioId` explícito en cada consulta — ver abajo
- **Extracción**: dos implementaciones del puerto `InvoiceExtractor`, elegidas con `EXTRACTION_ENGINE` — ver § Extracción determinista abajo.
  - `llm` (default): Claude, OpenAI, Gemini, o cualquier proveedor compatible con la API de OpenAI (Z.ai, Qwen, Kimi, u OpenRouter — agregador con acceso a muchos modelos abiertos con visión, como Qwen3-VL o GLM, bajo una sola cuenta) — ver `specs/001-captura-facturas/research.md` § 10. DeepSeek está preparado en el código pero deshabilitado: su API pública todavía no acepta imágenes.
  - `deterministic`: `apps/extractor`, servicio Python sin modelo de lenguaje (QR DIAN, capa de texto del PDF, OCR local) — ver `odd/tasks/extractor-determinista.md`.
- **Despliegue**: Docker Compose + Caddy (TLS automático) — ver § Despliegue abajo. `scripts/backup-db.sh`/`scripts/restore.sh` corren en el VPS mismo (no dentro de un contenedor) y necesitan dos binarios instalados ahí: [`age`](https://age-encryption.org/) (cifrado con llave pública: el servidor cifra pero no puede descifrar) y [`rclone`](https://rclone.org/) (subida al proveedor de almacenamiento externo).

## Temas visuales

La app tiene dos temas — **Industry** (claro, estética "blueprint": esquinas cuadradas, tarjetas sin relleno, marcas de registro en las esquinas) y **Nocturne** (oscuro, tarjetas con relleno, radios de 8px). Implementados en CSS puro, sin librería de UI:

- `apps/web/src/theme/tokens.css` define ambos temas completos como variables CSS bajo `[data-theme="industry"]` / `[data-theme="nocturne"]`.
- La preferencia (`industry` / `nocturne` / `system`) vive en `localStorage` del navegador — sin dato ni endpoint de servidor asociado (`useTheme.ts`).
- Un script inline en `index.html` aplica el atributo `data-theme` en `<html>` antes del primer render, para evitar el flash de tema incorrecto.
- Ver `specs/002-rediseno-visual-web/research.md` § 1-2 para el detalle de las decisiones de diseño.

## Validación DIAN

El sistema nunca consulta el portal de la DIAN de forma automática (constitution Principio VI: prohibido evadir captcha o automatizar contra un portal de terceros). Dos formas de confirmar un CUFE contra la fuente oficial, ambas asistidas:

- **Individual**: desde el Detalle de una factura con CUFE, un enlace la lleva directo al catálogo de la DIAN (`https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey={CUFE}`) con el CUFE precargado; el resultado que el usuario reporta ahí se registra manualmente en la app.
- **En lote**: el usuario aporta el Excel de documentos recibidos que él mismo descargó del portal "Facturando Electrónicamente" de la DIAN, y el sistema marca como conciliadas las facturas ya capturadas cuyo CUFE aparezca ahí.

Ver `specs/003-validacion-dian/research.md` para el detalle de estas decisiones, incluyendo una limitación conocida: el esquema exacto de columnas del Excel de conciliación no se validó contra un archivo real de la DIAN.

## Reporte anual

Responde "¿cuánto llevo este año en compras elegibles para la deducción del 1%?" sin cálculo manual: total en COP, conteo, y desglose mes a mes (siempre los 12 meses, incluidos los de $0) del año elegido — año en curso por defecto, cualquier año anterior con datos disponible en el selector.

- El resumen (total/conteo/desglose) es siempre **COP-only** — una factura elegible en otra moneda queda fuera del total, igual que en el Listado (FR-027 de la feature 001), consistente con constitution Principio II.
- Desde el reporte se puede abrir el Listado ya filtrado a las mismas facturas que componen el total (mismo año, elegibles, COP), sin reconstruir el filtro a mano.
- El estado de validación DIAN de cada factura (feature 003) es visible como contexto — nunca decide si una factura entra o no al reporte.
- **Exportación** (Excel o PDF, el usuario elige el formato en cada descarga): incluye el resumen agregado más una fila por cada factura elegible del año — a diferencia del resumen, las filas exportadas incluyen **cualquier moneda** (con su columna de moneda visible), para que el archivo sirva como soporte completo ante un contador.
- Toda presentación del reporte (pantalla o exportado) incluye siempre la nota de constitution Principio IV: es información organizada por el sistema, no un concepto tributario.

Ver `specs/004-reporte-anual-renta/research.md` para el detalle de estas decisiones (elección de `pdfmake`, por qué el desglose mensual se agrupa en memoria en vez de en SQL, y por qué el reporte y la exportación difieren en su tratamiento de moneda).

## Captura de facturas electrónicas en PDF

El PDF de una factura electrónica recibida por correo se sube por el mismo flujo de captura ya existente para fotos (mismo botón "Subir de galería") — no hay una pantalla separada ni un pipeline de extracción distinto.

- La primera página del PDF se renderiza a imagen en memoria (`pdf-to-png-converter`) antes de entrar al mismo camino que ya existía para una foto: extracción por LLM de visión, decodificación de CUFE por QR (siempre preferida sobre cualquier respaldo, constitution Principio III), clasificación tributaria y elegibilidad — ninguno de los cuatro adaptadores de `InvoiceExtractor` ni el decodificador de CUFE cambian.
- El PDF original se guarda tal cual, sin modificar (constitution Principio I) — el renderizado es un archivo derivado nuevo, vinculado al original, nunca lo reemplaza.
- Una factura ya extraída (`extraída` o `necesita_revisión`, no solo `fallida`) se puede **reprocesar** desde su Detalle sin borrarla ni resubir el archivo — útil, por ejemplo, después de corregir tu identificación tributaria propia desde "Mi cuenta": la elegibilidad se calcula una sola vez durante la extracción y no se recalcula sola porque cambie la configuración de la cuenta.

Ver `specs/005-captura-pdf-facturas/research.md` para el detalle de estas decisiones (por qué `pdf-to-png-converter` sobre otras librerías, y por qué se prefirió no renombrar `Factura.rutaImagenOriginal`).

## Extracción determinista (sin modelo de lenguaje)

Segunda implementación del puerto `InvoiceExtractor`, pensada para resolver sin costo de LLM lo que ya trae el dato exacto: el QR de una factura electrónica (Anexo Técnico de la DIAN) y la capa de texto de un PDF generado digitalmente. Cuando ninguna de las dos alcanza, cae a OCR local (`rapidocr` sobre `onnxruntime`, no PaddlePaddle — medido: este último crece de memoria entre inferencias hasta hacer OOM en un VPS chico).

- **Se elige con `EXTRACTION_ENGINE`** (`llm` por defecto, `deterministic` para activarlo) — nunca con `EXTRACTION_PROVIDER`, que sigue siendo solo del motor `llm`. Agregar un tercer motor en el futuro son tres cambios, cada uno obligado por el compilador: su id en `apps/api/src/config/extraction-engines.ts`, su fábrica en `registro-motores.ts`, y sus requisitos de entorno en `env.schema.ts`.
- El servicio (`apps/extractor`) es una función pura sin base de datos ni estado propio: recibe el documento y el payload del QR ya decodificado por Node (una sola implementación de lectura de QR en todo el proyecto), y devuelve exactamente un documento del contrato publicado en `contracts/extraccion-factura.schema.json` — generado del zod de `packages/domain` (`pnpm --filter @cufeo/domain contrato:generar`), nunca escrito a mano del lado de Python.
- **Opcional en el despliegue**, detrás de un perfil de Docker Compose, porque el motor `llm` (el default) nunca le manda una petición: `docker compose up -d` lo deja apagado; `docker compose --profile deterministic up -d` lo levanta. Variables nuevas, todas solo para este motor: `EXTRACTOR_URL` (dónde vive el servicio — en compose, `http://extractor:8000` por la red interna), `EXTRACTION_WORKER_ENABLED` y `EXTRACTION_QUEUE_NAME` (compartidas con el motor `llm`, permiten que un proceso solo encole y otro procese, útil para separar API y extracción en máquinas distintas).
- **Costo adicional si se activa**: ~1.5 GB de RAM (medido: pico de 1085 MB en el peor caso probado, con 40% de margen — constitution Principio VII v2.4.0, que exige que todo componente que suba el piso de infraestructura sea opcional y declare su propio costo). El motor `llm` no cambia de costo.
- **Sin medición de precisión propia todavía**: el corpus real de este usuario (`apps/api/scripts/arnes-extraccion.ts`, `pnpm --filter @cufeo/api arnes:qr`) tiene apenas 15 documentos distintos, insuficiente para decidir qué tan bien funciona en producción o para ampliar el contrato con campos que hoy se descartan (número de factura, retenciones, régimen tributario). El arnés mide gratis y en local, sin mandar ninguna factura a un tercero.

Historial completo de decisiones, mediciones y los 16 defectos encontrados y corregidos en tres rondas de revisión: `odd/tasks/extractor-determinista.md`.

## Registro y cuentas

Registro abierto — cualquier persona crea su propia cuenta (correo + contraseña) y verifica su correo antes de poder usar la app. Cada cuenta ve exclusivamente sus propias facturas, duplicados, validaciones DIAN y reporte anual — acceder al identificador de un registro ajeno (aunque sea por URL directa) responde exactamente igual que uno inexistente.

- **Autenticación**: [Better Auth](https://better-auth.com) — registro, verificación de correo (envía el enlace vía Resend), inicio/cierre de sesión, y cambio de contraseña propia. Reemplaza por completo el usuario único con contraseña fija de las features 001-005.
- **Passkeys y verificación en dos pasos (TOTP)**, opcionales, gestionados desde "Mi cuenta": un passkey (huella, rostro o PIN del dispositivo) reemplaza la contraseña al iniciar sesión; el segundo factor pide además un código de una app autenticadora (Google Authenticator, Authy, etc.) tras activarlo con un código de verificación y guardar los códigos de respaldo generados una sola vez.
  **Pendiente de probar de punta a punta** (implementado y con `tsc`/`eslint` limpios, pero aún sin verificar contra la app corriendo): registrar un passkey y usarlo para entrar (`Login.tsx` → "Ingresar con passkey"), activar 2FA (QR + confirmación con la app autenticadora), entrar con una cuenta que tiene 2FA activo (paso de código en `Login.tsx`), y usar un código de respaldo cuando se pierde el acceso a la app autenticadora.
- **Aislamiento a dos capas** (`specs/006-multi-usuario/data-model.md`): cada consulta de `Factura` y sus tablas dependientes lleva `usuarioId` explícito en el `where` de Prisma (defensa en profundidad) **y** Row-Level Security de PostgreSQL (`apps/api/prisma/rls-policies.sql`, con `FORCE ROW LEVEL SECURITY`) filtra a nivel de base de datos según la variable de sesión `app.usuario_id`, fijada en una transacción por request (`rls-transaction.interceptor.ts`). Ninguna de las dos capas sustituye a la otra.
- **Identificación tributaria propia**: cada cuenta configura la suya desde "Mi cuenta" (`PUT /cuenta/identificaciones`) — reemplaza la variable de entorno `MIS_IDENTIFICACIONES` de las features 001-005, con efecto inmediato en la siguiente factura capturada, sin reiniciar nada.
- Los datos que ya existían antes de esta feature no se pierden: un script de migración de datos (`apps/api/scripts/migrar-datos-existentes.ts`, ejecución única) crea la cuenta ya verificada del usuario original y le asigna todas las facturas ya capturadas.

Ver `specs/006-multi-usuario/research.md` para el detalle de estas decisiones (por qué Better Auth sobre otras librerías de auth para self-hosted, por qué Row-Level Security como segunda capa en vez de confiar solo en el filtro de aplicación, y la migración de datos existentes).

## Requisitos

- Node.js 22 LTS
- pnpm 10.x (`packageManager` en `package.json`)
- Docker (para PostgreSQL en desarrollo)
- Cuenta gratuita en [Resend](https://resend.com) (correo de verificación de cuenta nueva)
- Python 3.13 + [`uv`](https://docs.astral.sh/uv/) — solo si se va a correr o modificar `apps/extractor` (motor `deterministic`) fuera de Docker

## Desarrollo local

```bash
pnpm install

# Variables de entorno
cp .env.example .env                       # credenciales de postgres/caddy
cp apps/api/.env.example apps/api/.env     # ver comentarios de cada variable en el archivo

# Base de datos — una sola migración aplica todo (facturas, cuentas, y las
# políticas de Row-Level Security, ya versionadas como migraciones normales).
# Con Podman en vez de Docker Desktop: `podman compose up -d postgres` (o
# exportá DOCKER_HOST al socket de Podman para que `docker compose` le hable).
# Los scripts de scripts/ aceptan CUFEO_COMPOSE="podman compose".
docker compose up -d postgres
pnpm --filter @cufeo/api prisma:migrate

pnpm build
pnpm --filter @cufeo/api dev    # API en :3000
pnpm --filter @cufeo/web dev    # SPA en :5173
```

Regístrate desde la propia app (pantalla de login → "¿No tienes cuenta? Crear una") — no hay usuario ni contraseña preconfigurados.

Variables imprescindibles antes del primer uso real (`apps/api/.env`):

- `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` / `WEB_ORIGIN` — ver comentarios en `.env.example`
- `RESEND_API_KEY` / `EMAIL_FROM` — sin esto, nadie recibe el correo de verificación y no puede usar la app
- `EXTRACTION_PROVIDER` + la API key del proveedor elegido (motor `llm`, el default — ver § Extracción determinista para usar el otro motor en vez de este)

## Tests

```bash
pnpm test        # Jest — reglas de dominio (obligatorio por constitution Principio VIII)
                  # + apps/api/test/aislamiento-cuentas.e2e-spec.ts (única excepción
                  # deliberada a "sin tests en apps/api" — plan.md § Testing de
                  # specs/006-multi-usuario — requiere una base de datos real ya migrada)
pnpm typecheck
pnpm lint
```

**CI** (`.github/workflows/ci.yml`), en cada push a `main` y en cada PR:

- typecheck + lint de todo el monorepo, tests de `packages/domain` y build de `apps/web`;
- tests de `apps/api` (unitarios + e2e) contra un Postgres efímero del propio workflow: `test/global-setup.ts` crea y migra una base `<db>_test` (RLS incluido), y el correo usa el transporte en memoria — ningún test llama a Resend.

**Probar la app en un iPhone contra la API local**: `scripts/dev-dispositivo.sh <url-del-túnel>` con un túnel de `cloudflared` (no tunnelmole, que rompe el login) — pasos completos en [specs/009-publicacion-app-store/quickstart.md](specs/009-publicacion-app-store/quickstart.md) § 1b.

## Despliegue

`docker compose up -d --build` levanta el sistema completo en un VPS: Postgres (solo accesible desde el propio servidor), la API (`Dockerfile.api`), y Caddy (`Dockerfile.web`) sirviendo la SPA compilada y haciendo proxy de `/api/*` hacia la API con HTTPS automático (Let's Encrypt) y headers de seguridad (HSTS, CSP, nosniff — ver comentarios del `Caddyfile`; si cambia el script inline de `apps/web/index.html`, recalcular su hash con `scripts/csp-hash-script-inline.sh`). La API y Caddy corren como usuarios sin privilegios; el servicio de un solo paso `permisos-volumenes` les entrega los volúmenes antes de arrancar, así que un despliegue existente (volúmenes creados cuando todo corría como root) se actualiza con el mismo `docker compose up -d --build`, sin `chown` manual. Caddy espera a que la API pase su healthcheck (`GET /health` con la base de datos `ok`) antes de arrancar. Las imágenes originales viven en el volumen Docker `invoice_images`, nunca sobrescritas (constitution Principio I). Las migraciones de Prisma se aplican solas al arrancar el contenedor `api` — no hay ningún paso manual de base de datos.

Con `EXTRACTION_ENGINE=deterministic` hace falta el perfil adicional, que agrega un quinto contenedor (§ Extracción determinista arriba): `docker compose --profile deterministic up -d --build`. Con el default `llm`, el comando de siempre (`docker compose up -d --build`) no cambia.

Procedimiento completo, variable por variable, y qué validar en cada paso: [specs/007-despliegue-produccion/quickstart.md](specs/007-despliegue-produccion/quickstart.md).

**Estado actual**: las 8 historias de `specs/007-despliegue-produccion/` implementadas y probadas con Docker real — sistema completo con un comando, sesión detrás de Caddy, backlog sin tumbar el sistema, recuperación de facturas atascadas al arranque, respaldo cifrado externo + restauración, montos sin tope artificial, índices para miles de facturas, y `GET /health` reportando el estado real de la base de datos y del último respaldo. Pendiente de un VPS real para confirmar SC-001 (HTTPS accesible en <15 min) de punta a punta y de conectar credenciales reales de respaldo — ver `specs/007-despliegue-produccion/PENDIENTES.md`.

**Costo operativo estimado** (constitution Principio VII, objetivo <25 USD/mes):

- VPS pequeño (1 vCPU / 1-2 GB RAM, tipo Hetzner CX22 o DigitalOcean droplet básico): ~4-6 USD/mes
- Extracción con Claude Sonnet 5 a este volumen (backlog inicial + goteo semanal de facturas): <2 USD/mes (`research.md` § 3)
- Apple Developer Program (requerido para publicar en App Store), amortizado: ~8.25 USD/mes (99 USD/año)
- Sin telemetría de terceros ni servicios adicionales de pago

Total esperado muy por debajo del límite constitucional.

**Si se activa el motor `deterministic`** (§ Extracción determinista): +~1.5 GB de RAM en el VPS, declarado aparte porque sube el piso de infraestructura por encima de lo que cubre un droplet básico de 1-2 GB — constitution Principio VII v2.4.0 exige que ese costo sea opcional y explícito, nunca un efecto colateral de activar el motor. Sin costo de LLM adicional para lo que este motor resuelve solo.

## App iOS (App Store)

`apps/web` se empaqueta con Capacitor (`apps/web/capacitor.config.ts` + `apps/web/ios/`) para publicarse como app nativa en el Apple App Store, sin reescribir la interfaz. La captura de facturas usa la cámara nativa del dispositivo (no notificaciones push) como la capacidad real que exige la Guideline 4.2 de Apple — decisión y alternativas descartadas en `specs/009-publicacion-app-store/research.md`.

Procedimiento completo de empaquetado, verificación y TestFlight: [specs/009-publicacion-app-store/quickstart.md](specs/009-publicacion-app-store/quickstart.md).

**Estado actual**: Historias 1-2 (US1, US2) confirmadas en un iPhone real — la app abre con ícono/splash propios, sin barra de navegador, sin el crash de `capacitor://localhost` que tiraba Better Auth al no tener un `baseURL` http(s) explícito (3 fixes necesarios: `baseURL` condicional en `auth-client.ts`, CORS y `trustedOrigins` nuevos en `apps/api` — nunca hicieron falta antes porque la web siempre fue same-origin). El flujo web se reverificó con Playwright real tras esos cambios, sin regresiones. Pendiente de HTTPS real (`specs/007-despliegue-produccion`, VPS todavía sin desplegar) para que la sesión persista probando por LAN — las cookies cross-origin exigen `SameSite=None; Secure`, y `Secure` exige HTTPS.

**Notificaciones de seguridad** (constitution Principio VII v2.2.0): activar/desactivar 2FA, agregar/eliminar un passkey, cambiar la contraseña, y todo el ciclo de borrado de cuenta (programar, cancelar, purgar) envían un correo de aviso al titular — vía Resend, mismo proveedor que la verificación de correo. Es la única señal que el titular tiene si alguien distinto a él hizo el cambio.

**Backups**: `scripts/backup-db.sh` — `pg_dump` de la base de datos + las imágenes originales de facturas, empaquetados juntos, cifrados con `age` y subidos con `rclone` a un proveedor de almacenamiento de objetos externo (p. ej. Backblaze B2) en cada corrida; rotación local de 14 días por defecto, pensado para un cron diario en el VPS (ver comentario del script para el crontab exacto). El servidor solo tiene la llave **pública** (`CUFEO_BACKUP_RECIPIENT`); la privada vive fuera del servidor (gestor de contraseñas) y solo se usa al restaurar (`restore.sh --identidad`), así que comprometer el VPS no expone los respaldos ya subidos. El remoto se poda con la misma retención que el local. `scripts/restore.sh` es el procedimiento inverso — corre la restauración en una sola transacción que se detiene en el primer error, documentado y probado de punta a punta contra un entorno limpio (ver [quickstart.md](specs/007-despliegue-produccion/quickstart.md) § 6). El resultado de cada corrida (éxito o fallo) se puede consultar sin leer logs en `GET /health` (`ultimoRespaldo`).

**Purga de cuentas eliminadas** (specs/008-borrado-cuenta, constitution Principio I v2.1.0): `scripts/purgar-cuentas-eliminadas.sh` — mismo patrón que el backup (cron del VPS, no un scheduler dentro de la API). Pensado para correr después del backup diario (sugerido 4:00 a.m., una hora después de los 3:00 a.m. del backup), así cualquier cuenta purgada ese día ya quedó respaldada antes de destruirse. Destruye de forma irreversible los archivos originales y derivados, las facturas y el registro de cualquier cuenta cuya ventana de reversión de 30 días ya venció sin que su titular la cancelara — ver comentario del script para el crontab exacto.
