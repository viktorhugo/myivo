import { filtrarFacturasSchema } from './filtrar-facturas.dto';

describe('filtrarFacturasSchema (filtro estado)', () => {
  it.each([
    'recibida',
    'procesando',
    'extraída',
    'necesita_revisión',
    'fallida',
    'varias_facturas',
  ])('acepta estado=%s', (estado) => {
    const resultado = filtrarFacturasSchema.safeParse({ estado });
    expect(resultado.success).toBe(true);
  });

  it('rechaza un estado inexistente', () => {
    const resultado = filtrarFacturasSchema.safeParse({ estado: 'no_existe' });
    expect(resultado.success).toBe(false);
  });
});
