// Tipos valor puros (sin Date) — mismo origen de verdad que el backend, cero
// costo de tipado: a diferencia de Factura/CorreccionManual/ValidacionDian
// (que sí viajan como string por la red y por eso se redeclaran más abajo
// con sus propios *Dto), estos no tienen campos de fecha que mapear.
import type {
  FacturaEstado,
  MedioPago,
  CufeOrigen,
  TipoDocumento,
  CampoConConfianza,
  ResultadoValidacionDian,
  MetodoDeteccionDuplicado,
  ItemFactura,
} from '@cufeo/domain';
import { apiBlob, apiJson, cuerpoJson } from './api';
export type { FacturaEstado, MedioPago, CufeOrigen, TipoDocumento, CampoConConfianza, ResultadoValidacionDian, MetodoDeteccionDuplicado };

export interface UltimaValidacionDianDto {
  resultado: ResultadoValidacionDian;
  creadaEn: string;
}

export interface ArchivoDerivadoDto {
  ruta: string;
  tipoTransformacion: string;
  creadoEn: string;
}

export interface IvaTarifaDto {
  tarifa: number;
  valorCentavos: number;
}

export type ConfianzaCamposDto = Partial<Record<CampoConConfianza, number>>;

export interface FacturaDto {
  id: string;
  estado: FacturaEstado;
  rutaImagenOriginal: string;
  derivados: ArchivoDerivadoDto[];

  comercioNombre: string | null;
  comercioNIT: string | null;
  fechaHoraCompra: string | null;
  moneda: string;
  subtotalCentavos: number | null;
  ivaPorTarifa: IvaTarifaDto[];
  impuestoConsumoCentavos: number | null;
  propinaCentavos: number | null;
  totalCentavos: number | null;
  medioPago: MedioPago | null;
  adquirienteNombre: string | null;
  adquirienteIdentificacion: string | null;
  cufe: string | null;
  cufeOrigen: CufeOrigen | null;
  confianzaCampos: ConfianzaCamposDto;

  tipoDocumento: TipoDocumento | null;
  elegibilidadTributaria: boolean | null;
  elegibilidadMotivo: string | null;

  creadaEn: string;
  actualizadaEn: string;
  eliminadaEn: string | null;

  /** `null` si nunca se validó contra la DIAN — solo presente en GET /invoices (listado), no en el detalle. */
  ultimaValidacionDian?: UltimaValidacionDianDto | null;
}

// Sin campos de fecha — a diferencia de Factura/CorreccionManual, la forma
// que viaja por la red es idéntica a la entidad de dominio.
export type ItemFacturaDto = ItemFactura;

export interface CorreccionManualDto {
  id: string;
  facturaId: string;
  campo: string;
  valorExtraidoOriginal: string;
  valorCorregido: string;
  corregidoEn: string;
}

export interface FacturaDetalleDto extends FacturaDto {
  items: ItemFacturaDto[];
  correcciones: CorreccionManualDto[];
}

export async function subirFacturas(archivos: File[]): Promise<FacturaDto[]> {
  const formData = new FormData();
  for (const archivo of archivos) {
    formData.append('files', archivo);
  }
  return apiJson<FacturaDto[]>('/invoices', { method: 'POST', body: formData });
}

export interface FiltrosFacturaParams {
  fechaDesde?: string;
  fechaHasta?: string;
  comercio?: string;
  /** Pesos, no centavos — se convierte antes de mandarlo (la API sí trabaja en centavos). */
  montoMinPesos?: number;
  montoMaxPesos?: number;
  tipoDocumento?: TipoDocumento;
  elegibilidad?: boolean;
  estado?: FacturaEstado;
  /** Filtro exacto (p. ej. "COP") — usado por el reporte anual para reconciliar el Listado con su propio total COP-only. */
  moneda?: string;
}

export interface ResultadoListadoDto {
  items: FacturaDto[];
  conteo: number;
  /** Centavos — solo incluye documentos en COP (FR-027). */
  sumaTotal: number;
}

/**
 * `signal` opcional: permite cancelar una búsqueda anterior que quedó en
 * vuelo cuando el usuario cambia el filtro de nuevo antes de que responda
 * (Listado.tsx auto-aplica en cada cambio) — evita que una respuesta vieja
 * y lenta sobrescriba el resultado de un filtro más reciente.
 */
export async function listarFacturas(
  filtros: FiltrosFacturaParams,
  signal?: AbortSignal,
): Promise<ResultadoListadoDto> {
  const params = new URLSearchParams();
  if (filtros.fechaDesde) params.set('fechaDesde', filtros.fechaDesde);
  if (filtros.fechaHasta) params.set('fechaHasta', filtros.fechaHasta);
  if (filtros.comercio) params.set('comercio', filtros.comercio);
  if (filtros.montoMinPesos !== undefined) {
    params.set('montoMin', String(Math.round(filtros.montoMinPesos * 100)));
  }
  if (filtros.montoMaxPesos !== undefined) {
    params.set('montoMax', String(Math.round(filtros.montoMaxPesos * 100)));
  }
  if (filtros.tipoDocumento) params.set('tipoDocumento', filtros.tipoDocumento);
  if (filtros.elegibilidad !== undefined) params.set('elegibilidad', String(filtros.elegibilidad));
  if (filtros.estado) params.set('estado', filtros.estado);
  if (filtros.moneda) params.set('moneda', filtros.moneda);

  return apiJson<ResultadoListadoDto>(`/invoices?${params.toString()}`, { signal: signal ?? null });
}

export async function obtenerFactura(id: string, signal?: AbortSignal): Promise<FacturaDetalleDto> {
  return apiJson<FacturaDetalleDto>(`/invoices/${id}`, { signal: signal ?? null });
}

/**
 * Rendición apta para navegador (sin `variant=web` el endpoint devuelve el
 * original, HEIC en fotos de iPhone). Se pide como blob vía apiFetch — un
 * `<img src>` directo no llevaría el token bearer en nativo.
 */
export async function obtenerImagenFactura(id: string, signal?: AbortSignal): Promise<Blob> {
  return apiBlob(`/invoices/${id}/image?variant=web`, { signal: signal ?? null });
}

export async function corregirCampoFactura(
  id: string,
  campo: string,
  valorCorregido: string,
): Promise<FacturaDetalleDto> {
  return apiJson<FacturaDetalleDto>(`/invoices/${id}/fields`, {
    method: 'PATCH',
    ...cuerpoJson({ campo, valorCorregido }),
  });
}

/** Soft-delete (FR-009/FR-029) — nunca usa el verbo HTTP DELETE (contracts/api.md). */
export async function eliminarFactura(id: string): Promise<FacturaDto> {
  return apiJson<FacturaDto>(`/invoices/${id}/delete`, { method: 'POST' });
}

export async function reprocesarFactura(id: string): Promise<FacturaDto> {
  return apiJson<FacturaDto>(`/invoices/${id}/reprocess`, { method: 'POST' });
}

export interface MarcaPendienteDto {
  id: string;
  metodoDeteccion: MetodoDeteccionDuplicado;
  facturaOriginal: FacturaDto;
  facturaCandidata: FacturaDto;
  creadaEn: string;
}

export async function obtenerDuplicadosPendientes(): Promise<MarcaPendienteDto[]> {
  return apiJson<MarcaPendienteDto[]>('/invoices/duplicates/pending');
}

export async function resolverDuplicado(
  marcaId: string,
  resolucion: 'duplicado' | 'distinto',
): Promise<void> {
  await apiJson(`/invoices/duplicates/${marcaId}/resolve`, { method: 'POST', ...cuerpoJson({ resolucion }) });
}
