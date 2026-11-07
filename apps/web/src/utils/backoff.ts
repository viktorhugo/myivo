export const SONDEO_INTERVALO_INICIAL_MS = 2000;
export const SONDEO_INTERVALO_MAXIMO_MS = 30_000;
const SONDEO_FACTOR = 1.5;

/**
 * Polling interval after `rondasSinCambio` consecutive polls that changed
 * nothing (or failed): starts fast while extraction usually finishes, then
 * backs off so a stuck invoice does not hammer the API.
 */
export function intervaloDeSondeo(rondasSinCambio: number): number {
  const intervalo = SONDEO_INTERVALO_INICIAL_MS * SONDEO_FACTOR ** Math.max(0, rondasSinCambio);
  return Math.min(Math.round(intervalo), SONDEO_INTERVALO_MAXIMO_MS);
}
