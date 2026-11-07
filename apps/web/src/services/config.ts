/**
 * Relative `/api` only works on web (Vite/Caddy proxy). Native builds must
 * bake an absolute `VITE_API_BASE_URL` — `build:native` enforces it
 * (vite.config.ts), see apps/web/.env.example.
 */
export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? '/api';
