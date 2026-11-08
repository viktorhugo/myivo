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
      // `normalize()` estira el rango de luminancia a 0-255 antes de que jsQR
      // mire los píxeles. Sin esto, una tirilla térmica desvaída o una foto
      // mal iluminada no se lee: jsQR binariza con un umbral y un QR
      // aplastado en el gris medio le queda plano.
      //
      // Medido sobre 28 variantes degradadas del mismo QR DIAN (rotación,
      // perspectiva, ruido, sombra, escala, JPEG malo): 25/28 sin normalizar,
      // 27/28 con esto. Los decodificadores de OpenCV y zxing-cpp dieron
      // 28/28 y 26/28 en el mismo corpus — un caso de diferencia, que no
      // justifica mantener un segundo lector de QR en otro lenguaje.
      // Ninguno de los tres devolvió nunca un texto incorrecto.
      //
      // Va acá y no en `decodificarImagenAJpeg`: ese alimenta a los modelos
      // de visión, que leen bien una imagen de bajo contraste y a los que
      // normalizar les cambiaría lo que ven sin que nadie lo haya pedido.
      .normalize()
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
