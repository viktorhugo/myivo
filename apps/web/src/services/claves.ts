import type { FiltrosFacturaParams } from './invoices';

/** React Query keys. Prefix-based so one mutation can invalidate a whole family. */
export const claves = {
  facturas: ['facturas'] as const,
  listado: (filtros: FiltrosFacturaParams) => ['facturas', 'listado', filtros] as const,
  detalle: (id: string) => ['facturas', 'detalle', id] as const,
  imagen: (id: string) => ['facturas', 'imagen', id] as const,
  sondeo: (ids: readonly string[]) => ['facturas', 'sondeo', ids] as const,
  duplicadosPendientes: ['facturas', 'duplicados-pendientes'] as const,
  validacionesDian: (facturaId: string) => ['facturas', 'validaciones-dian', facturaId] as const,
  reportes: ['reportes'] as const,
  reporteAnual: (anio: number) => ['reportes', 'anual', anio] as const,
  aniosDisponibles: ['reportes', 'anios-disponibles'] as const,
};
