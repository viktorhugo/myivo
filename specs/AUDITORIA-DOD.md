---
description: "Auditoría de evidencia real contra las tareas marcadas [X] en specs/*/tasks.md"
---

# Auditoría DoD — evidencia real por tarea

**Objetivo**: no confiar en los checkboxes de `tasks.md` a ciegas. Para cada tarea marcada `[X]`, confirmar que el archivo/código que dice existir, existe y hace lo que la tarea describe (y si la tarea nombra un test, que ese test exista y cubra lo descrito).

**Criterio de "confirmada"**: evidencia real (ruta:línea) de que el código existe y coincide con la descripción de la tarea. No cuenta "el checkbox dice [X]" como evidencia.

**Alcance**: barrido completo, en orden, de las 9 features existentes.

**Leyenda**: ✅ confirmada con evidencia · ⚠️ discrepancia (código no coincide, falta, o movido) · ❓ no verificable sin correr algo (ej. deploy real, hardware) · ⬜ no auditada aún (pendiente por diseño, ya sabíamos que faltaba).

## Resumen

| Feature | Marcadas [X] en tasks.md | Auditadas | Confirmadas | Discrepancias |
|---|---|---|---|---|
| 001-captura-facturas | 59/60 | ✅ completa | 55/59 | **3** (1 ❓) |
| 002-rediseno-visual-web | 29/29 | ✅ completa | 23/29 | **5** ⚠️🔴 |
| 003-validacion-dian | 20/20 | ✅ completa | 19/20 | 0 (1 ❓) |
| 004-reporte-anual-renta | 19/19 | ✅ completa | 17/19 | **2** ⚠️🔴 |
| 005-captura-pdf-facturas | 7/7 | ✅ completa | 7/7 | 0 |
| 006-multi-usuario | 21/21 | ✅ completa | 19/21 | **1** (1 ❓) |
| 007-despliegue-produccion | 44/46 | ✅ completa | 36/44 | 1 (7 ❓) |
| 008-borrado-cuenta | 20/20 | ✅ completa | 14/20 | **2** (4 ❓) |
| 009-publicacion-app-store | 15/22 | ✅ completa | 12/15 | 0 (3 ❓) |

## Log

- L1: Usuario pidió activar seguimiento de "DoD completo" y validar cada tarea ya implementada contra evidencia real, en vez de confiar en los checkboxes. Se descartó montar un sistema `odd/` paralelo porque `specs/*/tasks.md` ya cumple ese rol — esto es la auditoría, no un tracker nuevo. Alcance elegido: barrido completo 001→009.

---

## 001-captura-facturas

**Resumen**: 55 confirmadas / 3 discrepancias / 1 no verificable / 1 pendiente-sin-marcar (T050, `[ ]`, no auditada) — de 60 tareas marcadas `[X]`... bueno, 59 marcadas de 60 totales.

### ✅ Confirmadas (resumen por bloques)

Setup del monorepo, dominio puro (entidad `Factura`, máquina de estados, cuadre monetario, clasificación, elegibilidad, duplicado exacto — las 5 con test unitario propio), repositorio/Prisma, almacenamiento de archivos sin sobrescritura, decodificador CUFE determinístico (jsQR, nunca vía LLM), los 4 adaptadores `InvoiceExtractor` (Claude/OpenAI/Gemini/OpenAI-compatible) con prompt compartido y `env.schema.ts` validando la API key correcta según proveedor, pantallas web (Captura/Detalle/Listado con filtros y total), coincidencia difusa de duplicados con `pg_trgm`, y el aviso legal "el sistema organiza, no emite concepto tributario" en `Detalle.tsx`. Todo con evidencia ruta:línea real, no asumida.

### ⚠️ Discrepancias

