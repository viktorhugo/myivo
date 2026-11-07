import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { claves } from '../services/claves';
import { obtenerFactura, type FacturaDto } from '../services/invoices';
import { intervaloDeSondeo } from '../utils/backoff';

interface ResultadoSondeo {
  actualizadas: FacturaDto[];
  fallidas: number;
}

async function sondear(ids: readonly string[], signal: AbortSignal): Promise<ResultadoSondeo> {
  const resultados = await Promise.allSettled(ids.map((id) => obtenerFactura(id, signal)));
  const actualizadas: FacturaDto[] = [];
  let fallidas = 0;
  let primerError: unknown = null;
  for (const resultado of resultados) {
    if (resultado.status === 'fulfilled') {
      actualizadas.push(resultado.value);
    } else {
      fallidas += 1;
      primerError ??= resultado.reason;
    }
  }
  if (ids.length > 0 && actualizadas.length === 0) {
    throw primerError instanceof Error ? primerError : new Error('No se pudo actualizar el estado de las facturas');
  }
  return { actualizadas, fallidas };
}

/**
 * Polls the still-processing invoices. React Query pauses it while the page
 * is hidden or the device is offline and aborts the in-flight request on
 * unmount; the interval backs off while nothing changes.
 */
export function useSondeoFacturas(idsPendientes: readonly string[]) {
  const rondasSinCambio = useRef(0);
  const ultimaFirma = useRef('');

  const consulta = useQuery({
    queryKey: claves.sondeo(idsPendientes),
    queryFn: ({ signal }) => sondear(idsPendientes, signal),
    enabled: idsPendientes.length > 0,
    refetchInterval: () => intervaloDeSondeo(rondasSinCambio.current),
    staleTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (consulta.data) {
      const firma = consulta.data.actualizadas.map((f) => `${f.id}:${f.estado}`).join('|');
      rondasSinCambio.current = firma === ultimaFirma.current ? rondasSinCambio.current + 1 : 0;
      ultimaFirma.current = firma;
    }
  }, [consulta.data]);

  useEffect(() => {
    if (consulta.errorUpdateCount > 0) {
      rondasSinCambio.current += 1;
    }
  }, [consulta.errorUpdateCount]);

  return consulta;
}
