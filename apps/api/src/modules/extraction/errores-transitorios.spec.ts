import { esErrorTransitorio } from './errores-transitorios';

/**
 * Auditoría F3: antes, cualquier excepción dejaba la factura en `fallida`, así
 * que un 429/529 del proveedor quemaba la factura y obligaba al usuario a
 * apretar "Reintentar" a mano. Distinguir transitorio de permanente es lo que
 * decide si el trabajo vuelve a la cola o si la factura se da por perdida.
 */
describe('esErrorTransitorio (auditoría F3)', () => {
  /** Misma forma que `APIError` de los SDK de Anthropic/OpenAI: lleva `status` numérico. */
  function errorDeApi(status: number): Error {
    return Object.assign(new Error(`API respondió ${status}`), { status });
  }

  it.each([408, 409, 425, 429, 500, 502, 503, 529])('reintenta ante un %i del proveedor', (status) => {
    expect(esErrorTransitorio(errorDeApi(status))).toBe(true);
  });

  it.each([400, 401, 403, 404, 413, 422])('no reintenta ante un %i del proveedor', (status) => {
    expect(esErrorTransitorio(errorDeApi(status))).toBe(false);
  });

  it.each(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE'])(
    'reintenta ante un fallo de red (%s)',
    (code) => {
      expect(esErrorTransitorio(Object.assign(new Error('socket'), { code }))).toBe(true);
    },
  );

  it('reintenta ante un timeout de conexión del SDK, que no trae status', () => {
    const error = Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' });
    expect(esErrorTransitorio(error)).toBe(true);
  });

  it('no reintenta ante un fallo de validación del dominio: la respuesta ya llegó y está mal', () => {
    expect(esErrorTransitorio(new Error('validarExtraccion: totalCentavos debe ser entero'))).toBe(false);
  });

  it('no reintenta ante algo que no es un Error', () => {
    expect(esErrorTransitorio('se rompió')).toBe(false);
  });

  it('mira la causa anidada, porque un SDK puede envolver el fallo de red original', () => {
    const red = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    expect(esErrorTransitorio(new Error('fallo al extraer', { cause: red }))).toBe(true);
  });
});
