import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import { ESTADOS_FACTURA } from '@cufeo/domain';
import { AppModule } from '../src/app.module';
import { AUTH, type Auth } from '../src/modules/auth/auth';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../src/modules/auth/aislar-por-usuario';
import { PrismaService } from '../src/prisma/prisma.service';
import { FacturaRepository } from '../src/modules/invoices/factura.repository';
import { DuplicateMatchingService } from '../src/modules/invoices/duplicate-matching.service';
import { filtrarFacturasSchema } from '../src/modules/invoices/dto/filtrar-facturas.dto';

/**
 * tasks.md T7 (mejoras-auditoria-integral, S28/S22): `actualizarEstado`
 * lanzaba un `Error` genérico en una transición inválida — `GlobalException
 * Filter` solo sabe mapear `HttpException` a un status real, así que eso
 * caía siempre en 500. Y el filtro `estado` de `GET /invoices` tenía su
 * propio enum copiado a mano en vez de derivarlo de la máquina de estados
 * real — la causa exacta del bug de `varias_facturas` de una sesión previa.
 */
describe('Excepciones tipadas y enum derivado en invoices (mejoras-auditoria-integral T7)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let txHost: TransactionHost<PrismaTransactionalAdapter>;
  let facturaRepository: FacturaRepository;
  let duplicateMatching: DuplicateMatchingService;
  let usuarioId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    txHost = app.get<TransactionHost<PrismaTransactionalAdapter>>(TransactionHost);
    facturaRepository = app.get(FacturaRepository);
    duplicateMatching = app.get(DuplicateMatchingService);

    const auth = app.get<Auth>(AUTH);
    const correo = `errores-tipados-${randomUUID()}@cufeo-test.local`;
    const { user } = await auth.api.signUpEmail({
      body: { name: 'Cuenta de prueba', email: correo, password: 'contraseña-de-prueba-suficientemente-larga' },
    });
    usuarioId = user.id;
  });

  afterAll(async () => {
    await aislarPorUsuario(txHost, usuarioId, () => prisma.factura.deleteMany({ where: { usuarioId } }));
    await prisma.user.deleteMany({ where: { id: usuarioId } });
    await app.close();
  });

  async function crearFactura(estado: 'recibida' | 'varias_facturas' = 'recibida'): Promise<string> {
    return aislarPorUsuario(txHost, usuarioId, async () => {
      const fila = await prisma.factura.create({
        data: { usuarioId, rutaImagenOriginal: `test/${randomUUID()}.jpg`, estado, moneda: 'COP' },
      });
      return fila.id;
    });
  }

  it('una transición inválida de estado responde 409, no 500', async () => {
    // "varias_facturas" es terminal (factura-estado.ts) — no acepta ninguna transición.
    const id = await crearFactura('varias_facturas');

    const intento = aislarPorUsuario(txHost, usuarioId, () =>
      facturaRepository.actualizarEstado(id, usuarioId, 'procesando'),
    );

    await expect(intento).rejects.toBeInstanceOf(ConflictException);
    await expect(intento).rejects.toMatchObject({ status: 409 });
  });

  it('actualizar el estado de una factura inexistente responde 404, no 500', async () => {
    const intento = aislarPorUsuario(txHost, usuarioId, () =>
      facturaRepository.actualizarEstado(randomUUID(), usuarioId, 'procesando'),
    );

    await expect(intento).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resolver una marca de duplicado ya resuelta responde 409 (conflicto), no 404', async () => {
    const original = await crearFactura();
    const candidata = await crearFactura();
    const marca = await aislarPorUsuario(txHost, usuarioId, () =>
      prisma.marcaPosibleDuplicado.create({
        data: {
          facturaOriginalId: original,
          facturaCandidataId: candidata,
          metodoDeteccion: 'comercio_fecha_total_similar',
          estado: 'confirmado_distinto',
        },
      }),
    );

    const intento = aislarPorUsuario(txHost, usuarioId, () =>
      duplicateMatching.resolver(marca.id, usuarioId, 'distinto'),
    );

    await expect(intento).rejects.toBeInstanceOf(ConflictException);
  });

  it('el filtro `estado` acepta exactamente los valores reales de la máquina de estados, ni uno más ni uno menos', () => {
    for (const estado of ESTADOS_FACTURA) {
      expect(filtrarFacturasSchema.safeParse({ estado }).success).toBe(true);
    }
    expect(filtrarFacturasSchema.safeParse({ estado: 'no_es_un_estado_real' }).success).toBe(false);
  });
});
