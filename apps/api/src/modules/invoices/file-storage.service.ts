import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import type { Env } from '../../config/env.schema';

/**
 * Storage port (audit S23): a key returned by `guardar*` is an opaque handle
 * — relative today, so `IMAGE_STORAGE_PATH` can move or the volume can be
 * swapped without rewriting every stored row. A future S3/R2 adapter only
 * needs to implement this same shape; callers never build or parse a path.
 */
export interface AlmacenamientoArchivos {
  guardarOriginal(nombreOriginal: string, contenido: Buffer): Promise<string>;
  guardarOriginalDesdeArchivo(nombreOriginal: string, rutaTemporal: string): Promise<string>;
  guardarDerivado(claveOriginal: string, tipoTransformacion: string, contenido: Buffer, extension: string): Promise<string>;
  existe(clave: string): Promise<boolean>;
  leer(clave: string): Promise<Buffer>;
  borrarArchivo(clave: string): Promise<void>;
}

@Injectable()
export class FileStorageService implements AlmacenamientoArchivos {
  private readonly basePath: string;

  constructor(private readonly configService: ConfigService<Env, true>) {
    this.basePath = resolve(this.configService.get('IMAGE_STORAGE_PATH', { infer: true }));
  }

  /**
   * Resolves a stored key to the real filesystem path. A key is relative
   * (new rows, since this fix) or, for rows written before it, an absolute
   * path already pointing at the right file — both must keep working without
   * rewriting any existing `Factura.rutaImagenOriginal`/`derivados.ruta`.
   */
  private resolverRuta(clave: string): string {
    return isAbsolute(clave) ? clave : join(this.basePath, clave);
  }

  /**
   * Guarda el archivo con un nombre único (UUID) — nunca sobrescribe un
   * original existente (constitution Principio I, FR-005). `wx` hace que la
   * escritura falle si, por cualquier motivo, el archivo ya existiera.
   */
  async guardarOriginal(nombreOriginal: string, contenido: Buffer): Promise<string> {
    await mkdir(this.basePath, { recursive: true });
    const extension = extname(nombreOriginal) || '.jpg';
    const claveRelativa = `${randomUUID()}${extension}`;
    await writeFile(this.resolverRuta(claveRelativa), contenido, { flag: 'wx' });
    return claveRelativa;
  }

  /**
   * Same never-overwrite guarantee as `guardarOriginal`, for an upload Multer
   * already wrote to a temp file. Copy instead of rename: the temp dir may be
   * on another filesystem than the storage volume.
   */
  async guardarOriginalDesdeArchivo(nombreOriginal: string, rutaTemporal: string): Promise<string> {
    await mkdir(this.basePath, { recursive: true });
    const extension = extname(nombreOriginal) || '.jpg';
    const claveRelativa = `${randomUUID()}${extension}`;
    await copyFile(rutaTemporal, this.resolverRuta(claveRelativa), constants.COPYFILE_EXCL);
    return claveRelativa;
  }

  /**
   * Guarda un archivo derivado (constitution Principio I: toda transformación
   * produce un archivo NUEVO, nunca sobrescribe el original). El nombre se
   * deriva del original más el sufijo de la transformación, para que la
   * relación entre ambos sea evidente en el propio filesystem. `basename()`
   * ya descarta cualquier directorio, así que funciona igual si `claveOriginal`
   * es relativa (actual) o una ruta absoluta heredada.
   */
  async guardarDerivado(
    claveOriginal: string,
    tipoTransformacion: string,
    contenido: Buffer,
    extension: string,
  ): Promise<string> {
    await mkdir(this.basePath, { recursive: true });
    const nombreBase = basename(claveOriginal, extname(claveOriginal));
    const claveRelativa = `${nombreBase}.${tipoTransformacion}${extension}`;
    await writeFile(this.resolverRuta(claveRelativa), contenido);
    return claveRelativa;
  }

  async existe(clave: string): Promise<boolean> {
    try {
      await access(this.resolverRuta(clave));
      return true;
    } catch {
      return false;
    }
  }

  leer(clave: string): Promise<Buffer> {
    return readFile(this.resolverRuta(clave));
  }

  /**
   * specs/008-borrado-cuenta (FR-007, FR-010): única vía por la que un
   * original o derivado se destruye de forma automatizada — exclusiva del
   * comando de purga tras la ventana de 30 días (constitution Principio I
   * v2.1.0). Idempotente a propósito: un archivo ya inexistente (reintento
   * tras una purga interrumpida a la mitad) cuenta como éxito, no como error.
   */
  async borrarArchivo(clave: string): Promise<void> {
    try {
      await unlink(this.resolverRuta(clave));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
}
