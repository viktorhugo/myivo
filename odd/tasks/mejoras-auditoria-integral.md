# Mejoras de la auditoría integral

Objective: implement every improvement from the 5-area audit (backend, frontend, data, infra, quality/process) of 2026-11-06.
Branch: `mejoras-auditoria-integral` (from `001-captura-facturas` @ 20749d4). Delivery: `ask-on-risk` (chain strategy pending — asked before any PR). Runners: `pnpm --filter @cufeo/api test` (jest, real Postgres), `pnpm --filter @cufeo/domain test`, `pnpm -r typecheck`, `pnpm -r lint`.

## Specs

Source: the consolidated audit report accepted by the user ("dale como lo sugieres que no quede nada por fuera"). Each S# is one finding.

### Seguridad y riesgos reales
- S1 RLS must actually apply: application queries run under a non-superuser, non-BYPASSRLS role so the existing policies are enforced; an e2e test proves a raw SELECT for account A cannot see account B rows.
- S2 Native iOS: every API request (not only Better Auth) sends `Authorization: Bearer`; invoice images load through an authenticated request (blob URL) instead of a bare `<img src>`.
- S3 Email sending never fails silently: every Resend call checks the returned `{ error }`; email goes through a port so tests use an in-memory adapter (no real Resend calls, no 403 noise).
- S4 No cross-site CSRF on Nest routes: session cookie back to `SameSite=Lax` (native uses bearer).
- S5 Uploads bounded: disk storage (not memory), MIME filter (image/*, application/pdf), lower batch limit, per-user throttling on upload and reprocess.
- S6 CI runs apps/api unit + e2e tests against a Postgres service.
- S7 GIN trigram index on `comercioNombreNormalizado` declared in the Prisma schema and recreated.
- S8 Backups: encrypt with the age public recipient only (private key off-server); restore stops on first error inside a single transaction; remote retention pruned.

### Antes de producción
- S9 Caddy security headers (HSTS, CSP with hash for the inline theme script, nosniff, Referrer-Policy, frame-ancestors, Permissions-Policy).
- S10 Containers run as non-root; api image uses a production-only deploy; api healthcheck and caddy waits for a healthy api.
- S11 Observability: request correlation id propagated in logs; optional Sentry (no-op without DSN) in api and web.
- S12 Extraction runs on a persistent queue with retry/backoff; startup re-enqueues pending work instead of marking it `fallida`.
- S13 Duplicate detection failure never rolls back the extraction result.
- S14 Rate limits on sign-up, send-verification-email (60s/1), two-factor verification and change-password.
- S15 Indexes on every child FK (`facturaId`, `userId`); unique pair on duplicate marks.
- S16 Listado never shows the empty state when the load failed.
- S17 Capture polling has backoff, pauses when hidden/offline, aborts on unmount.

### Deuda de diseño
- S18 Large page components split into container + presentational pieces (Detalle, CuentaPropia, Listado, Captura).
- S19 Theme-dependent inline values move to CSS variables/classes; the `tema === 'nocturne'` ternaries disappear.
- S20 Navigation synced with browser history so back gesture/button works.
- S21 Client data layer with caching, retry, invalidation and cancellation.
- S22 Shared request/response contracts consumed by api and web (no duplicated enums/DTOs).
- S23 File storage stores relative keys behind a storage port; existing absolute paths migrated.
- S24 `derivados` validated (no unchecked casts, no lost concurrent writes).
- S25 apps/web gets a test runner with tests for pure functions.
- S26 Bundle: code-splitting of secondary screens, one icon library, latin-only font subsets.
- S27 Accessibility: focus moves to the screen heading on navigation; confidence indicator not color-only.
- S28 Session 401 vs blocked-account 403 distinguished; typed domain errors map to 404/409 instead of 500.
- S29 `VITE_API_BASE_URL` documented in `apps/web/.env.example`; native builds fail without an absolute URL.

### Calidad y proceso
- S30 e2e tests use a separate test database; no leftover rows in the dev DB.
- S31 Expired sessions and verifications pruned by the purge cron.
- S32 Soft-delete enforced on corrections (cannot correct a deleted invoice).
- S33 ts-jest `isolatedModules` moved to tsconfig (no deprecation warning).
- S34 Leftover `MYIVO_*` names renamed to `CUFEO_*` with fallback.
- S35 Device-testing workflow scripted and documented (cloudflared, BETTER_AUTH_URL, VITE_API_BASE_URL, cap sync).
- S36 Constitution gains rules: work-unit commit size (~400 lines), no `[X]` without its test, comments explain non-obvious why only.
- S37 Extraction adapters share a base and a common port contract test.
- S38 Explicit `express.json()` size limit; upload file writes happen outside the long request transaction.

### Bloqueado en acción del usuario (no es código)
- S39 Verify a sending domain in Resend and set `EMAIL_FROM` to it.
- S40 Create Sentry / UptimeRobot / GitGuardian accounts and set their env vars.
- S41 Real app icon/splash art; real operator name and contact email in `privacidad.html`.
- S42 Merge strategy to `main` and PR flow (push, PR, merge are user decisions).

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 web-datos | S2, S16, S17, S20, S21, S29 | delegated (parallel, phase 1) | done, reviewed (1 correction) | 3617be2, 1c3489d |
| T2 api-seguridad | S3, S4, S5, S11(api), S14, S28(401/403), S38(json limit) | delegated (parallel, phase 1) | done, reviewed | 25c6cee |
| T3 datos-rls | S1, S7, S15, S24, S30, S31, S32, S33 | delegated (parallel, phase 1) | done, reviewed | ca851a6 |
| T4 infra | S6, S8, S9, S10, S34, S35 | delegated (parallel, phase 1) | done, reviewed (1 correction) | 654acd4, f1fbabb |
| T10 advisories | 15 non-blocking review findings of ca851a6/25c6cee (see L5) | phase 3 | pending | |
| T5 pipeline | S12, S13, S23, S37, S38(partial — interceptor out of surface) | delegated (phase 2) | done, medium/under_budget | cf6ea89 |
| T6 web-estructura | S18, S19, S25, S26, S27, S11(web) | delegated (phase 2) | done, medium/under_budget | 92b2159 |
| T11 s38-rest | S38 (move upload writes outside RlsTransactionInterceptor's transaction) | delegated (phase 3) | done, reviewed | 4d0e187 |
| T7 contratos-errores | S22, S28(domain errors) | delegated (phase 3) | done, medium/under_budget | 5a8cd71 |
| T8 proceso | S36 | inline (phase 3) | done | 589c480 |
| T9 bloqueados | S39-S42 | user | blocked | |

Route evidence: phase-1 units have disjoint edit surfaces and each is several files / 100+ lines (Writer trigger: parallelism). Phase 2/3 depend on phase-1 files.

## Log

- L1 (2026-11-06, user): "Jarvis podemos hacer un examen exahustivo de todo lo que se ha hecho las migraciones las correcciones, las implementaciones, las  mejoras, todo mejor dicho / que mejoras propones, que se podra mejorar ? en todos los temas que se manejan en la aplicacion desde la arquitectura, infra, etc todo lo que se te pueda ocurrir"
- L2 (2026-11-07, user): "dale como lo sugieres que no quede nada por fuera"
- L3: Order follows the report: S2 first (blocks device testing), then security, then CI. RLS approach decided: transactions switch to a dedicated `cufeo_app` role (`SET LOCAL ROLE`) so RLS is enforced without changing connection credentials; a separate login role for production is noted as a stronger follow-up.
- L4 (2026-11-07): Phase 1 done. Seam check on the combined tree: `pnpm -r typecheck` ok, `pnpm -r lint` ok, web build ok, domain 70/70, api 89/89 (against `myivo_test`); dev DB users 22 before and after. Native assess: all four commits `high`/`review_due`; user granted review for the four. Deviations: T2 kept `UPLOAD_MAX_FILES_PER_BATCH=100` because specs/007 SC-002 requires an 80-invoice batch (RAM risk solved by disk storage); T4 did not use `pnpm deploy --prod` (prisma CLI and tsx are devDependencies used at runtime); T1/T4 could not write `.env*` files (permission) — `apps/web/.env.example` and the `CUFEO_BACKUP_*` renames in `.env.example` are user actions; iOS swipe-back needs native WKWebView config. T4's Podman build filled the host disk (178 MB free); recovered by removing only T4's images and `fstrim` (13 GB free). Dockerfile.api runtime stage and Dockerfile.web full build remain unverified.
- L5 (2026-11-07): Native review (user granted all four). ca851a6 and 25c6cee approved and acknowledged. 3617be2 blocker R3-2fa-401-session-expired (a wrong 2FA code read as "session expired") fixed in 1c3489d. 654acd4 blockers R4-api/caddy-volume-ownership (root-owned volumes unwritable after the non-root switch) fixed in f1fbabb with a one-shot `permisos-volumenes` service; both corrections passed the targeted validator and were acknowledged. Reviews needed `claude` on PATH (`$HOME/.claude/local`) and to run from each review worktree. Advisories to address later (location only): purga-cuentas.service.ts:78 and :31; migration 20261107110000:21 (x2); factura.repository.ts:59-60 and :330-332; aislar-por-usuario.ts:38; duplicate-matching.service.ts:178-180; jest.config.js:30; auth.ts:57-58 and :135-137; enviador-correo.ts:53-55; filtro-archivos-factura.ts:8; env.schema.ts:70; notificaciones.service.ts:17. Podman cannot create new containers since the disk-full event (overlay input/output error); the ownership probe of f1fbabb is pending until Podman's VM storage is repaired (user action: `podman machine stop && podman machine start`, which restarts running containers).
- L6 (2026-11-07): Phase 2 done. Combined seam check: typecheck/lint clean on all 3 packages, domain 70/70, web 23/23 (new vitest suite) + build (main chunk 470KB→288KB), api 100/100 (dev DB facturas count 1 before and after). Native assess on both commits: `medium`/`under_budget` — no review lifecycle entered per the entry rule (writer self-verification + this spot check cover medium tier). S38 only partially closed: the upload-outside-transaction part needs `rls-transaction.interceptor.ts`, which was in T3's surface, not T5's — tracked as new task T11. T6 found `jsdom@31` broken on this Node (zstd dep missing); vitest defaults to the `node` environment, documented per-file opt-in to jsdom once that's fixed. Icon-library "duplication" from the original audit was wrong: Lucide/Phosphor split is a deliberate per-theme design choice (research.md § 6), not debt — T6 correctly declined to merge them.
- L7 (2026-11-07): Phase 3 done. T7 (5a8cd71): ESTADOS_FACTURA derived from TRANSICIONES_PERMITIDAS feeds the estado filter; typed 404/409 instead of 500; web wire-shape DTOs kept (Date→string serialization, not drift). T8 (589c480): constitution v2.3.0. T11 (4d0e187): `@SinTransaccionAutomatica` + scoped transaction only around the INSERTs. Seam check: all typecheck/lint clean, domain 70/70, api 104/104, web build ok, dev DB facturas 1→1. Native assess: 5a8cd71 medium/under_budget; 4d0e187 high → user granted review → approved and acknowledged. Advisories: invoices.controller.ts:91-97 (risk suggestion, reliability warning), rls-transaction.interceptor.ts:53-55 (reliability warning).
- L8 (2026-11-07): Pipeline trace (read-only) found new issues, not yet tasked: pg-boss `work()` defaults to localConcurrency=1 so extraction is serial (regression from T5); image sent to the LLM is neither EXIF-rotated nor resized; provider errors bypass queue retries (procesar catches everything → fallida); startup re-enqueue has no singletonKey and expireInSeconds 300 < SDK timeout; exact-to-the-centavo cuadre likely too strict for POS; extracciones_crudas stores validated JSON, not the raw model text; reprocess may overwrite manual corrections; 0.7 threshold duplicated in web; polling hits the full detail endpoint; state transitions not logged as the constitution requires.
- L9 (2026-11-07, user): "dale sigamos con eso pendiente. depues que termines tambien quiero crear otra api o microservicio... quiero crear el mismo proceso que hace el modelo de IA... validacion a fondo de que lenguaje... con la creacion de este proceso se deberia dejar la version que tenemos actualmente y manejar cualquiera de las dos mediante una variable de entorno"
- L10 (2026-11-07): T12 (4bf8a65) closes the four L8 pipeline findings. F1: localConcurrency bounds pg-boss's work() (pg-boss defaults to 1 job at a time; the in-process semaphore, now deleted, never saw more than one). F2: images rotated (EXIF) and capped at 1568px before any provider call. F3: esErrorTransitorio classifies by error shape (status/code/name, not per-SDK class) across all 4 providers; transient rethrows so pg-boss retries with backoff, permanent still goes straight to fallida; a dead-letter queue (COLA_EXTRACCION_FALLIDA) marks fallida only once retries are exhausted. F4: singletonKey dedupes startup re-enqueues, on a new queue name (`extraccion-factura-v2`, singletonKey needs `policy: exclusive`, which is immutable post-creation) with expiry derived from each adapter's real SDK timeout instead of a shorter guess. Seam: typecheck/lint clean, api 136/136, dev DB facturas 1→1. Native assess: medium/under_budget, no review entered — covered by reading the diff (queue service, classifier, processor) plus the full suite. specs/007 tasks.md T020 and plan.md's module map got a dated note pointing at the replacement; research.md/T002/T033 left as the historical record of the p-limit decision, not touched.
- L11 (2026-11-07): Deterministic-extractor research delivered (read-only, see the full report sent to the user). Verdict: stay in Node/TypeScript (pdfjs-dist already in the tree for PDF text layer; tesseract.js if OCR is ever needed — Python/PaddleOCR ruled out, its mobile config alone needs 2.2GB RAM against a 2GB VPS and the 25 USD/month cap in the constitution). Architecture: inside the existing API as another InvoiceExtractor adapter, not a separate service — `EXTRACTION_PROVIDER` already switches providers via env var, most of the wiring exists. Three blocking findings: (a) the port receives an already-rasterized image (`extract(image: Buffer)`), so a PDF's text layer is destroyed before any adapter sees it — needs a port signature change; (b) `cufe-decoder.ts` discards the QR's full payload and keeps only the CUFE, so DIAN key-value fields in the QR (if present) are being re-guessed by the LLM today; (c) there is no corpus to validate against (dev DB: 1 invoice, 0 rows in extracciones_crudas). Recommended plan: Slice 0 (instrument — persist the full QR payload, whether the PDF has a text layer, and the model's raw pre-validation text) before any extractor code. Open questions for the user, not yet answered: port signature change acceptable?; real PDF-vs-photo ratio in their invoices; hybrid (fall back to LLM) vs exclusive per env var as literally asked; preference on POS photos if local OCR is worse; willingness to pay for a bigger VPS for real OCR (if no, Python stays off the table). Nothing implemented yet — awaiting the user's decision on this plan before starting.

