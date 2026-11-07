import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import express from 'express';
import * as Sentry from '@sentry/node';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app.module';
import type { Env } from './config/env.schema';
import { JsonLoggerService } from './common/logger/json-logger.service';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { AUTH, type Auth } from './modules/auth/auth';

async function bootstrap(): Promise<void> {
  // bodyParser: false — Better Auth necesita el body crudo, sin parsear
  // (contracts/api.md § Autenticación). express.json() se agrega más abajo,
  // después de montar el handler de Better Auth, para el resto de rutas.
  const app = await NestFactory.create(AppModule, {
    logger: new JsonLoggerService(),
    bodyParser: false,
  });
  const configService = app.get<ConfigService<Env, true>>(ConfigService);

  const sentryDsn = configService.get('SENTRY_DSN', { infer: true });
  if (sentryDsn) {
    Sentry.init({ dsn: sentryDsn, environment: configService.get('NODE_ENV', { infer: true }) });
  }

  // Detrás de Caddy (reverse proxy) en producción: sin esto, Express ve cada
  // request como si viniera del propio Caddy, no del cliente real — rompe
  // `req.ip`/logs con contexto útil (FR-028) y la resolución de IP que usa
  // el rate limiter de Better Auth (specs/007-despliegue-produccion/
  // research.md § 2/3). `1` = confiar en un solo hop (Caddy), no en toda la
  // cadena — no hay más proxies detrás en este despliegue de un solo VPS.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // Nunca hizo falta hasta specs/009: la web siempre fue same-origin (Vite/
  // Caddy proxean /api/* sin exponer un origin distinto al navegador). La
  // app empaquetada con Capacitor es el primer cliente real cross-origin —
  // su WebView manda Origin: capacitor://localhost. Sin wildcard porque las
  // requests van con cookies de sesión (credentials: true exige un origin
  // explícito, nunca '*').
  app.enableCors({ origin: ['capacitor://localhost'], credentials: true });

  app.useGlobalFilters(new GlobalExceptionFilter());

  const auth = app.get<Auth>(AUTH);

  // iOS descarta el header Origin real en requests de CapacitorHttp (ver
  // auth-client.ts) — sin esto, origin-check.mjs de Better Auth rechaza con
  // 403 "Missing or null Origin" cualquier acción autenticada desde el
  // teléfono (signOut, 2FA, cambiar contraseña). No reemplaza la validación:
  // isTrustedOrigin() más abajo sigue exigiendo que coincida con
  // trustedOrigins, igual que con el Origin real de cualquier navegador — un
  // sitio malicioso no puede falsificar este header desde el navegador de
  // una víctima porque dispara preflight CORS, que enableCors() de arriba ya
  // rechaza para cualquier origin que no sea capacitor://localhost.
  const ORIGEN_NATIVO_PERMITIDO = 'capacitor://localhost';
  app.getHttpAdapter().getInstance().use('/auth', (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if (req.headers['x-cufeo-origin'] === ORIGEN_NATIVO_PERMITIDO) {
      req.headers.origin = ORIGEN_NATIVO_PERMITIDO;
    }
    next();
  });

  // Sin prefijo /api: el proxy de Vite (apps/web/vite.config.ts) ya lo quita
  // antes de reenviar al backend — igual que cualquier otro @Controller() de
  // este proyecto (p. ej. InvoicesController vive en /invoices, no
  // /api/invoices). Express 5 (path-to-regexp v6+): el wildcard sin nombre
  // "*" ya no es válido, hace falta "*splat".
  app.getHttpAdapter().getInstance().all('/auth/*splat', toNodeHandler(auth));

  app.use(express.json({ limit: configService.get('JSON_BODY_LIMIT', { infer: true }) }));

  const port = configService.get('PORT', { infer: true });
  await app.listen(port);
}

void bootstrap();
