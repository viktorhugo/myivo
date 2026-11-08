import { crearDocumentoFactura } from './documento-factura';
import * as pdfDecoder from './pdf-decoder';

const BYTES_PDF = Buffer.from('%PDF-1.7\nfalso', 'ascii');
const BYTES_IMAGEN = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_RENDERIZADO = Buffer.from('png-renderizado');

describe('crearDocumentoFactura', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('detecta un PDF por sus bytes mágicos', () => {
    expect(crearDocumentoFactura(BYTES_PDF).tipo).toBe('pdf');
  });

  it('trata como imagen cualquier cosa que no sea PDF', () => {
    expect(crearDocumentoFactura(BYTES_IMAGEN).tipo).toBe('imagen');
  });

  it('expone los bytes originales sin tocarlos', () => {
    expect(crearDocumentoFactura(BYTES_PDF).bytes).toBe(BYTES_PDF);
  });

  it('devuelve los propios bytes como imagen cuando no es un PDF', async () => {
    const renderizar = jest.spyOn(pdfDecoder, 'renderizarPrimeraPagina');

    await expect(crearDocumentoFactura(BYTES_IMAGEN).imagen()).resolves.toBe(BYTES_IMAGEN);
    expect(renderizar).not.toHaveBeenCalled();
  });

  it('renderiza la primera página cuando es un PDF', async () => {
    jest.spyOn(pdfDecoder, 'renderizarPrimeraPagina').mockResolvedValue(PNG_RENDERIZADO);

    await expect(crearDocumentoFactura(BYTES_PDF).imagen()).resolves.toBe(PNG_RENDERIZADO);
  });

  it('rasteriza una sola vez aunque se pida la imagen varias veces', async () => {
    const renderizar = jest
      .spyOn(pdfDecoder, 'renderizarPrimeraPagina')
      .mockResolvedValue(PNG_RENDERIZADO);
    const documento = crearDocumentoFactura(BYTES_PDF);

    await Promise.all([documento.imagen(), documento.imagen(), documento.imagen()]);

    expect(renderizar).toHaveBeenCalledTimes(1);
  });

  it('no memoriza un rasterizado que falló, para que un reintento vuelva a intentarlo', async () => {
    const renderizar = jest
      .spyOn(pdfDecoder, 'renderizarPrimeraPagina')
      .mockRejectedValueOnce(new Error('PDF corrupto'))
      .mockResolvedValueOnce(PNG_RENDERIZADO);
    const documento = crearDocumentoFactura(BYTES_PDF);

    await expect(documento.imagen()).rejects.toThrow('PDF corrupto');
    await expect(documento.imagen()).resolves.toBe(PNG_RENDERIZADO);
    expect(renderizar).toHaveBeenCalledTimes(2);
  });
});
