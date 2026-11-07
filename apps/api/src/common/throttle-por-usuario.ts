/**
 * Uploads and reprocessing each trigger paid extraction calls, so they are
 * limited per account rather than per IP (several users can share one IP).
 */
export const LIMITE_SUBIDAS_POR_USUARIO = { ttl: 60_000, limit: 20 };

/** SessionUsuarioGuard runs first and sets `usuarioId`; the IP is only a fallback. */
export function rastreadorPorUsuario(req: Record<string, unknown>): string {
  const usuarioId = req.usuarioId;
  if (typeof usuarioId === 'string' && usuarioId.length > 0) {
    return `usuario:${usuarioId}`;
  }
  return `ip:${String(req.ip ?? 'desconocida')}`;
}
