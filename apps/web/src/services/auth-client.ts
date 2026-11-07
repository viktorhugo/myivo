import { createAuthClient } from 'better-auth/react';
import { passkeyClient } from '@better-auth/passkey/client';
import { twoFactorClient } from 'better-auth/plugins/two-factor';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { API_BASE_URL } from './config';

/**
 * specs/009: WKWebView descarta la cookie de sesión aunque llegue perfecta
 * (Secure; SameSite=None, confirmado con curl) — es Intelligent Tracking
 * Prevention tratándola como "de terceros", algo propio de WebKit que
 * `CapacitorHttp` no resuelve de forma confiable (verificado en dispositivo:
 * login daba 200 una y otra vez pero `get-session` seguía devolviendo
 * `null`). En vez de seguir peleando contra cookies, el plugin `bearer` de
 * Better Auth expone el token de sesión por un header propio
 * (`set-auth-token`) que guardamos acá y mandamos como `Authorization:
 * Bearer` en cada request — elimina la dependencia de cookies en el flujo
 * nativo por completo.
 *
 * Preferences (Keychain en iOS) en vez de localStorage a propósito: la guía
 * oficial de Better Auth usa localStorage, pero ahí cualquier XSS en la app
 * podría leer el token directo. El Keychain no es accesible desde JS.
 */
const CLAVE_TOKEN_BEARER = 'cufeo-bearer-token';

/** Also used by apiFetch (services/api.ts) so every REST call carries the same token, not only Better Auth's. */
export async function leerTokenBearer(): Promise<string | undefined> {
  const { value } = await Preferences.get({ key: CLAVE_TOKEN_BEARER });
  return value ?? undefined;
}

export async function borrarTokenBearer(): Promise<void> {
  await Preferences.remove({ key: CLAVE_TOKEN_BEARER });
}

/**
 * En nativo (Capacitor), `window.location.origin` es `capacitor://localhost`
 * — Better Auth exige http(s) explícito y tira `BetterAuthError: Invalid
 * base URL` si lo deja resolver solo (specs/009, verificado contra el
 * código fuente instalado de better-auth@1.6.25, utils/url.mjs). Por eso acá
 * SÍ hace falta un `baseURL` absoluto, construido sobre el mismo
 * `API_BASE_URL` que ya usa el resto de los servicios (debe ser absoluto —
 * `VITE_API_BASE_URL` — al compilar para nativo, no alcanza con el default
 * relativo `/api`).
 *
 * En web se deja `undefined` a propósito: así Better Auth sigue resolviendo
 * contra el origin real de la página, y su default `/api/auth` coincide con
 * el proxy de Vite/Caddy (`vite.config.ts`/`Caddyfile` quitan `/api` antes
 * de reenviar al backend, que monta el handler en `/auth/*splat` — main.ts).
 */
export const authClient = createAuthClient({
  baseURL: Capacitor.isNativePlatform() ? `${API_BASE_URL}/auth` : undefined,
  fetchOptions: Capacitor.isNativePlatform()
    ? {
        /**
         * Defensa en profundidad: Better Auth solo valida el header `Origin`
         * cuando la request lleva cookie de sesión (origin-check.mjs,
         * `useCookies`) — con el token bearer de arriba ya no dependemos de
         * cookies, así que en teoría esto ya no dispara. Lo dejamos igual
         * por si en algún momento el WebView sí adjunta una cookie propia
         * (iOS descarta el header `Origin` real en requests de
         * `CapacitorHttp`, comportamiento no documentado reportado también
         * por la comunidad de Ionic para `Authorization`) — main.ts
         * reconstruye `Origin` server-side a partir de este header propio.
         */
        headers: { 'X-Cufeo-Origin': 'capacitor://localhost' },
        auth: {
          type: 'Bearer',
          token: leerTokenBearer,
        },
        onSuccess: async (ctx) => {
          const token = ctx.response.headers.get('set-auth-token');
          if (token) {
            await Preferences.set({ key: CLAVE_TOKEN_BEARER, value: token });
          } else if (ctx.request.url.toString().includes('/sign-out')) {
            // Better Auth invalida la sesión server-side, pero no manda un
            // `set-auth-token` vacío para avisar — si no limpiamos acá, el
            // token viejo (ya inválido) queda guardado y se reenvía en la
            // próxima request.
            await borrarTokenBearer();
          }
        },
      }
    : undefined,
  plugins: [
    passkeyClient(),
    twoFactorClient({
      // Sin recargar la página (a diferencia de `twoFactorPage`, que sí la
      // recarga por completo): Login.tsx decide qué mostrar con su propio
      // estado, igual que ya hace con "verifica-tu-correo".
      onTwoFactorRedirect: () => {
        window.dispatchEvent(new CustomEvent('cufeo:requiere-totp'));
      },
    }),
  ],
});
