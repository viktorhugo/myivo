import jsQR from 'jsqr';
import { parsearPayloadQrDian, type DocumentoFactura, type PayloadQrDian } from '@cufeo/domain';
import { decodificarImagen } from './image-decoder';

export interface QrDecodificado {
  /** Texto del QR tal como venía, antes de interpretarlo. */
  texto: string;
  payload: PayloadQrDian;
}

/**
 * Lee el código QR de una factura electrónica y lo interpreta según el Anexo
 * Técnico de la DIAN (`parsearPayloadQrDian`, en el dominio).
 * Determinístico y ejecutado independiente de cualquier llamada a un LLM —
 * nunca vía OCR o modelo de lenguaje (constitution Principio III, research.md
 * § 4). `null` cubre tanto "no hay QR" (tiquete POS — flujo normal) como "QR
 * ilegible"; en ambos casos el llamador decide si intenta el respaldo de
 * FR-008.
 *
 * Devuelve el payload COMPLETO, no solo el CUFE: ese QR puede traer el número
 * de factura, la fecha, el NIT del emisor, el documento del adquiriente y los
 * valores — datos exactos que antes se descartaban acá y que el modelo volvía
 * a adivinar de la imagen teniéndolos al lado.
 */
export async function decodificarQrDeFactura(
  documento: DocumentoFactura,
): Promise<QrDecodificado | null> {
  let pixeles: { data: Buffer; info: { width: number; height: number } };
  try {
    const imagen = await documento.imagen();
    pixeles = await (await decodificarImagen(imagen))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }

  const resultado = jsQR(new Uint8ClampedArray(pixeles.data), pixeles.info.width, pixeles.info.height);
  if (!resultado) {
    return null;
  }

  return { texto: resultado.data, payload: parsearPayloadQrDian(resultado.data) };
}
