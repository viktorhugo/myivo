import { decodificarImagen } from './image-decoder';

/**
 * Generoso a propósito, el mismo valor en los 4 adaptadores: el "thinking"
 * adaptativo de un modelo puede consumir varios miles de tokens antes de
 * escribir la respuesta (verificado con Claude: hasta ~7700 en una sola
 * llamada), y una factura real puede tener muchos ítems. El presupuesto
 * generoso es gratis si no se usa.
 */
export const MAX_TOKENS_EXTRACCION = 16384;

/**
 * Normaliza cualquier formato de entrada soportado (jpg/png/webp/heic) a
 * JPEG, el formato que todos los adaptadores mandan al proveedor — el
 * archivo original en disco nunca se toca (constitution Principio I), esto
 * es solo el buffer en memoria que viaja hacia el proveedor.
 */
export async function decodificarImagenAJpeg(imagen: Buffer): Promise<Buffer> {
  return (await decodificarImagen(imagen)).jpeg().toBuffer();
}
