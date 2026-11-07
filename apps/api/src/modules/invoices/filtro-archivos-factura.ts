import { BadRequestException } from '@nestjs/common';
import { extname } from 'node:path';

/** Some clients send HEIC/HEIF photos as application/octet-stream, so the extension is the fallback signal. */
const EXTENSIONES_HEIC = new Set(['.heic', '.heif']);

export function esArchivoDeFacturaPermitido(nombreOriginal: string, mimeType: string): boolean {
  if (mimeType.startsWith('image/') || mimeType === 'application/pdf') {
    return true;
  }
  return mimeType === 'application/octet-stream' && EXTENSIONES_HEIC.has(extname(nombreOriginal).toLowerCase());
}

export function filtroArchivosFactura(
  _req: unknown,
  archivo: Express.Multer.File,
  callback: (error: Error | null, aceptado: boolean) => void,
): void {
  if (esArchivoDeFacturaPermitido(archivo.originalname, archivo.mimetype)) {
    callback(null, true);
    return;
  }
  callback(
    new BadRequestException(
      `"${archivo.originalname}" no es un tipo de archivo permitido — solo se aceptan imágenes o PDF.`,
    ),
    false,
  );
}