- **T011** — Pide auth de un solo usuario con Argon2 + cookie firmada a mano en `apps/api/src/modules/auth/`. Ese código **ya no existe**: `auth.ts` de hoy es Better Auth multi-usuario (specs/006), sin Argon2 (`grep -rl "argon2" apps/api/src` → nada). El primer commit de ese archivo ya es la versión multi-usuario — specs/006 reemplazó por completo la implementación de T011 sin que el tasks.md de 001 se actualizara. Evolución legítima del producto, pero el checkbox ya no corresponde a ningún código real.
- **T046** — Pide la regla de coincidencia difusa **con test de integración** en `duplicate-matching.service.ts`. Ese test de integración **no existe** (`find apps/api -iname "*duplicad*"` solo devuelve el servicio, el DTO y la migración). El único test que toca ese archivo hoy (`aislamiento-cuentas.e2e-spec.ts:180`) verifica aislamiento multi-cuenta (de specs/006), no la lógica central de la regla difusa (umbral de similitud, normalización) que T046 pide probar.
- **T027 (menor)** — El adaptador Claude existe y funciona, pero deliberadamente NO usa `output_config.format` como dice la tarea: un comentario en el propio código (líneas 16-25) documenta que con salida estructurada estricta se cortaba el JSON a mitad de un arreglo de 21 ítems en una prueba real, así que el schema se embebe como texto en el prompt en su lugar. Desviación justificada y documentada, no una falla — el comportamiento de alto nivel sí funciona.

### ❓ No verificable

- **T053** — Validación manual de punta a punta de `quickstart.md` (H1→H5) contra una app corriendo con fotos reales — no auditable leyendo código. El historial de commits sugiere que se hizo, pero no hay evidencia automatizada.

## 002-rediseno-visual-web

**Resumen**: 23 confirmadas / 5 discrepancias / 1 no verificable / 0 pendientes-sin-marcar (29/29 marcadas).

### ✅ Confirmadas (resumen agrupado)

Iconografía dual (Lucide/Phosphor), ambos temas completos con persistencia y script anti-flash, Detalle (foto colapsable, punto de confianza, badge "Corregido"), Listado (chips de filtro, total agregado, agrupación por mes), proxy de Vite, endpoint de imagen web; US2 completa (soft-delete `eliminadaEn`, idempotente, fusión real de duplicados por campos poblados); US3 completa (estado `varias_facturas`, máquina de estados, `múltiplesDocumentos` en el schema de extracción, prompt v2); US4 (estado vacío real vs. "sin resultados de filtro"); US5 (BottomSheetDuplicado sin colores inline); README actualizado.

### ⚠️ Discrepancias

- **T002** — Pide archivos `.woff2` manuales en `apps/web/src/theme/fonts/` + `@font-face` propio. Ese directorio no existe; lo real son los paquetes npm `@fontsource/barlow|barlow-condensed|inter` importados vía `@import` en `tokens.css`. Funcionalmente equivalente (self-hosted, sin CDN, licencia OFL), pero el mecanismo concreto que describe el checkbox no es el que hay.
- **T006** — Atribuye un "FAB de cámara" a `Captura.tsx`. El propio `design-system.md` y el código confirman que esa pantalla tiene dos botones grandes lado a lado, sin FAB. El único FAB circular fijo vive en `Listado.tsx` (para abrir Captura, no dentro de ella).
- **T009b** — Referencia `apps/web/src/services/auth.ts`, que no existe — el archivo real es `auth-client.ts`. La funcionalidad sí está completa; solo el nombre en el checkbox quedó desactualizado.
- **T025** — Afirma "`apps/api` no tiene ningún test unitario, ni para reglas centrales". Ya no es cierto: existe `apps/api/src/modules/auth/auth.spec.ts` (10 casos vía `it.each`), agregado en un commit posterior fuera de esta feature. El resto de T025 (casos de `varias_facturas`/`múltiplesDocumentos`) sí se verificó correcto.
- **T026** — Repite la misma premisa falsa de T025. Además "todo en verde" (tsc/eslint/jest en los 3 paquetes) no se pudo confirmar sin correr los comandos, fuera del alcance de esta pasada.

