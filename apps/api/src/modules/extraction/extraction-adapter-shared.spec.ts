import sharp from 'sharp';
import { decodificarImagenAJpeg, MAX_TOKENS_EXTRACCION } from './extraction-adapter-shared';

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
});
