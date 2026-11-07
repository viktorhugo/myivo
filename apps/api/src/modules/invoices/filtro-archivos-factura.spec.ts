import { BadRequestException } from '@nestjs/common';
import { esArchivoDeFacturaPermitido, filtroArchivosFactura } from './filtro-archivos-factura';

describe('esArchivoDeFacturaPermitido', () => {
  it.each([
    ['foto.jpg', 'image/jpeg'],
    ['foto.png', 'image/png'],
    ['foto.heic', 'image/heic'],
    ['foto.HEIC', 'application/octet-stream'],
    ['factura.pdf', 'application/pdf'],
  ])('accepts %s (%s)', (nombre, mime) => {
    expect(esArchivoDeFacturaPermitido(nombre, mime)).toBe(true);
  });

  it.each([
    ['notas.txt', 'text/plain'],
    ['script.html', 'text/html'],
    ['algo.bin', 'application/octet-stream'],
    ['hoja.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ])('rejects %s (%s)', (nombre, mime) => {
    expect(esArchivoDeFacturaPermitido(nombre, mime)).toBe(false);
  });
});

describe('filtroArchivosFactura', () => {
  it('passes a clear 400 to Multer for a disallowed file', () => {
    const callback = jest.fn();
    filtroArchivosFactura({}, { originalname: 'notas.txt', mimetype: 'text/plain' } as Express.Multer.File, callback);
    const [error, aceptado] = callback.mock.calls[0] as [unknown, boolean];
    expect(error).toBeInstanceOf(BadRequestException);
    expect(aceptado).toBe(false);
  });

  it('accepts an allowed file', () => {
    const callback = jest.fn();
    filtroArchivosFactura({}, { originalname: 'foto.jpg', mimetype: 'image/jpeg' } as Express.Multer.File, callback);
    expect(callback).toHaveBeenCalledWith(null, true);
  });
});
