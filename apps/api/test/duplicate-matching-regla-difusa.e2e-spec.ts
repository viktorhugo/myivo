import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import { AppModule } from '../src/app.module';
import { AUTH, type Auth } from '../src/modules/auth/auth';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../src/modules/auth/aislar-por-usuario';
import { PrismaService } from '../src/prisma/prisma.service';
import { DuplicateMatchingService, normalizarNombreComercio } from '../src/modules/invoices/duplicate-matching.service';

/**
 * tasks.md 001 T046: "regla de coincidencia difusa ... con test de
 * integración". No existía ninguno — el único test que toca este servicio
 * (aislamiento-cuentas.e2e-spec.ts) prueba aislamiento multi-cuenta, no la
 * regla en sí (umbral de similitud de pg_trgm, normalización). La regla vive
 * en un `$queryRaw` con `similarity()` de la extensión `pg_trgm` — no es una
 * función pura, así que hace falta Postgres real, no un test unitario.
 *
 * Requiere una base de datos real ya migrada — mismo acuerdo que el resto de
 * los *.e2e-spec.ts de este archivo.
 */
describe('Regla de coincidencia difusa de duplicados (tasks.md 001 T046)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let txHost: TransactionHost<PrismaTransactionalAdapter>;
  let duplicateMatching: DuplicateMatchingService;
  let usuarioId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    txHost = app.get<TransactionHost<PrismaTransactionalAdapter>>(TransactionHost);
    duplicateMatching = app.get(DuplicateMatchingService);

    const auth = app.get<Auth>(AUTH);
    const correo = `regla-difusa-${randomUUID()}@cufeo-test.local`;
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

  /** Inserta una Factura mínima ya "extraída" — mismo criterio que aislamiento-cuentas.e2e-spec.ts. */
  async function crearFactura(datos: {
    comercioNombre: string;
    totalCentavos: number;
    fechaHoraCompra: Date;
    cufe?: string;
    cufeOrigen?: 'qr' | 'ocr_respaldo';
  }): Promise<string> {
    return aislarPorUsuario(txHost, usuarioId, async () => {
      const fila = await prisma.factura.create({
        data: {
          usuarioId,
          rutaImagenOriginal: `test/${randomUUID()}.jpg`,
          estado: 'extraida',
          comercioNombre: datos.comercioNombre,
          comercioNombreNormalizado: normalizarNombreComercio(datos.comercioNombre),
          totalCentavos: datos.totalCentavos,
          fechaHoraCompra: datos.fechaHoraCompra,
          moneda: 'COP',
          elegibilidadTributaria: true,
          cufe: datos.cufe ?? null,
          cufeOrigen: datos.cufeOrigen ?? null,
        },
      });
      return fila.id;
    });
  }

  async function pendientes() {
    return aislarPorUsuario(txHost, usuarioId, () => duplicateMatching.obtenerPendientes(usuarioId));
  }

  it('mismo comercio/fecha/total exactos → marca pendiente de confirmación', async () => {
    const original = await crearFactura({
      comercioNombre: 'Supermercado Éxito',
      totalCentavos: 55_000,
      fechaHoraCompra: new Date('2026-04-01'),
    });
    const candidata = await crearFactura({
      comercioNombre: 'Supermercado Éxito',
      totalCentavos: 55_000,
      fechaHoraCompra: new Date('2026-04-01'),
    });

    await aislarPorUsuario(txHost, usuarioId, () => duplicateMatching.detectarYRegistrar(candidata, usuarioId));

    const marcas = await pendientes();
    expect(marcas.some((m) => m.facturaOriginalId === original && m.facturaCandidataId === candidata)).toBe(true);
  });

  it('normalización: tildes/mayúsculas/espacios distintos no impiden la coincidencia', async () => {
    const original = await crearFactura({
      comercioNombre: 'PANADERÍA   la ESPIGA',
      totalCentavos: 12_300,
      fechaHoraCompra: new Date('2026-04-02'),
    });
    const candidata = await crearFactura({
      comercioNombre: 'panaderia la espiga',
      totalCentavos: 12_300,
      fechaHoraCompra: new Date('2026-04-02'),
    });

    await aislarPorUsuario(txHost, usuarioId, () => duplicateMatching.detectarYRegistrar(candidata, usuarioId));

    const marcas = await pendientes();
    expect(marcas.some((m) => m.facturaOriginalId === original && m.facturaCandidataId === candidata)).toBe(true);
  });

  it('nombre de comercio muy distinto (bajo el umbral) → no marca nada', async () => {
    await crearFactura({
      comercioNombre: 'Ferretería Tornillos del Norte',
      totalCentavos: 8_800,
      fechaHoraCompra: new Date('2026-04-03'),
    });
    const candidata = await crearFactura({
      comercioNombre: 'Restaurante Sabor Caribeño',
      totalCentavos: 8_800,
      fechaHoraCompra: new Date('2026-04-03'),
    });

    await aislarPorUsuario(txHost, usuarioId, () => duplicateMatching.detectarYRegistrar(candidata, usuarioId));

    const marcas = await pendientes();
    expect(marcas.some((m) => m.facturaCandidataId === candidata)).toBe(false);
  });

  it('mismo comercio pero total distinto → no marca nada (exige fecha/total exactos)', async () => {
    await crearFactura({
      comercioNombre: 'Librería Central',
      totalCentavos: 40_000,
      fechaHoraCompra: new Date('2026-04-04'),
    });
    const candidata = await crearFactura({
      comercioNombre: 'Librería Central',
      totalCentavos: 41_000,
      fechaHoraCompra: new Date('2026-04-04'),
    });

    await aislarPorUsuario(txHost, usuarioId, () => duplicateMatching.detectarYRegistrar(candidata, usuarioId));

    const marcas = await pendientes();
    expect(marcas.some((m) => m.facturaCandidataId === candidata)).toBe(false);
  });

  it('CUFE exacto tiene prioridad sobre la regla difusa y confirma de una', async () => {
    const cufe = `cufe-${randomUUID()}`;
    const original = await crearFactura({
      comercioNombre: 'Comercio con CUFE',
      totalCentavos: 99_000,
      fechaHoraCompra: new Date('2026-04-05'),
      cufe,
      cufeOrigen: 'qr',
    });
    const candidata = await crearFactura({
      comercioNombre: 'Comercio con CUFE',
      totalCentavos: 99_000,
      fechaHoraCompra: new Date('2026-04-05'),
      cufe,
      cufeOrigen: 'qr',
    });

    await aislarPorUsuario(txHost, usuarioId, () => duplicateMatching.detectarYRegistrar(candidata, usuarioId));

    // Confirmado, no pendiente — obtenerPendientes() solo trae
    // 'pendiente_confirmacion' por diseño, hay que mirar la tabla directo.
    const marca = await aislarPorUsuario(txHost, usuarioId, () =>
      prisma.marcaPosibleDuplicado.findFirst({ where: { facturaOriginalId: original, facturaCandidataId: candidata } }),
    );
    expect(marca?.metodoDeteccion).toBe('cufe_exacto');
    expect(marca?.estado).toBe('duplicado_confirmado');
  });
});