**🔴 Hallazgo adicional (bug real, no atado a ningún T0xx)**: `apps/api/.../dto/filtrar-facturas.dto.ts` define `facturaEstadoSchema` como enum **sin** `varias_facturas`, pero `apps/web/src/etiquetas.ts` sí lo expone como opción del filtro "Estado" en Listado. **Si un usuario filtra por "Varias" en la UI, el backend lo rechaza** (el valor no pasa la validación zod). Nadie actualizó ese DTO al agregar el estado nuevo en T016/T019. Esto es un bug activo, no una discrepancia de documentación.

### ❓ No verificable

- **T009** — Validación manual contra `specs/001/quickstart.md` (H2-H5) de que nada existente cambió de comportamiento — paso manual, no auditable leyendo código.

## 003-validacion-dian

**Resumen**: 19 confirmadas / 0 discrepancias / 1 no verificable / 0 pendientes-sin-marcar.

### ✅ Confirmadas (T001-T019)

Todas leídas y verificadas contra el código real: modelo Prisma `ValidacionDian` + migración real aplicada al repo (`schema.prisma:322-361`), entidad de dominio sin dependencias de framework, módulo/repository/controller/DTO con validación zod, `factura.repository.ts:387-407` trae la última validación en la misma consulta agregada (sin N+1), pantallas web (`Detalle.tsx`, `Listado.tsx`, `ConciliacionDian.tsx` + ruteo en `App.tsx`), regla de dominio `conciliarCufes` con 7 casos de test reales (`conciliacion-dian.spec.ts`), parseo de Excel con `exceljs` tolerante por nombre de columna, y documentación en `README.md:24-31`.

### ❓ No verificable

- **T020** — "Verificación estática completa: build + 65/65 tests + tsc + eslint en los 3 paquetes, todo en verde". No se puede confirmar leyendo código que corrió en verde en su momento (y `pnpm build` crearía archivos nuevos en `dist/`, fuera del alcance de solo-lectura). Dato de contexto, no discrepancia: el conteo estático actual de `packages/domain/test/` da 70 casos (49 `it()` + 2 `it.each` de 9 y 12), no 65 — pero el repo ya tiene 6 features posteriores mergeadas, así que el conteo creció desde que se cerró esta fase; no alcanza para afirmar que el "65/65" original fuera falso.

## 004-reporte-anual-renta

**Resumen**: 17 confirmadas / 2 discrepancias / 0 no verificables / 0 pendientes-sin-marcar (19/19 marcadas).

### ✅ Confirmadas (T001-T013, T015-T018)

`pdfmake` instalado, regla de dominio `calcularReporteAnual` (siempre 12 meses, filtra a COP, 5/5 tests corridos en vivo), filtro de moneda en el listado, servicio/controlador sin paginación que trunque el año, exportación a Excel con columna "Moneda" explícita, selector de año + "Ver en Listado" con filtros iniciales, botones de descarga Excel/PDF, documentación en README. `tsc`/`eslint` limpios en los 3 paquetes (re-corridos en vivo).

### ⚠️ Discrepancias

- **T014** — El Excel (T013) tiene columna "Moneda" independiente; el PDF (T014) afirma "mismo contenido que T013, con columna de moneda" pero **no la tiene**: el encabezado de `reporte-pdf.service.ts:60-66` es `['Comercio', 'Fecha', 'Monto', 'Tipo de documento', 'Validado DIAN']`, sin columna "Moneda". La moneda queda embebida como sufijo de texto dentro de "Monto" (ej. "100.00 USD"), mitigando el riesgo real pero sin cumplir literalmente lo que la tarea y el README prometen.

- **T019** 🔴 — "todo en verde" (build + tests + tsc + eslint en los 3 paquetes). Domain (5/5) y tsc/eslint sí están en verde, re-corridos ahora. Pero **`jest` en `apps/api` tiene 14/28 tests fallando**, los 14 concentrados en `apps/api/test/eliminacion-cuenta.e2e-spec.ts` (feature 008, no 004) — esperaban `200`/`409` y reciben `403 Forbidden` (líneas 121, 147, 162). Postgres está corriendo (no es falta de infra); parece una **regresión real y actual** en el flujo de borrado de cuenta, posterior al cierre de esta tarea de 004. Las dos correcciones que T019 sí narra sobre el propio Listado (tarjeta "Compras elegibles" reflejando el filtro activo, auto-aplicar filtros con debounce+`AbortController`) están confirmadas en código.

  **⚠️ Esto contradice directamente lo que marcamos como "no verificable" en 008-borrado-cuenta (T007/T012/T018/T020) — hay que re-abrir eso.**

