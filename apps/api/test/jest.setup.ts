/**
 * Corre antes de que ConfigModule (dotenv) lea `.env` — dotenv nunca
 * sobrescribe una variable que ya existe en `process.env`, así que esto fija
 * el valor sin importar qué tenga `.env` localmente.
 *
 * Por qué hace falta: Better Auth marca la cookie de sesión `Secure` cuando
 * `BETTER_AUTH_URL` resuelve a `https://` (cookies/index.mjs) — correcto
 * contra un dominio real, pero los e2e de supertest hablan con la app
 * in-process sobre HTTP plano: un cliente nunca reenvía una cookie `Secure`
 * sobre HTTP, así que cada ruta protegida quedaría devolviendo 403 después
 * del login si `.env` apunta a un túnel/dominio real (p. ej. para probar la
 * app empaquetada de specs/009 contra un dispositivo). `http://localhost:3000`
 * es el default documentado para dev en contracts/env-vars.md.
 */
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
