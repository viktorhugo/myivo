/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/** Build mode used by `pnpm build:native` (Capacitor). */
const MODO_NATIVO = 'native';

export default defineConfig(({ mode }) => {
  if (mode === MODO_NATIVO) {
    // The native bundle is served from capacitor://localhost, so a relative
    // `/api` would silently point nowhere; fail the build instead.
    const { VITE_API_BASE_URL: urlApi = '' } = loadEnv(mode, process.cwd(), 'VITE_');
    if (!/^https?:\/\/[^/]+/.test(urlApi)) {
      throw new Error(
        `build:native requires an absolute VITE_API_BASE_URL (http/https), got "${urlApi}". See apps/web/README.md.`,
      );
    }
  }

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
      },
    },
    test: {
      // Default 'node', not 'jsdom': in this workspace jsdom@31 pulls
      // undici@8.12.4, whose decompress interceptor calls
      // node:zlib#createZstdDecompress — missing on Node 22.13.1 here, so
      // merely loading jsdom throws. Pure-function tests never touch the
      // DOM; a future component test can opt into jsdom per file with a
      // `// @vitest-environment jsdom` docblock once the dependency is
      // fixed (downgrade jsdom, or upgrade Node — both change the shared
      // lockfile, out of this unit's bounded surface).
      environment: 'node',
      setupFiles: ['./src/test-setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
