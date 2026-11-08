import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crearDocumentoFactura } from './documento-factura';
import { decodificarQrDeFactura } from './cufe-decoder';

const CUFE = 'e5bac48e354bc907bccff0ea7d45fbf784f0a8e7243b58337361e1fbd430489d';

/**
 * El fixture es un QR DIAN real aplastado a un rango de gris de 111-188, que
 * es lo que produce una foto de una tirilla térmica desvaída o mal iluminada.
 *
 * Mide una mejora concreta: antes de normalizar el contraste, jsQR no veía
 * este QR. Se comparó jsQR contra los decodificadores de OpenCV y zxing-cpp
 * sobre 28 variantes degradadas (rotación, perspectiva, ruido, sombra, escala,
 * JPEG malo) y el único hueco real de jsQR era justamente el bajo contraste:
 * 25/28 sin normalizar, 27/28 con `normalize()`, contra 28/28 de OpenCV. Esa
 * única diferencia no justificaba mantener un segundo lector de QR en otro
 * lenguaje.
 */
function leerFixture(nombre: string): Buffer {
  return readFileSync(resolve(__dirname, '..', '..', '..', 'test', 'fixtures', nombre));
}

describe('decodificarQrDeFactura', () => {
  it('lee un QR de bajo contraste, no solo uno limpio', async () => {
    const documento = crearDocumentoFactura(leerFixture('qr-bajo-contraste.png'));

    const qr = await decodificarQrDeFactura(documento);

    expect(qr).not.toBeNull();
    expect(qr?.payload.cufe).toBe(CUFE);
    expect(qr?.payload.campos.NitFac).toBe('900123456');
    expect(qr?.payload.campos.ValTolFac).toBe('1785000.00');
  });

  it('devuelve null cuando el archivo no es una imagen decodificable', async () => {
    const documento = crearDocumentoFactura(Buffer.from('esto no es una imagen'));

    await expect(decodificarQrDeFactura(documento)).resolves.toBeNull();
  });

  it('devuelve null cuando la imagen no tiene ningún QR', async () => {
    // Un PNG gris uniforme: decodifica como imagen, no contiene QR.
    const documento = crearDocumentoFactura(leerFixture('sin-qr.png'));

    await expect(decodificarQrDeFactura(documento)).resolves.toBeNull();
  });
});
