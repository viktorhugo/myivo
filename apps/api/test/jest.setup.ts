import { cargarEntorno, urlBaseDeTest } from './global-setup';

/**
 * Runs before ConfigModule reads `.env`; dotenv never overrides a variable
 * already present in `process.env`, so these values win.
 */
cargarEntorno();

// Tests run against `<db>_test` (created and migrated by global-setup.ts) so
// they never write rows into the development database.
if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = urlBaseDeTest(process.env.DATABASE_URL);
}

// Better Auth marks the session cookie `Secure` when BETTER_AUTH_URL is https;
// supertest talks plain HTTP to the in-process app and would never send it back.
process.env.BETTER_AUTH_URL = 'http://localhost:3000';

// In-memory email transport (see NotificacionesModule): no real Resend calls from tests.
process.env.EMAIL_TRANSPORTE = 'memoria';