## 005-captura-pdf-facturas

**Resumen**: 7 confirmadas / 0 discrepancias / 0 no verificables / 0 pendientes-sin-marcar.

### ✅ Confirmadas (T001-T007)

- **T001** — `apps/api/package.json:39` tiene `"pdf-to-png-converter": "^4.2.0"`. `pnpm-lock.yaml` resuelve `@napi-rs/canvas-darwin-x64@1.0.3` (líneas 1747, 7594, 7625), exactamente la versión que la tarea dice haber verificado.
- **T002** — `apps/api/src/modules/extraction/pdf-decoder.ts`: `esPdf` (línea 10) compara los primeros bytes contra `%PDF-` (bytes mágicos, no extensión/Content-Type). `renderizarPrimeraPagina` (línea 21) llama `pdfToPng(buffer, { pagesToProcess: [1] })` y devuelve `pagina.content` como PNG en memoria, lanzando si no hay página. Coincide exactamente con la descripción.
- **T003** — `apps/web/src/pages/Captura.tsx:208`: el input de "Subir de galería" tiene `accept="image/*,application/pdf"`. El input de "Tomar foto" (línea 186) sigue con `accept="image/*" capture="environment"`, sin cambios, tal como describe la tarea.
- **T004** — `apps/api/src/modules/invoices/imagen-web.service.ts:49-54`: `obtenerParaNavegador` lee el original, aplica `esPdf(original) ? await renderizarPrimeraPagina(original) : original` y recién después llama `decodificarImagen`. Confirmado también que las miniaturas de `Captura.tsx` usan el mismo endpoint (`urlImagenFactura` → `GET /invoices/:id/image?variant=web` → `invoices.controller.ts:132-138` → mismo `imagenWeb.obtenerParaNavegador`).
- **T005** — `apps/api/src/modules/extraction/extraction.processor.ts:111-120`: lee `rutaImagenOriginal`, aplica `esPdf(original) ? await renderizarPrimeraPagina(original) : original` y pasa ese buffer tanto a `extraerYValidar` como a `decodificarCufeDesdeQr`. Ningún adaptador de `InvoiceExtractor` ni `cufe-decoder.ts` fue tocado.
- **T006** — `README.md:7,45-53` documenta `pdf-to-png-converter`/`@napi-rs/canvas`, el flujo de "Subir de galería", el renderizado de primera página, que el original se guarda intacto, y la nota de "Reprocesar" sin resubir el archivo.
- **T007** — Verificación estática **reproducida en vivo** (no solo leída): `npx turbo run typecheck` 4/4 OK, `npx turbo run lint` 3/3 OK, `npx jest` en `packages/domain` → **70/70 tests pasaron** (coincide con el número que afirma la tarea). La extensión de la máquina de estados (`factura-estado.ts:18-19`, transiciones `extraída→procesando` y `necesita_revisión→{extraída,procesando}`) está probada en `state-machine.spec.ts:17-20`.

**Nota del auditor**: la parte de T007 sobre la validación manual con un PDF real ("Éxito La Central", bug de `MIS_IDENTIFICACIONES`) es un relato histórico, no verificable releyendo código — se excluyó del veredicto, que se basa solo en los checks estáticos reproducibles.

## 006-multi-usuario

**Resumen**: 19 confirmadas / 1 discrepancia / 1 no verificable / 0 pendientes-sin-marcar (21/21 marcadas).

### ✅ Confirmadas (T001-T011, T013-T020)

