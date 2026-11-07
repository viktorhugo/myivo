import type { ConfianzaCamposDto } from '../../services/invoices';

export interface DefinicionCampo {
  /** Nombre usado en `PATCH /invoices/:id/fields` (puede diferir del interno, p. ej. "total" vs "totalCentavos"). */
  campoPublico: string;
  campoConfianza?: keyof ConfianzaCamposDto;
  etiqueta: string;
  valorMostrado: string;
  valorEdicion: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'medioPago' | 'tipoDocumento';
}
