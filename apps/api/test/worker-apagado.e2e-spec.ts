import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import { AppModule } from '../src/app.module';
import { AUTH, type Auth } from '../src/modules/auth/auth';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../src/modules/auth/aislar-por-usuario';
import { PrismaService } from '../src/prisma/prisma.service';
import { FacturaRepository } from '../src/modules/invoices/factura.repository';
import { FileStorageService } from '../src/modules/invoices/file-storage.service';
import { ExtractionQueueService } from '../src/modules/extraction/extraction-queue.service';
import { RecuperacionArranqueService } from '../src/modules/arranque/recuperacion-arranque.service';

/**
 * `EXTRACTION_WORKER_ENABLED=false` existe para que un proceso pueda servir la
 * API sin competir por los trabajos de la cola. Sin estos tests, invertir o
 * borrar esa guarda no rompería nada: el resto de la suite pasaría igual y en
 * producción un proceso que solo debía servir la API volvería a tomar trabajos
 * en silencio.
 *
 * Este archivo NO está en la lista de `test/worker-por-archivo.ts`, así que
 * corre con el worker apagado — que es justo lo que viene a verificar.
 */
describe('EXTRACTION_WORKER_ENABLED=false: el proceso encola pero no procesa', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let txHost: TransactionHost<PrismaTransactionalAdapter>;
  let facturaRepository: FacturaRepository;
  let fileStorage: FileStorageService;
  let extractionQueue: ExtractionQueueService;
  let usuarioId: string;

  beforeAll(async () => {
    expect(process.env.EXTRACTION_WORKER_ENABLED).toBe('false');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    txHost = app.get<TransactionHost<PrismaTransactionalAdapter>>(TransactionHost);
    facturaRepository = app.get(FacturaRepository);
    fileStorage = app.get(FileStorageService);
    extractionQueue = app.get(ExtractionQueueService);

    const auth = app.get<Auth>(AUTH);
    const { user } = await auth.api.signUpEmail({
      body: {
        name: 'Cuenta sin worker',
        email: `sin-worker-${randomUUID()}@cufeo-test.local`,
        password: 'contraseña-de-prueba-suficientemente-larga',
      },
    });
    usuarioId = user.id;
  });

  afterAll(async () => {
    // Los trabajos quedaron sin procesar a propósito; se borran para no
    // dejarlos acumulados en la cola de la base de test.
    await prisma.$executeRawUnsafe(
      `DELETE FROM pgboss.job WHERE name = $1 AND data->>'usuarioId' = $2`,
      extractionQueue.nombreDeCola,
      usuarioId,
    );
    await aislarPorUsuario(txHost, usuarioId, () => prisma.factura.deleteMany({ where: { usuarioId } }));
    await prisma.user.deleteMany({ where: { id: usuarioId } });
    await app.close();
  });

  async function crearFactura(): Promise<string> {
    const ruta = await fileStorage.guardarOriginal('prueba.jpg', Buffer.from('contenido de prueba'));
    const factura = await aislarPorUsuario(txHost, usuarioId, () => facturaRepository.crear(ruta, usuarioId));
    return factura.id;
  }

  it('encolar sigue funcionando: el trabajo queda en la cola', async () => {
    const facturaId = await crearFactura();

    await extractionQueue.encolar(facturaId, usuarioId);

    const [{ total }] = await prisma.$queryRawUnsafe<{ total: bigint }[]>(
      `SELECT count(*) AS total FROM pgboss.job WHERE name = $1 AND data->>'facturaId' = $2`,
      extractionQueue.nombreDeCola,
      facturaId,
    );
    expect(Number(total)).toBe(1);
  });

  it('nadie lo procesa: la factura se queda en recibida', async () => {
    const facturaId = await crearFactura();

    await extractionQueue.encolar(facturaId, usuarioId);
    await new Promise((resolve) => setTimeout(resolve, 2_000));

    const factura = await aislarPorUsuario(txHost, usuarioId, () =>
      facturaRepository.obtenerPorId(facturaId, usuarioId),
    );
    expect(factura?.estado).toBe('recibida');
  }, 20_000);

  it('el barrido de recuperación al arranque no encola nada', async () => {
    const facturaId = await crearFactura();
    const recuperacion = app.get(RecuperacionArranqueService);
    const espiaEncolar = jest.spyOn(extractionQueue, 'encolar');

    await recuperacion.onApplicationBootstrap();

    expect(espiaEncolar).not.toHaveBeenCalled();
    const factura = await aislarPorUsuario(txHost, usuarioId, () =>
      facturaRepository.obtenerPorId(facturaId, usuarioId),
    );
    expect(factura?.estado).toBe('recibida');

    espiaEncolar.mockRestore();
  });
});