Better Auth + Resend + `@nestjs-cls/transactional` instalados; `User`/`Session`/`Verification` en el schema; `Factura.usuarioId` NOT NULL; RLS real aplicado (`ENABLE`/`FORCE ROW LEVEL SECURITY` + política `aislamiento_por_cuenta` en `facturas` y por join en las tablas relacionadas); interceptor `aislarPorUsuario` registrado globalmente; verificación de correo obligatoria; script de migración de datos legacy; pantallas de registro/cambio de contraseña/identificaciones; aislamiento verificado explícitamente con 2 cuentas reales en `aislamiento-cuentas.e2e-spec.ts` (Listado, Detalle, Duplicados, conciliación DIAN, reporte anual).

### ⚠️ Discrepancia

- **T012** — Afirma que "todo método de consulta" de `factura.repository.ts` lleva `usuarioId` explícito en su `where`. Cierto para la mayoría, pero **dos no lo llevan**: `obtenerItems(facturaId)` (línea 409-420) y `obtenerCorrecciones(facturaId)` (422-435) consultan solo por `facturaId`, sin `usuarioId`. En la práctica no es un agujero real: ambos solo se llaman después de que `obtenerPorId(id, usuarioId)` ya confirmó la cuenta (`invoices.controller.ts:98,103-105`), y RLS (T005) cubre esas tablas por join a `facturas` igual. Pero la defensa en profundidad a nivel de aplicación que la tarea afirma ("todo método") no es literalmente cierta para estos dos — vale la pena blindarlos si alguna vez se llaman desde otro lado sin ese chequeo previo.

### ❓ No verificable

- **T021** — Re-corrida en vivo: `pnpm typecheck` y `pnpm lint` limpios, `pnpm --filter @cufeo/domain test` → **70/70 tests**. La parte de `jest` en `apps/api` (incluye T016) no se pudo re-verificar: necesita Postgres real migrado con RLS + `RESEND_API_KEY` real — el propio `.github/workflows/ci.yml` documenta que CI lo excluye por el mismo motivo. No hay evidencia de que falle, pero tampoco se confirmó que corrió en verde.

## 007-despliegue-produccion

**Resumen**: 36 confirmadas / 1 discrepancia (menor) / 7 no verificables / 2 pendientes-sin-marcar (T011, T022; 44/46 marcadas).

### ✅ Confirmadas

Setup Docker (Dockerfiles multi-stage, `.dockerignore`, revertido de `p-limit`); Caddy + `handle_path`, volúmenes de certs/imágenes, `migrate deploy` antes de arrancar, `validateEnv` fail-fast; `trust proxy`, rate limit de login (5/15min), subred fija de proxies confiables, `SessionUsuarioGuard` en todo `InvoicesController`; límites de upload + semáforo de concurrencia + polling de estado en Captura; backups cifrados con `age`+`rclone`, restore con confirmación explícita, estado de último respaldo expuesto en `/health`; migración completa de montos a `BigInt` (incluyendo un caso no anticipado en `ValidacionDian` que sí está bien migrado) con conversión centralizada; recuperación de facturas `procesando→fallida` al reiniciar; índices B-tree + GIN `pg_trgm`; `/health` con chequeo real de DB sin tumbar la respuesta, auditoría de que ningún log filtra secretos. `pnpm typecheck`/`lint` limpios (re-corridos en vivo).

### ⚠️ Discrepancia (menor)

- **T019** — Dice que `MulterError` se traduce siempre a 400. En realidad `LIMIT_FILE_SIZE` responde **413** (`PayloadTooLargeException`), solo `LIMIT_FILE_COUNT` responde 400 — el comportamiento es correcto y el propio texto de la tarea ya documenta esta distinción; es nada más una imprecisión en la frase inicial, no un bug.

### ❓ No verificables (requieren VPS/Docker real/cron real)

T015, T029, T034, T037, T043, T046 — el código que los habilita ya está confirmado en sus tareas hermanas; falta la ejecución contra infraestructura viva. **T040**: el fix de código (condición redundante para forzar el índice GIN) está confirmado real, pero las mediciones concretas de `EXPLAIN ANALYZE` reportadas no se pueden reproducir sin el entorno de prueba con datos sintéticos.

