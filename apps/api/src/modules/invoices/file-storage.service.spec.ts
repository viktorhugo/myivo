import { ConfigService } from '@nestjs/config';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Env } from '../../config/env.schema';
import { FileStorageService } from './file-storage.service';

describe('FileStorageService (auditoría S23 — claves relativas con compatibilidad hacia atrás)', () => {
  let basePath: string;
  let service: FileStorageService;

  beforeEach(async () => {
    basePath = await mkdtemp(join(tmpdir(), 'cufeo-storage-spec-'));
    const configService = { get: () => basePath } as unknown as ConfigService<Env, true>;
    service = new FileStorageService(configService);
  });

  afterEach(async () => {
    await rm(basePath, { recursive: true, force: true });
  });

  it('guardarOriginal devuelve una clave relativa, no la ruta absoluta', async () => {
    const clave = await service.guardarOriginal('factura.jpg', Buffer.from('contenido'));
    expect(clave).not.toContain(basePath);
    expect(clave).toMatch(/^[0-9a-f-]+\.jpg$/);
  });

  it('una clave relativa guardada se puede releer y borrar', async () => {
    const clave = await service.guardarOriginal('factura.jpg', Buffer.from('contenido real'));
    await expect(service.existe(clave)).resolves.toBe(true);
    await expect(service.leer(clave)).resolves.toEqual(Buffer.from('contenido real'));
    await service.borrarArchivo(clave);
    await expect(service.existe(clave)).resolves.toBe(false);
  });

  it('una ruta absoluta heredada (datos de antes de este fix) se sigue resolviendo tal cual', async () => {
    const rutaAbsoluta = join(basePath, 'legado.jpg');
    await writeFile(rutaAbsoluta, 'legado');
    await expect(service.leer(rutaAbsoluta)).resolves.toEqual(Buffer.from('legado'));
    await expect(service.existe(rutaAbsoluta)).resolves.toBe(true);
  });

  it('guardarDerivado deriva el nombre del original sin importar si la clave es relativa o absoluta', async () => {
    const claveRelativa = await service.guardarDerivado('abc123.jpg', 'web', Buffer.from('jpg'), '.jpg');
    expect(claveRelativa).toBe('abc123.web.jpg');

    const rutaAbsolutaOriginal = join(basePath, 'xyz789.jpg');
    const claveDesdeAbsoluta = await service.guardarDerivado(rutaAbsolutaOriginal, 'web', Buffer.from('jpg'), '.jpg');
    expect(claveDesdeAbsoluta).toBe('xyz789.web.jpg');
  });

  it('guardarOriginalDesdeArchivo copia desde un temporal y devuelve una clave relativa', async () => {
    const temporal = join(basePath, 'temp-upload.jpg');
    await writeFile(temporal, 'subido');
    const clave = await service.guardarOriginalDesdeArchivo('foto.jpg', temporal);
    expect(clave).not.toContain(basePath);
    await expect(readFile(join(basePath, clave))).resolves.toEqual(Buffer.from('subido'));
  });
});
