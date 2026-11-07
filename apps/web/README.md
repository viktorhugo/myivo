# @cufeo/web

React + Vite SPA, also packaged as the iOS app with Capacitor.

## `VITE_API_BASE_URL`

Base URL of the Cufeo API as seen by the browser/app. It is baked into the bundle at build time.

| Build | Command | `VITE_API_BASE_URL` |
|---|---|---|
| Web (dev) | `pnpm --filter @cufeo/web dev` | Leave unset. The app calls the relative `/api`, forwarded by the Vite dev proxy (`vite.config.ts`). |
| Web (prod) | `pnpm --filter @cufeo/web build` | Leave unset. Caddy forwards `/api` to the API. |
| Native iOS | `pnpm --filter @cufeo/web build:native` then `npx cap sync ios` | **Required, absolute `http(s)://` URL.** The bundle runs from `capacitor://localhost`, where `/api` points nowhere. `build:native` fails the build without it. |

Set it by exporting it in the shell or in `apps/web/.env.native` (read only by `--mode native`):

```bash
VITE_API_BASE_URL=https://example.trycloudflare.com pnpm --filter @cufeo/web build:native
npx cap sync ios
```

### Testing on a device against your machine

1. Expose the local API with a cloudflared quick tunnel: `cloudflared tunnel --url http://localhost:3000`.
2. Set the API's `BETTER_AUTH_URL` to that tunnel URL and restart the API.
3. Build with `VITE_API_BASE_URL` set to the same URL (above), `npx cap sync ios`, run from Xcode.

Quick-tunnel URLs change on every run, so steps 2-3 repeat each session. Do not use tunnelmole: its relay returns 502 on successful sign-in responses.

## API requests

Every REST call goes through `apiFetch` (`src/services/api.ts`):

- On native it adds `Authorization: Bearer <token>` (WebKit drops the session cookie), using the token Better Auth stored after sign-in (`src/services/auth-client.ts`).
- A `401` means the session is missing or expired: the stored token is cleared and the session is re-checked, so the app returns to Login. A `403` is kept distinct (account blocked by a scheduled deletion).
- Error bodies are mapped to Spanish user-facing messages (`src/services/errores.ts`); a non-JSON `5xx` (e.g. a broken proxy) never shows raw HTML.

Invoice images are fetched as blobs through `apiFetch` (`src/hooks/useImagenFactura.ts`) because a bare `<img src>` would not carry the bearer token on native.
