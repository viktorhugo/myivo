/**
 * Auditoría F3 — decide si vale la pena reintentar una extracción.
 *
 * Antes, `ExtractionProcessor` atrapaba cualquier excepción y dejaba la
 * factura en `fallida`: el `retryLimit` de pg-boss solo cubría que el proceso
 * se muriera, nunca un 429/529 del proveedor. Un pico de tráfico del
 * proveedor quemaba la factura y obligaba al usuario a apretar "Reintentar".
 *
 * Transitorio = el intento no llegó a una respuesta útil y otro intento
 * idéntico puede salir bien (rate limit, sobrecarga, corte de red).
 * Permanente = la respuesta llegó y está mal, o el insumo está mal — repetir
 * el mismo pedido daría exactamente el mismo resultado (validación del
 * dominio, archivo ilegible, credencial inválida).
 *
 * No se acopla al SDK de cada proveedor: los 4 adaptadores usan SDK distintos,
 * pero los de Anthropic y OpenAI exponen `status` numérico en su `APIError`, y
 * cualquier fallo de red de Node trae `code`. Se mira la forma, no la clase.
 */

/** Rate limit, sobrecarga y errores de servidor — el proveedor pide (explícita o implícitamente) que se reintente. */
const ESTADOS_TRANSITORIOS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 507, 508, 529]);

/** Fallos de socket/DNS de Node: nunca llegaron a tocar la API del proveedor. */
const CODIGOS_DE_RED_TRANSITORIOS = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** `APIConnectionError`/`APIConnectionTimeoutError` de los SDK estilo Stainless no traen `status`. */
const NOMBRES_TRANSITORIOS = new Set(['APIConnectionError', 'APIConnectionTimeoutError', 'TimeoutError', 'AbortError']);

export function esErrorTransitorio(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const { status } = error as { status?: unknown };
  if (typeof status === 'number') {
    return ESTADOS_TRANSITORIOS.has(status);
  }

  const { code } = error as { code?: unknown };
  if (typeof code === 'string' && CODIGOS_DE_RED_TRANSITORIOS.has(code)) {
    return true;
  }

  if (NOMBRES_TRANSITORIOS.has(error.name)) {
    return true;
  }

  // Un SDK puede envolver el fallo de red original en su propio Error.
  return error.cause !== undefined && esErrorTransitorio(error.cause);
}
