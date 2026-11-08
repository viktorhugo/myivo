import sharp from 'sharp';
import {
  decodificarImagenAJpeg,
  LADO_MAXIMO_IMAGEN_MODELO,
  MAX_TOKENS_EXTRACCION,
} from './extraction-adapter-shared';

/**
 * Contract test (auditoría S37): los 4 adaptadores de InvoiceExtractor
 * comparten `decodificarImagenAJpeg`/`MAX_TOKENS_EXTRACCION` en vez de cada
 * uno repetir su propia conversión y su propio presupuesto de tokens — esto
 * fija ese contrato compartido. Los adaptadores reales (Claude/OpenAI/
 * Gemini/compatible) no se pueden ejercitar acá sin llamar a un proveedor
 * real; lo que es realmente común entre los 4 es este helper, así que es lo
 * que se prueba.
 */
describe('decodificarImagenAJpeg / MAX_TOKENS_EXTRACCION (contrato compartido de los adaptadores de extracción)', () => {
  it('convierte un formato distinto de JPEG (PNG) a un JPEG válido', async () => {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();

    const jpeg = await decodificarImagenAJpeg(png);

    expect(jpeg.subarray(0, 2).toString('hex')).toBe('ffd8'); // magic bytes de JPEG
    const metadata = await sharp(jpeg).metadata();
    expect(metadata.format).toBe('jpeg');
    expect(metadata.width).toBe(4);
  });

  it('un JPEG de entrada sigue siendo un JPEG válido a la salida (idempotente)', async () => {
    const jpegOriginal = await sharp({
      create: { width: 3, height: 3, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .jpeg()
      .toBuffer();

    const resultado = await decodificarImagenAJpeg(jpegOriginal);

    expect((await sharp(resultado).metadata()).format).toBe('jpeg');
  });

  it('el presupuesto de tokens es el mismo valor que usaban los 4 adaptadores por separado', () => {
    expect(MAX_TOKENS_EXTRACCION).toBe(16384);
  });

  /**
   * Auditoría F2: la foto llegaba al modelo tal como salió de la cámara. Sin
   * `.rotate()`, sharp descarta la orientación EXIF al exportar y una foto
   * vertical de iPhone (orientación 6) le llega acostada; sin `.resize()`,
   * viaja en resolución completa (más tokens, más latencia, y riesgo de pasar
   * el límite de tamaño del proveedor, que terminaría en `fallida`).
   */
  describe('normalización de la imagen que viaja al modelo (auditoría F2)', () => {
    it('aplica la orientación EXIF en vez de descartarla', async () => {
      // Orientación 6 = "rotar 90° al derecho": 40x20 guardado, 20x40 real.
      const acostada = await sharp({
        create: { width: 40, height: 20, channels: 3, background: { r: 5, g: 5, b: 5 } },
      })
        .withMetadata({ orientation: 6 })
        .jpeg()
        .toBuffer();

      const metadata = await sharp(await decodificarImagenAJpeg(acostada)).metadata();

      expect(metadata.width).toBe(20);
      expect(metadata.height).toBe(40);
    });

    it('reduce el lado mayor al máximo que recomienda el proveedor, conservando la proporción', async () => {
      const gigante = await sharp({
        create: { width: 4000, height: 2000, channels: 3, background: { r: 7, g: 7, b: 7 } },
      })
        .jpeg()
        .toBuffer();

      const metadata = await sharp(await decodificarImagenAJpeg(gigante)).metadata();

      expect(metadata.width).toBe(LADO_MAXIMO_IMAGEN_MODELO);
      expect(metadata.height).toBe(LADO_MAXIMO_IMAGEN_MODELO / 2);
    });

    it('no agranda una imagen que ya es más chica que el máximo', async () => {
      const chica = await sharp({
        create: { width: 320, height: 200, channels: 3, background: { r: 9, g: 9, b: 9 } },
      })
        .jpeg()
        .toBuffer();

      const metadata = await sharp(await decodificarImagenAJpeg(chica)).metadata();

      expect(metadata.width).toBe(320);
      expect(metadata.height).toBe(200);
    });
  });
});