### Pendientes sin marcar (no auditadas, solo listado)

T011, T022.

---

## Totales finales (9/9 features auditadas)

| | Confirmadas | Discrepancias | No verificables | Marcadas auditadas |
|---|---|---|---|---|
| **Total** | 202 | **14** | 18 | 234 |

### ✅ Hallazgos ya corregidos (2026-11-03)

1. **002-rediseno-visual-web** — El filtro "Estado: Varias" existe en el Listado (frontend) pero el DTO del backend (`filtrar-facturas.dto.ts`) nunca agregó `varias_facturas` a su enum de validación. **Corregido**: se agregó `'varias_facturas'` al enum (`filtrar-facturas.dto.ts`), con test propio (`filtrar-facturas.dto.spec.ts`) que fija los 6 valores válidos y rechaza uno inválido.
2. **004/008 (reclasificado)** — `npx jest` en `apps/api` tenía 14/28 tests fallando en `eliminacion-cuenta.e2e-spec.ts` (200/409 esperado, 403 recibido). **No era un bug de producción**: la causa raíz es que `.env` local tiene `BETTER_AUTH_URL=https://...` (quedó así de probar la app empaquetada de specs/009 contra un túnel/dispositivo real), lo que hace que Better Auth marque la cookie de sesión `Secure` — correcto contra un dominio real, pero los e2e hablan con la app in-process sobre HTTP plano vía supertest, y un cliente nunca reenvía una cookie `Secure` sobre HTTP. Afectaba por igual a `aislamiento-cuentas.e2e-spec.ts` (006) y `notificaciones-seguridad.e2e-spec.ts` (007) — mismo síntoma, misma causa transversal, no algo propio de 008. **Corregido a nivel de harness** (no se tocó `.env`): `apps/api/test/jest.setup.ts` fija `BETTER_AUTH_URL=http://localhost:3000` (el default documentado para dev en `contracts/env-vars.md:20`) antes de que `ConfigModule` lea `.env` — dotenv nunca sobrescribe una var ya presente en `process.env`. Confirmado: **35/35 tests en verde** tras el fix, sin tocar ningún código de producción.

### ✅ Discrepancias de trazabilidad — todas cerradas (2026-11-04)

3 eran huecos de código reales, cerrados con código + test:

- **001 T046** — No existía test de integración para la regla difusa (`pg_trgm`, umbral, normalización). Agregado `test/duplicate-matching-regla-difusa.e2e-spec.ts` (5 casos: match exacto, normalización de tildes/mayúsculas, nombre disímil no matchea, total distinto no matchea, prioridad de CUFE exacto).
- **004 T014** — El PDF no tenía columna "Moneda" independiente (solo embebida en "Monto"), a diferencia del Excel. Agregada como columna propia en `reporte-pdf.service.ts` (`construirFilasFacturas`, exportada para poder testearla), con test unitario en `reporte-pdf.service.spec.ts`.
- **006 T012** — `obtenerItems`/`obtenerCorrecciones` en `factura.repository.ts` no llevaban `usuarioId` explícito. Agregado el parámetro + filtro por la relación `factura.usuarioId`, con test de aislamiento en `aislamiento-cuentas.e2e-spec.ts`.

El resto (10) eran solo texto de `tasks.md` desactualizado, sin impacto en el comportamiento — se les agregó una nota inline en cada tarea con la implementación real:

- 001: T011 (auth Argon2 reemplazada por Better Auth), T027 (desviación documentada en el adaptador Claude).
- 002: T002 (fuentes via npm, no `.woff2` manuales), T006 (FAB mal atribuido a Captura.tsx), T009b (nombre de archivo desactualizado), T025/T026 (premisa "sin tests" ya no cierta).
- 007: T019 (413 vs 400, precisión menor).
- 008: **T014 reclasificada** — no era un hueco real: `listarArchivosDeUsuario` nunca se implementó porque la purga (`purga-cuentas.service.ts`) resuelve el mismo problema mejor, leyendo las rutas directo de cada `Factura` en la base en vez de listar el filesystem. Implementar ese método ahora sería código sin ningún llamador. T015 (ruta de archivo del script no coincide con la tarea).

