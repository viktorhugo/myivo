import { apiJson, cuerpoJson } from './api';

export interface IdentificacionesDto {
  identificaciones: string[];
}

export async function obtenerIdentificaciones(): Promise<string[]> {
  const { identificaciones } = await apiJson<IdentificacionesDto>('/cuenta/identificaciones');
  return identificaciones;
}

/** Reemplaza la lista completa (US2, FR-007) — efecto inmediato en la próxima factura capturada. */
export async function actualizarIdentificaciones(identificaciones: string[]): Promise<string[]> {
  const resultado = await apiJson<IdentificacionesDto>('/cuenta/identificaciones', {
    method: 'PUT',
    ...cuerpoJson({ identificaciones }),
  });
  return resultado.identificaciones;
}

interface EliminacionCuentaDto {
  eliminacionProgramadaPara: string;
}

/** specs/008-borrado-cuenta, FR-001 a FR-003: la cuenta queda inaccesible al instante al confirmar. */
export async function solicitarEliminacionCuenta(correoConfirmacion: string): Promise<string> {
  const { eliminacionProgramadaPara } = await apiJson<EliminacionCuentaDto>('/cuenta/eliminacion', {
    method: 'POST',
    ...cuerpoJson({ correoConfirmacion }),
  });
  return eliminacionProgramadaPara;
}

/** US2, FR-005 — `null` en una cuenta activa; una fecha si hay una eliminación programada en curso. */
export async function obtenerEstadoEliminacionCuenta(): Promise<string | null> {
  const { eliminacionProgramadaPara } = await apiJson<{ eliminacionProgramadaPara: string | null }>(
    '/cuenta/eliminacion',
  );
  return eliminacionProgramadaPara;
}

/** US2, FR-005 — revierte sin pérdida de datos (D3 en research.md de specs/008-borrado-cuenta). */
export async function cancelarEliminacionCuenta(): Promise<void> {
  await apiJson('/cuenta/eliminacion/cancelar', { method: 'POST' });
}
