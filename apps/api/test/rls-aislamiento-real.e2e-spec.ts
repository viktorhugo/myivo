import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import { AppModule } from '../src/app.module';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../src/modules/auth/aislar-por-usuario';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * The repositories already filter by `usuarioId`; these queries deliberately
 * skip that filter so only Postgres RLS stands between the two accounts.
 */
describe('RLS enforced at the database (S1)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let txHost: TransactionHost<PrismaTransactionalAdapter>;
  let cuentaA: string;
  let cuentaB: string;
  let facturaDeB: string;

  async function crearCuenta(): Promise<string> {
    const usuario = await prisma.user.create({
      data: { name: 'RLS', email: `rls-${randomUUID()}@cufeo-test.local`, emailVerified: true },
    });
    return usuario.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    txHost = app.get<TransactionHost<PrismaTransactionalAdapter>>(TransactionHost);

    cuentaA = await crearCuenta();
    cuentaB = await crearCuenta();
    const factura = await prisma.factura.create({
      data: { usuarioId: cuentaB, rutaImagenOriginal: `test/${randomUUID()}.jpg`, moneda: 'COP' },
    });
    facturaDeB = factura.id;
    await prisma.itemFactura.create({ data: { facturaId: facturaDeB, descripcion: 'Item de B', nivelConfianza: 1 } });
  });

  afterAll(async () => {
    await prisma.factura.deleteMany({ where: { usuarioId: { in: [cuentaA, cuentaB] } } });
    await prisma.user.deleteMany({ where: { id: { in: [cuentaA, cuentaB] } } });
    await app.close();
  });

  it('the connection role alone would see the other account rows (the test exercises RLS, not app filters)', async () => {
    const filas = await prisma.$queryRaw<{ total: bigint }[]>`
      SELECT count(*) AS total FROM facturas WHERE "usuarioId" = ${cuentaB}
    `;
    expect(Number(filas[0]?.total)).toBe(1);
  });

  it("inside account A's isolated transaction, a raw SELECT cannot see B's facturas", async () => {
    const filas = await aislarPorUsuario(txHost, cuentaA, () =>
      txHost.tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM facturas WHERE "usuarioId" = ${cuentaB}`,
    );
    expect(Number(filas[0]?.total)).toBe(0);
  });

  it("inside account A's isolated transaction, a raw SELECT cannot see B's child rows", async () => {
    const filas = await aislarPorUsuario(txHost, cuentaA, () =>
      txHost.tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM items_factura WHERE "facturaId" = ${facturaDeB}`,
    );
    expect(Number(filas[0]?.total)).toBe(0);
  });

  it("account A cannot insert a factura owned by B", async () => {
    await expect(
      aislarPorUsuario(txHost, cuentaA, () =>
        txHost.tx.factura.create({
          data: { usuarioId: cuentaB, rutaImagenOriginal: `test/${randomUUID()}.jpg`, moneda: 'COP' },
        }),
      ),
    ).rejects.toThrow();
  });

  it('account B still sees its own rows inside its isolated transaction', async () => {
    const filas = await aislarPorUsuario(txHost, cuentaB, () =>
      txHost.tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM items_factura WHERE "facturaId" = ${facturaDeB}`,
    );
    expect(Number(filas[0]?.total)).toBe(1);
  });
});
