import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const RAIZ_API = resolve(__dirname, '..');

/** Loads apps/api/.env without overriding variables already set (e.g. by CI). */
export function cargarEntorno(): void {
  config({ path: resolve(RAIZ_API, '.env'), quiet: true });
}

/** Same server and credentials as DATABASE_URL, but a dedicated `<db>_test` database. */
export function urlBaseDeTest(urlOriginal: string): string {
  const url = new URL(urlOriginal);
  const nombre = url.pathname.replace(/^\//, '');
  if (!nombre.endsWith('_test')) {
    url.pathname = `/${nombre}_test`;
  }
  return url.toString();
}

export default async function globalSetup(): Promise<void> {
  cargarEntorno();
  const urlOriginal = process.env.DATABASE_URL;
  if (!urlOriginal) {
    throw new Error('DATABASE_URL is required to run the api tests');
  }
  const urlTest = urlBaseDeTest(urlOriginal);
  const nombreTest = new URL(urlTest).pathname.slice(1);

  const urlMantenimiento = new URL(urlOriginal);
  urlMantenimiento.pathname = '/postgres';
  const mantenimiento = new PrismaClient({
    adapter: new PrismaPg({ connectionString: urlMantenimiento.toString() }),
  });
  try {
    const existentes = await mantenimiento.$queryRaw<{ datname: string }[]>`
      SELECT datname FROM pg_database WHERE datname = ${nombreTest}
    `;
    if (existentes.length === 0) {
      // CREATE DATABASE cannot take bind parameters; the name is derived from DATABASE_URL, not user input.
      await mantenimiento.$executeRawUnsafe(`CREATE DATABASE "${nombreTest.replace(/"/g, '""')}"`);
    }
  } finally {
    await mantenimiento.$disconnect();
  }

  execSync('npx prisma migrate deploy', {
    cwd: RAIZ_API,
    env: { ...process.env, DATABASE_URL: urlTest },
    stdio: 'pipe',
  });
}
