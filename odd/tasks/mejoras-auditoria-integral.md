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
| T1 web-datos | S2, S16, S17, S20, S21, S29 | delegated (parallel, phase 1) | pending | |
| T2 api-seguridad | S3, S4, S5, S11(api), S14, S28(401/403), S38 | delegated (parallel, phase 1) | pending | |
| T3 datos-rls | S1, S7, S15, S24, S30, S31, S32, S33 | delegated (parallel, phase 1) | pending | |
| T4 infra | S6, S8, S9, S10, S34, S35 | delegated (parallel, phase 1) | pending | |
| T5 pipeline | S12, S13, S23, S37 | delegated (phase 2) | pending | |
| T6 web-estructura | S18, S19, S25, S26, S27, S11(web) | delegated (phase 2) | pending | |
| T7 contratos-errores | S22, S28(domain errors) | delegated (phase 3) | pending | |
| T8 proceso | S36 | inline (phase 3) | pending | |
| T9 bloqueados | S39-S42 | user | blocked | |

Route evidence: phase-1 units have disjoint edit surfaces and each is several files / 100+ lines (Writer trigger: parallelism). Phase 2/3 depend on phase-1 files.

## Log

- L1 (2026-11-06, user): "Jarvis podemos hacer un examen exahustivo de todo lo que se ha hecho las migraciones las correcciones, las implementaciones, las  mejoras, todo mejor dicho / que mejoras propones, que se podra mejorar ? en todos los temas que se manejan en la aplicacion desde la arquitectura, infra, etc todo lo que se te pueda ocurrir"
- L2 (2026-11-07, user): "dale como lo sugieres que no quede nada por fuera"
- L3: Order follows the report: S2 first (blocks device testing), then security, then CI. RLS approach decided: transactions switch to a dedicated `cufeo_app` role (`SET LOCAL ROLE`) so RLS is enforced without changing connection credentials; a separate login role for production is noted as a stronger follow-up.
