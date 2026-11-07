import { betterAuth } from 'better-auth';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import { prismaAdapter } from '@better-auth/prisma-adapter';
import { passkey } from '@better-auth/passkey';
import { bearer } from 'better-auth/plugins/bearer';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env.schema';
import { crearEnviadorCorreo, type EnviadorCorreo } from '../notificaciones/enviador-correo';

/** Token de inyección — `betterAuth(...)` no es una clase, no se puede inyectar por tipo. */
export const AUTH = Symbol('AUTH');

/**
 * Política de notificaciones (Fase 0 ítem 4) — qué ruta de Better Auth
 * dispara un correo de aviso de seguridad y con qué asunto. Solo rutas que
 * YA exigen sesión autenticada (sensitiveSessionMiddleware/sessionMiddleware/
 * freshSessionMiddleware, verificado contra el código instalado de
 * better-auth@1.6.25 y @better-auth/passkey@1.6.25, no la documentación
 * genérica) — un intento con contraseña incorrecta nunca llega a disparar
 * esto porque `ctx.context.returned` sería un APIError (filtrado en el hook
 * de abajo) antes de que el endpoint real cambie nada.
 *
 * Función pura y exportada aparte del hook para poder testear el mapeo
 * ruta→asunto sin pasar por una request HTTP real.
 */
const ASUNTO_POR_RUTA_DE_EVENTO: Readonly<Record<string, string>> = {
  '/two-factor/enable': 'Verificación en dos pasos activada — Cufeo',
  '/two-factor/disable': 'Verificación en dos pasos desactivada — Cufeo',
  '/change-password': 'Tu contraseña fue cambiada — Cufeo',
  // No existe "/passkey/add-passkey" — el cliente de Better Auth llama
  // primero a generate-register-options (solo arma el challenge WebAuthn,
  // no crea nada) y recién verify-registration efectivamente guarda el
  // passkey nuevo (verificado contra @better-auth/passkey/dist/client.mjs).
  '/passkey/verify-registration': 'Se agregó un passkey a tu cuenta — Cufeo',
  '/passkey/delete-passkey': 'Se eliminó un passkey de tu cuenta — Cufeo',
};

export function asuntoCorreoEventoSeguridad(ruta: string): string | null {
  return ASUNTO_POR_RUTA_DE_EVENTO[ruta] ?? null;
}

/** Solo lo que crearAuth necesita — un `Env` completo lo satisface, pero también permite reusarlo fuera de Nest (scripts/migrar-datos-existentes.ts) sin construir un ConfigService. */
export type EnvParaAuth = Pick<Env, 'RESEND_API_KEY' | 'BETTER_AUTH_SECRET' | 'BETTER_AUTH_URL' | 'EMAIL_FROM' | 'WEB_ORIGIN'> &
  Partial<Pick<Env, 'EMAIL_TRANSPORTE'>>;

/**
 * Better Auth only enforces these when its rate limiter is enabled (production
 * by default). The two-factor plugin already allows 3 per 10s on every
 * /two-factor/* route; the verify rule tightens the code-guessing paths.
 */
export const REGLAS_RATE_LIMIT_AUTH = {
  // 5 intentos / 15 min: tolera a alguien que se equivoca de contraseña en el
  // celular sin dejar de frenar fuerza bruta sostenida (specs/007 research § 3).
  '/sign-in/email': { window: 900, max: 5 },
  '/sign-up/email': { window: 3600, max: 5 },
  '/send-verification-email': { window: 60, max: 1 },
  '/two-factor/verify-*': { window: 300, max: 5 },
  '/change-password': { window: 900, max: 5 },
} as const;

const logger = new Logger('Auth');

