import type { Factura } from '@cufeo/domain';
import type { TableCell } from 'pdfmake/interfaces';
import { construirFilasFacturas } from './reporte-pdf.service';
import type { FacturaConValidacion } from '../invoices/factura.repository';

/** `noUncheckedIndexedAccess` marca cada elemento como posiblemente `undefined` — esto confirma que hay una sola fila antes de indexarla. */
function unicaFila(filas: TableCell[][]): TableCell[] {
  expect(filas).toHaveLength(1);
  return filas[0] as TableCell[];
}

function facturaDePrueba(overrides: Partial<FacturaConValidacion>): FacturaConValidacion {
  const base: Factura = {
    id: 'factura-1',
    estado: 'extraída',
    rutaImagenOriginal: 'test/factura-1.jpg',
    derivados: [],
    comercioNombre: 'Comercio de prueba',
    comercioNIT: null,
    fechaHoraCompra: new Date('2026-03-01'),
    moneda: 'COP',
    subtotalCentavos: null,
    ivaPorTarifa: [],
    impuestoConsumoCentavos: null,
    propinaCentavos: null,
    totalCentavos: 100_000,
    medioPago: null,
    adquirienteNombre: null,
    adquirienteIdentificacion: null,
    cufe: null,
    cufeOrigen: null,
    confianzaCampos: {},
    tipoDocumento: 'factura_electronica',
    elegibilidadTributaria: true,
    elegibilidadMotivo: null,
    creadaEn: new Date('2026-03-01'),
    actualizadaEn: new Date('2026-03-01'),
    eliminadaEn: null,
  };
  return { ...base, ultimaValidacionDian: null, ...overrides };
}

describe('construirFilasFacturas (tasks.md 004 T014 — columna Moneda propia, igual que el Excel)', () => {
  it('pone la moneda en su propia columna, sin sufijo en Monto', () => {
    const fila = unicaFila(construirFilasFacturas([facturaDePrueba({ totalCentavos: 100_000, moneda: 'COP' })]));
    expect(fila[2]).toEqual({ text: '1.000', alignment: 'right' });
    expect(fila[3]).toBe('COP');
  });

  it('usa 2 decimales para monedas distintas de COP, igual sin sufijo en Monto', () => {
    const fila = unicaFila(construirFilasFacturas([facturaDePrueba({ totalCentavos: 10_050, moneda: 'USD' })]));
    expect(fila[2]).toEqual({ text: '100,50', alignment: 'right' });
    expect(fila[3]).toBe('USD');
  });

  it('marca Validado DIAN como Sí/No según ultimaValidacionDian', () => {
    const sinValidar = unicaFila(construirFilasFacturas([facturaDePrueba({ ultimaValidacionDian: null })]));
    const conValidar = unicaFila(
      construirFilasFacturas([facturaDePrueba({ ultimaValidacionDian: { resultado: 'valido_vigente', creadaEn: new Date() } })]),
    );
    expect(sinValidar[5]).toBe('No');
    expect(conValidar[5]).toBe('Sí');
  });
});