### Log

- L2: Auditoría completa (9/9 features) terminada. 202 confirmadas, 14 discrepancias, 18 no verificables sobre 234 tareas marcadas `[X]`. Dos hallazgos son bugs activos (no solo documentación desactualizada): filtro "Varias" rechazado por el backend (002), y 14 tests e2e de borrado de cuenta devolviendo 403 en vez de 200/409 (008). El resto son discrepancias de trazabilidad — el comportamiento real funciona, pero el texto de la tarea ya no describe el código actual.
- L3 (2026-11-03): Ambos hallazgos de L2 corregidos. (1) `varias_facturas` agregado al enum de `filtrar-facturas.dto.ts` + test. (2) El 403 de los e2e no era un bug de producción sino `.env` local apuntando a `https://` (quedó así de probar specs/009 contra un túnel) + Better Auth marcando la cookie `Secure` + supertest hablando por HTTP plano — mismo síntoma también rompía 006 y 007, no solo 008. Arreglado fijando `BETTER_AUTH_URL` en `test/jest.setup.ts` antes de que `ConfigModule` lea `.env`, sin tocar `.env`. 35/35 tests en verde.
- L4 (2026-11-04): Las 13 discrepancias de trazabilidad (todas las de este documento, no solo las 2 de L2/L3) cerradas. 3 eran huecos de código reales (001 T046, 004 T014, 006 T012), cerrados con código + tests nuevos — 008 T014 se reclasificó de "hueco real" a "solo texto": implementar `listarArchivosDeUsuario` hoy sería código sin llamador, la purga ya resuelve lo mismo mejor. Las 10 restantes son notas inline agregadas a cada tarea en su `tasks.md` con la implementación real. Suite completo: 44/44 tests en verde, `tsc`/`eslint` limpios en `apps/api`.

## 008-borrado-cuenta

**Resumen**: 14 confirmadas / 2 discrepancias / 4 no verificables / 0 pendientes-sin-marcar (20/20 marcadas).

### ✅ Confirmadas

T001-T006, T008-T011, T013, T016, T017, T019 — leídas y verificadas contra el código real (modelo Prisma, guard, service, controller, pantallas web, script de purga, docs, y `pnpm typecheck`/`lint` re-corridos en vivo — ambos verdes).

### ⚠️ Discrepancias

- **T014** — Pide agregar `borrarArchivo(ruta)` **y `listarArchivosDeUsuario(usuarioId)`** a `FileStorageService` (`apps/api/src/modules/invoices/file-storage.service.ts`). `borrarArchivo` sí existe (líneas 71-79, idempotente). `listarArchivosDeUsuario` **no existe** (`grep -rn "listarArchivosDeUsuario" apps/` → 0 resultados). La purga real (`purga-cuentas.service.ts:58-71`) resolvió el problema distinto: lee `rutaImagenOriginal`/`derivados` directo de cada `Factura` vía Prisma, sin listar el filesystem. Funciona igual, pero el método pedido nunca se implementó — media tarea.
- **T015** — Pide crear `apps/api/src/scripts/purgar-cuentas-eliminadas.ts`. Esa ruta no existe (`apps/api/src/scripts/` ni es un directorio real). El archivo real vive en `apps/api/scripts/purgar-cuentas-eliminadas.ts` (sin `src/`, confirmado por `package.json:16`). El comportamiento descripto SÍ está bien implementado y en el orden correcto, pero en `apps/api/src/modules/purga-cuentas/purga-cuentas.service.ts:30-85` — el script nombrado es solo un bootstrapper que invoca ese servicio. Defecto de trazabilidad en la tarea, no de comportamiento.

### ❓ No verificables

- **T007 / T012 / T018** — "Correr los tests y confirmar GREEN": los tests existen y coinciden con lo descripto, pero confirmar que corrieron en verde requiere e2e contra Postgres real con Better Auth vivo — fuera del alcance de una auditoría de solo lectura.
- **T020** — "14/14 en verde, no corrido contra el stack completo (api+web+caddy)": la propia tarea admite esa limitación; el claim tampoco se puede confirmar sin ejecutar la suite en vivo.

