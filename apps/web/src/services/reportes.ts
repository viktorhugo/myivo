import type { DesgloseMes, ReporteAnual } from '@cufeo/domain';
import { apiBlob, apiJson } from './api';

// Sin campos de fecha — forma idéntica a la del dominio.
export type DesgloseMesDto = DesgloseMes;
export type ReporteAnualDto = ReporteAnual;

/** Resumen del año elegido (FR-001/FR-002/FR-003/FR-004) — nunca falla por "año sin datos", responde en ceros. */
export async function consultarReporteAnual(anio: number, signal?: AbortSignal): Promise<ReporteAnualDto> {
  return apiJson<ReporteAnualDto>(`/reportes/anual?anio=${anio}`, { signal: signal ?? null });
}

/** Año de la factura más antigua capturada — el tope superior del selector (año en curso) se calcula localmente. */
export async function obtenerAnioMasAntiguo(signal?: AbortSignal): Promise<number | null> {
  const { anioMin } = await apiJson<{ anioMin: number | null }>('/reportes/anual/anios-disponibles', {
    signal: signal ?? null,
  });
  return anioMin;
}

export type FormatoExportacion = 'xlsx' | 'pdf';

/** Descarga el reporte del año elegido (US2, FR-010) — el usuario elige el formato en cada exportación, sin default. */
export async function exportarReporteAnual(anio: number, formato: FormatoExportacion): Promise<void> {
  const blob = await apiBlob(`/reportes/anual/exportar?anio=${anio}&formato=${formato}`);
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = `reporte-renta-${anio}.${formato}`;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}