// specs/006-multi-usuario/research.md § 1 (Better Auth) y § 2 (Resend). El
// registro con correo/contraseña exige verificar el correo antes de poder
// iniciar sesión (FR-002, spec.md Clarifications) — sin eso, cualquiera
// podría registrarse con un correo ajeno y usar la cuenta igual.
export function crearAuth(prisma: PrismaClient, env: EnvParaAuth, enviador?: EnviadorCorreo) {
  const enviadorCorreo =
    enviador ??
    crearEnviadorCorreo({
      EMAIL_TRANSPORTE: env.EMAIL_TRANSPORTE ?? 'resend',
      RESEND_API_KEY: env.RESEND_API_KEY,
      EMAIL_FROM: env.EMAIL_FROM,
    });

  return betterAuth({
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    // Default "/api/auth" — pero main.ts monta el handler en "/auth/*splat"
    // (sin /api: el proxy de Vite ya lo quita antes de reenviar al backend,
    // igual que cualquier otro @Controller()). Sin esto, Better Auth
    // rechazaba con 404 cada request aunque Express sí la enrutara bien: la
    // librería compara internamente contra su propio basePath esperado,
    // independiente de dónde Express la monte.
    basePath: '/auth',
    // El navegador manda el Origin real de la página (localhost:5173 en
    // dev) sin importar que Vite/Nginx reenvíe la petición — sin esto
    // Better Auth la rechaza como posible CSRF ("Invalid origin").
    // 'capacitor://localhost' (specs/009): el WebView de la app empaquetada
    // para iOS manda ESE origin fijo (no el dominio real), a diferencia del
    // navegador — verificado contra el matching real de better-auth@1.6.25
    // (auth/trusted-origins.mjs): para un origin sin protocolo http(s),
    // compara con `startsWith`, así que el string literal alcanza.
    trustedOrigins: [env.WEB_ORIGIN, 'capacitor://localhost'],

    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        if (isAPIError(ctx.context.returned)) return;
        const asunto = asuntoCorreoEventoSeguridad(ctx.path);
        if (!asunto) return;
        const correoDestino = ctx.context.session?.user.email;
        if (!correoDestino) return;
        // The account change already happened; a failed notice must not turn it into an error response.
        try {
          await enviadorCorreo.enviar({
            destino: correoDestino,
            asunto,
            html: `<p>${asunto.replace(' — Cufeo', '')}.</p><p>Si no fuiste vos, revisá la seguridad de tu cuenta de inmediato (cambiá tu contraseña y cerrá el resto de tus sesiones).</p>`,
          });
        } catch (error) {
          logger.error({ evento: 'aviso_seguridad_no_enviado', ruta: ctx.path, causa: String(error) });
        }
      }),
    },

    // El rate limiter de Better Auth ya viene activo en producción por
    // defecto (`enabled: options.rateLimit?.enabled ?? isProduction`,
    // create-context.mjs) — FR-008 no necesita una librería nueva.
    rateLimit: {
      customRules: REGLAS_RATE_LIMIT_AUTH,
    },

    advanced: {
      ipAddress: {
        // Misma subred fija en docker-compose.yml (cufeo_internal) — sin
        // esto, la resolución de IP real del cliente detrás de Caddy solo
        // funciona si X-Forwarded-For trae un único valor (comportamiento
        // por defecto de Caddy hoy, pero no garantizado si en el futuro se
        // agrega otro proxy delante, p. ej. un CDN).
        trustedProxies: ['172.28.0.0/16'],
      },
      // Session cookie stays at Better Auth's default SameSite=Lax: the native
      // app authenticates with the bearer plugin, so `None` would only expose
      // the Nest routes (which have no origin check) to cross-site requests.
    },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
    },

    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        // Throwing is safe: Better Auth logs it in runInBackgroundOrAwait and the sign-up still completes.
        await enviadorCorreo.enviar({
          destino: user.email,
          asunto: 'Verifica tu correo — Cufeo',
          html: `<p>Confirma tu cuenta de Cufeo para empezar a capturar tus facturas.</p><p><a href="${url}">Verificar correo</a></p><p>Si no creaste esta cuenta, ignora este correo.</p>`,
        });
      },
    },

    user: {
      additionalFields: {
        // Reemplaza MIS_IDENTIFICACIONES (FR-007) — propia de cada cuenta,
        // nunca se fija en el registro (US2, PUT /cuenta/identificaciones).
        identificacionesTributarias: {
          type: 'string[]',
          input: false,
          defaultValue: [],
        },
        // specs/008-borrado-cuenta: nunca se fija por input de usuario — solo
        // CuentaEliminacionService la escribe. SessionUsuarioGuard la lee
        // directo de sesion.user (sin query propia) para decidir si bloquea
        // la cuenta (constitution Principio I v2.1.0).
        eliminacionProgramadaPara: {
          type: 'date',
          required: false,
          input: false,
        },
      },
    },

    plugins: [
      passkey({
        rpID: new URL(env.WEB_ORIGIN).hostname,
        rpName: 'Cufeo',
        origin: env.WEB_ORIGIN,
        // default (requireSession: true): un passkey se agrega desde "Mi
        // cuenta" con sesión activa, nunca como método de registro nuevo.
      }),
      twoFactor({
        issuer: 'Cufeo',
      }),
      // specs/009: WKWebView en iOS descarta la cookie de sesión aunque
      // llegue perfecta (Secure; SameSite=None, confirmado con curl) — es
      // Intelligent Tracking Prevention tratándola como "de terceros", algo
      // propio de WebKit que CapacitorHttp no resuelve de forma confiable.
      // El plugin bearer expone el token de sesión por el header
      // `set-auth-token` (además de la cookie, que sigue sirviendo para
      // web) para que el cliente nativo lo mande como `Authorization:
      // Bearer` en cada request — evita depender de cookies por completo en
      // ese flujo. No reemplaza ninguna validación existente: internamente
      // el plugin traduce el header a la misma cookie de sesión antes de
      // que el resto de Better Auth la procese, así que sigue pasando por
      // la verificación de firma/expiración normal.
      bearer(),
    ],
  });
}

export type Auth = ReturnType<typeof crearAuth>;
