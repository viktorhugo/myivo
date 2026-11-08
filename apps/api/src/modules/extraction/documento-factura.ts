import type { DocumentoFactura } from '@cufeo/domain';
import { esPdf, renderizarPrimeraPagina } from './pdf-decoder';

/**
 * Arma el `DocumentoFactura` que viaja al puerto `InvoiceExtractor` desde los
 * bytes leídos del almacenamiento. El dominio declara qué necesitan los
 * consumidores; cómo se rasteriza un PDF es un detalle de infraestructura y
 * se queda acá.
 *
 * La promesa del rasterizado se cachea, no su resultado: así varias llamadas
 * concurrentes (el decodificador de QR y el adaptador de visión corren en
 * paralelo en `ExtractionProcessor`) comparten un único render en vuelo. Si
 * ese render falla, el caché se limpia — un fallo transitorio de `pdfToPng` no
 * debe quedar pegado al documento y arruinar el reintento que la cola hará
 * después (ver errores-transitorios.ts).
 */
export function crearDocumentoFactura(bytes: Buffer): DocumentoFactura {
  const tipo = esPdf(bytes) ? 'pdf' : 'imagen';
  let enVuelo: Promise<Buffer> | null = null;

  return {
    bytes,
    tipo,
    imagen(): Promise<Buffer> {
      if (tipo === 'imagen') {
        return Promise.resolve(bytes);
      }
      enVuelo ??= renderizarPrimeraPagina(bytes).catch((error: unknown) => {
        enVuelo = null;
        throw error;
      });
      return enVuelo;
    },
  };
}
