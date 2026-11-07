import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { claves } from '../services/claves';
import { obtenerImagenFactura } from '../services/invoices';

/**
 * Object URL for an invoice image fetched through apiFetch (bearer on native).
 * The blob is cached by React Query; each mount owns its own object URL and
 * revokes it on cleanup so blobs are not leaked.
 */
export function useUrlImagenFactura(facturaId: string): string | null {
  const { data: blob } = useQuery({
    queryKey: claves.imagen(facturaId),
    queryFn: ({ signal }) => obtenerImagenFactura(facturaId, signal),
    // The stored original never changes; the web rendition is derived from it.
    staleTime: Infinity,
  });
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return undefined;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  return url;
}
