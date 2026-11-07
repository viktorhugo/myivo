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
  };
});
