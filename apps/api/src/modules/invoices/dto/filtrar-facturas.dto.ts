import { z } from 'zod';
import { ESTADOS_FACTURA, tipoDocumentoSchema } from '@cufeo/domain';

/** Built from the domain's own state list so this can never drift from it again (the `varias_facturas` filter bug). */
const facturaEstadoSchema = z.enum(ESTADOS_FACTURA);

/**
 * Filtros de `GET /invoices` (FR-022, contracts/api.md) — todos opcionales y
 * combinables. Los montos van en centavos, igual que el resto de la API
 * (`PATCH /invoices/:id/fields`) — la conversión desde pesos es
 * responsabilidad del cliente.
 */
export const filtrarFacturasSchema = z.object({
  fechaDesde: z.coerce.date().optional(),
  fechaHasta: z.coerce.date().optional(),
  comercio: z.string().min(1).optional(),
  montoMin: z.coerce.number().int().optional(),
  montoMax: z.coerce.number().int().optional(),
  tipoDocumento: tipoDocumentoSchema.optional(),
  /** Filtro exacto de moneda (p. ej. "COP") — usado por el reporte anual para reconciliar el Listado con su propio total COP-only (specs/004-reporte-anual-renta/data-model.md). Omitirlo preserva el comportamiento actual (todas las monedas). */
  moneda: z.string().min(1).optional(),
  elegibilidad: z
    .enum(['true', 'false'])
    .transform((valor) => valor === 'true')
    .optional(),
  estado: facturaEstadoSchema.optional(),
});

export type FiltrosFactura = z.infer<typeof filtrarFacturasSchema>;
