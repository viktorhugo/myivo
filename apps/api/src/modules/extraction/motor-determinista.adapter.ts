import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DocumentoFactura, ExtractedInvoiceData, InvoiceExtractor } from '@cufeo/domain';
import type { Env } from '../../config/env.schema';
import { decodificarQrDeFactura } from './cufe-decoder';

/**
 * Tope por intento contra el servicio de extracción. Mucho más corto que el
 * de un proveedor de LLM (`TIMEOUT_PROVEEDOR_MS`, 2 minutos) porque acá no
 * hay un modelo remoto esperando: la medición de T7 dio 3.8 s para una foto
 * de 12 MP y 4.8 s dentro del contenedor, así que 30 s ya es margen amplio
 * sobre el peor caso conocido. Un intento que pasa de eso no está lento, está
 * colgado, y la cola lo reintenta mejor que esperarlo.
 */
const TIMEOUT_EXTRACTOR_MS = 30_000;

/**
 * Error con `status`, que es la forma que `esErrorTransitorio` sabe leer. La
 * clasificación NO se duplica acá: este adaptador solo se asegura de que el
 * código HTTP del servicio llegue intacto al clasificador, que decide si la
 * cola reintenta.
 */
class ErrorDelExtractor extends Error {
  constructor(
    readonly status: number,
    detalle: string,
  ) {
    super(`El servicio de extracción respondió ${status}: ${detalle}`);
    this.name = 'ErrorDelExtractor';
  }
}

/**
 * Motor `deterministic`: delega la lectura a `apps/extractor`, el servicio
 * que resuelve la factura sin modelo de lenguaje (QR DIAN, capa de texto del
 * PDF, y OCR local como último recurso).
 *
 * El QR lo decodifica ESTE lado, no el servicio. `decodificarQrDeFactura` ya
 * existe, está probado y es la única implementación de lectura de QR del
 * proyecto; duplicarla en Python habría significado mantener dos lectores en
 * dos lenguajes para ganar un caso de 28 en la medición (ver L14 del
 * documento de la feature). El payload viaja ya interpretado, con los nombres
 * del dominio, así que el servicio no remapea nada.
 *
 * Lo que devuelve va derecho al orquestador sin tocarse: `ExtractionProcessor`
 * siempre vuelve a validar con `validarExtraccion()` sin importar el
 * adaptador (constitution Principio III). Este adaptador no es la validación.
 */
@Injectable()
export class DeterministicInvoiceExtractorAdapter implements InvoiceExtractor {
  private readonly urlBase: string;

  constructor(configService: ConfigService<Env, true>) {
    const url = configService.get('EXTRACTOR_URL', { infer: true });
    if (!url) {
      // `REQUISITOS_POR_MOTOR.deterministic` en env.schema.ts ya lo exige al
      // arranque, así que esto no debería pasar en producción. Está porque el
      // tipo es opcional —la variable solo la necesita ESTE motor— y una
      // aserción de no-nulo convertiría un error de configuración claro en un
      // `fetch("undefined/extract")` que falla en la primera factura.
      throw new Error(
        'EXTRACTOR_URL no está configurada, y EXTRACTION_ENGINE="deterministic" la necesita',
      );
    }
    this.urlBase = url.replace(/\/+$/, '');
  }

  async extract(documento: DocumentoFactura): Promise<ExtractedInvoiceData> {
    const qr = await decodificarQrDeFactura(documento);

    const respuesta = await fetch(`${this.urlBase}/extract`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_EXTRACTOR_MS),
      body: JSON.stringify({
        document: {
          contentBase64: documento.bytes.toString('base64'),
          type: documento.tipo,
        },
        // Omitido y no `null` cuando no hay QR legible: el servicio rechaza
        // claves desconocidas en los niveles externos del cuerpo y trata la
        // ausencia como "no se encontró QR", que es justo lo que pasó.
        ...(qr ? { qrPayload: qr.payload } : {}),
      }),
    });

    if (!respuesta.ok) {
      throw new ErrorDelExtractor(respuesta.status, await this.detalleDe(respuesta));
    }

    return (await respuesta.json()) as ExtractedInvoiceData;
  }

  /** El cuerpo de error de FastAPI trae `detail`; si no se puede leer, no se pierde el código. */
  private async detalleDe(respuesta: Response): Promise<string> {
    try {
      const cuerpo = (await respuesta.json()) as { detail?: unknown };
      return typeof cuerpo.detail === 'string' ? cuerpo.detail : JSON.stringify(cuerpo);
    } catch {
      return 'sin cuerpo legible';
    }
  }
}