## 009-publicacion-app-store

**Resumen**: 12 confirmadas / 0 discrepancias / 3 no verificables / 6 pendientes-sin-marcar (de 15 tareas marcadas `[X]`).

### ✅ Confirmadas

T001–T004, T006, T006b, T009–T011, T018, T019 — verificadas leyendo el código real:

- **T001**: `apps/web/package.json:15-16,30-31` — `@capacitor/core ^8.6.0`, `@capacitor/camera ^8.2.6`, `@capacitor/cli`, `@capacitor/ios`.
- **T002**: `apps/web/capacitor.config.ts:4-6` — `appId: 'com.cufeo.app'`, `appName: 'Cufeo'`, `webDir: 'dist'`.
- **T004**: `apps/web/ios/App/` existe con `App.xcodeproj` y `CapApp-SPM` (sin `Podfile` en todo el árbol); `CapApp-SPM/Package.swift:14-16` integra `CapacitorCamera`/`CapacitorPreferences` vía SPM, confirma que no hizo falta CocoaPods.
- **T006**: `apps/web/src/utils/conexion.ts` (`useEnLinea`) + `App.tsx:57-70` — muestra "Sin conexión a internet…" en vez de pantalla en blanco cuando `sesionPendiente && !enLinea`.
- **T006b**: siguen los 3 fixes: `auth-client.ts:47` (`baseURL` condicional nativo), `main.ts:36` (`enableCors` a `capacitor://localhost`), `auth.ts:72` (`trustedOrigins`). Nota: después se agregó el plugin `bearer` (`auth.ts:191`) porque ITP seguía descartando la cookie — no contradice la tarea, que describe exactamente estos 3 cambios.
- **T009**: `apps/web/src/utils/camara-nativa.ts` — `tomarFotoNativa()` usa `Camera.getPhoto()`, devuelve `File`, `null` en web.
- **T010**: `Captura.tsx:9,123-134,173-180,249` — rama nativa usa el helper, rama web intacta (`<input capture="environment">`), cancelación manejada sin tirar error.
- **T011**: `Info.plist:69-70` — `NSCameraUsageDescription` con texto en español.
- **T018**: `README.md:138` — sección "Estado actual" con los 3 fixes y el bloqueo de HTTPS real pendiente de VPS.
- **T019**: `pnpm typecheck` y `pnpm lint` reales sobre el monorepo → ambos verdes (4/4 y 3/3), confirma "Limpio, 2026-10-30".
- **T003** ✅ — `README.md:132-136`, enlaza a `specs/009-publicacion-app-store/quickstart.md`.
- **T014** ✅ con matiz — `apps/web/public/privacidad.html` existe con las 7 secciones descriptas, pero tiene 2 placeholders literales sin reemplazar (`[TODO: nombre/dominio del operador]` línea 62, `[TODO: correo de contacto real]` línea 88). Coincide con lo que la propia tarea admite ("Parcial") — el código SÍ coincide con la descripción, pero no es publicable para usuarios reales todavía.

### ❓ No verificables

- **T007** — Verificación manual en dispositivo real (`quickstart.md` pasos 1-2), no auditable leyendo código. Además el propio texto de la tarea admite que solo se confirmó login/splash/ícono — el resto de pantallas quedó diferido a T006b/HTTPS real, aunque el checkbox está en `[X]`. No es discrepancia de código, pero el alcance real verificado es menor al que el checkbox sugiere.
- **T008 / T012** — Verificación manual descripta como hecha "con Playwright real contra `pnpm dev`". No existe ningún archivo o config de Playwright en todo el repo (`find . -iname "*playwright*"` vacío) — consistente con que T008 mismo justifica no agregar un test suite nuevo, pero no hay artefacto que confirme que esa sesión ocurrió.

### Pendientes sin marcar (no auditadas, solo listado)

T005, T013, T015, T016, T017, T020.
