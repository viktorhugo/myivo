import type { DocumentoFactura } from '@cufeo/domain';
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
 * Lado mayor máximo de la imagen que viaja al proveedor. 1568 px es el valor
 * que Anthropic recomienda: por encima de eso la API redimensiona del lado
 * del servidor igual, así que mandar más solo paga más bytes de subida sin
 * mejorar la lectura. Los otros proveedores de visión tienen límites del
 * mismo orden, así que un único valor sirve para los 4 adaptadores.
 */
export const LADO_MAXIMO_IMAGEN_MODELO = 1568;

/**
 * Timeout explícito por intento contra el proveedor (auditoría F4). Sin esto
 * rige el default del SDK (10 minutos en el de Anthropic), que era MAYOR que
 * el `expireInSeconds` del trabajo en la cola: pg-boss daba el trabajo por
 * colgado y encolaba un duplicado mientras la llamada original seguía
 * esperando. Fijarlo acá hace que los dos límites se decidan juntos — la
 * expiración del trabajo se calcula a partir de este valor
 * (ver extraction-queue.service.ts).
 */
export const TIMEOUT_PROVEEDOR_MS = 120_000;

/**
 * Normaliza cualquier formato de entrada soportado (jpg/png/webp/heic) a
 * JPEG, el formato que todos los adaptadores mandan al proveedor — el
 * archivo original en disco nunca se toca (constitution Principio I), esto
 * es solo el buffer en memoria que viaja hacia el proveedor.
 *
 * `.rotate()` sin argumentos aplica la orientación EXIF: sharp la descarta al
 * exportar, así que sin esto una foto vertical de iPhone (orientación 6) le
 * llega acostada al modelo. `.resize()` acota el lado mayor (ver constante
 * arriba) — `withoutEnlargement` deja intacta una imagen que ya es más chica.
 */
/**
 * Único camino de los 4 adaptadores de visión desde el documento recibido
 * hasta el JPEG que viaja al proveedor. Que el origen haya sido un PDF o una
 * foto es irrelevante para ellos: `DocumentoFactura.imagen()` ya resuelve eso
 * (y rasteriza a lo sumo una vez, ver documento-factura.ts). Antes de existir
 * el puerto con el documento completo, el rasterizado del PDF lo hacía
 * `ExtractionProcessor` antes de llamar al adaptador — que es exactamente lo
 * que impedía que una implementación sin modelo de visión leyera la capa de
 * texto del PDF.
 */
export async function prepararJpegParaModelo(documento: DocumentoFactura): Promise<Buffer> {
  return decodificarImagenAJpeg(await documento.imagen());
}

export async function decodificarImagenAJpeg(imagen: Buffer): Promise<Buffer> {
  return (await decodificarImagen(imagen))
    .rotate()
    .resize({
      width: LADO_MAXIMO_IMAGEN_MODELO,
      height: LADO_MAXIMO_IMAGEN_MODELO,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg()
    .toBuffer();
}
