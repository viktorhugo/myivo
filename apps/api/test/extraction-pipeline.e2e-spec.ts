import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import {
  parsearPayloadQrDian,
  PAYLOAD_QR_SIN_DATOS,
  type ExtractedInvoiceData,
  type InvoiceExtractor,
} from '@cufeo/domain';
import * as cufeDecoder from '../src/modules/extraction/cufe-decoder';
import { AppModule } from '../src/app.module';
import { AUTH, type Auth } from '../src/modules/auth/auth';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../src/modules/auth/aislar-por-usuario';
import { PrismaService } from '../src/prisma/prisma.service';
import { DuplicateMatchingService } from '../src/modules/invoices/duplicate-matching.service';
import { FacturaRepository } from '../src/modules/invoices/factura.repository';
import { FileStorageService } from '../src/modules/invoices/file-storage.service';
import { ExtractionProcessor } from '../src/modules/extraction/extraction.processor';
import { ExtractionQueueService } from '../src/modules/extraction/extraction-queue.service';
import { INVOICE_EXTRACTOR } from '../src/modules/extraction/invoice-extractor.token';
import { RecuperacionArranqueService } from '../src/modules/arranque/recuperacion-arranque.service';

/**
 * Auditoría (odd/tasks/mejoras-auditoria-integral.md, T5): S12 (cola
 * persistente, reencolar al arrancar en vez de marcar `fallida`), S13 (un
 * fallo en la detección de duplicados no debe deshacer el resultado de la
 * extracción ya guardado). `INVOICE_EXTRACTOR` se reemplaza por un extractor
 * falso para todo el archivo — nunca llama a un proveedor real, aunque la
 * cola real (pg-boss) sí procese el trabajo de verdad.
 *
 * Requiere una base de datos real ya migrada — mismo acuerdo que el resto de
 * los *.e2e-spec.ts de este archivo.
 */
describe('Pipeline de extracción: cola persistente y aislamiento de fallas (auditoría S12/S13)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let txHost: TransactionHost<PrismaTransactionalAdapter>;
  let facturaRepository: FacturaRepository;
  let fileStorage: FileStorageService;
  let extractionProcessor: ExtractionProcessor;
  let extractionQueue: ExtractionQueueService;
  let usuarioId: string;

  const DATOS_EXTRAIDOS_VALIDOS: ExtractedInvoiceData = {
    comercioNombre: 'Comercio de prueba del pipeline',
    comercioNIT: null,
    fechaHoraCompra: new Date('2026-04-10').toISOString(),
    moneda: 'COP',
    subtotalCentavos: 10_000,
    ivaPorTarifa: [],
    impuestoConsumoCentavos: null,
    propinaCentavos: null,
    totalCentavos: 10_000,
    medioPago: null,
    adquirienteNombre: null,
    adquirienteIdentificacion: null,
    cufeImpreso: null,
    múltiplesDocumentos: false,
    items: [],
    confianzaCampos: {},
  };

  const extractorFalso: InvoiceExtractor = {
    extract: jest.fn().mockResolvedValue(DATOS_EXTRAIDOS_VALIDOS),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(INVOICE_EXTRACTOR)
      .useValue(extractorFalso)
      .compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    txHost = app.get<TransactionHost<PrismaTransactionalAdapter>>(TransactionHost);
    facturaRepository = app.get(FacturaRepository);
    fileStorage = app.get(FileStorageService);
    extractionProcessor = app.get(ExtractionProcessor);
    extractionQueue = app.get(ExtractionQueueService);

    const auth = app.get<Auth>(AUTH);
    const correo = `pipeline-${randomUUID()}@cufeo-test.local`;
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

  /** Crea una Factura real con un archivo real en disco (clave relativa — S23) para que `ExtractionProcessor.leer()` tenga algo que leer. */
  async function crearFacturaConArchivo(): Promise<string> {
    const ruta = await fileStorage.guardarOriginal('prueba.jpg', Buffer.from('contenido de prueba, no es una imagen real'));
    const factura = await aislarPorUsuario(txHost, usuarioId, () => facturaRepository.crear(ruta, usuarioId));
    return factura.id;
  }

  /**
   * El payload del QR DIAN se guarda junto a la salida cruda del proveedor
   * (columna `payload_qr`): es la única forma de auditar después qué traía el
   * QR de verdad, y de medir cuánto de una factura se resuelve sin modelo.
   * `null` y "payload sin CUFE" son casos distintos y deben distinguirse.
   */
  describe('payload del QR persistido en extracciones_crudas', () => {
    it('guarda el payload completo tal como se interpretó', async () => {
      const facturaId = await crearFacturaConArchivo();
      const payloadQr = {
        campos: { NumFac: '323200000129', NitFac: '700085371', ValTolFac: '1785000.00' },
        urlConsulta: 'https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=abc',
        cufe: 'abc',
      };

      await aislarPorUsuario(txHost, usuarioId, () =>
        facturaRepository.registrarExtraccionCruda(facturaId, {
          jsonCrudo: DATOS_EXTRAIDOS_VALIDOS,
          versionPrompt: 'prueba',
          versionModelo: 'prueba',
          payloadQr,
        }),
      );

      const fila = await prisma.extraccionCruda.findFirst({ where: { facturaId } });
      expect(fila?.payloadQr).toEqual(payloadQr);
    });

    it('guarda null cuando el documento no traía un QR legible', async () => {
      const facturaId = await crearFacturaConArchivo();

      await aislarPorUsuario(txHost, usuarioId, () =>
        facturaRepository.registrarExtraccionCruda(facturaId, {
          jsonCrudo: DATOS_EXTRAIDOS_VALIDOS,
          versionPrompt: 'prueba',
          versionModelo: 'prueba',
          payloadQr: null,
        }),
      );

      const fila = await prisma.extraccionCruda.findFirst({ where: { facturaId } });
      expect(fila?.payloadQr).toBeNull();
    });

    it('el pipeline completo deja el payload vacío (no null) para un archivo sin QR', async () => {
      const facturaId = await crearFacturaConArchivo();

      await extractionProcessor.procesar(facturaId, usuarioId);

      const fila = await prisma.extraccionCruda.findFirst({ where: { facturaId } });
      expect(fila).not.toBeNull();
      // Vacío, no null: `null` significa "fila anterior a que la columna
      // existiera". Si los dos casos quedaran en null no se podría distinguir
      // "se buscó QR y no había" de "nunca se registró".
      expect(fila?.payloadQr).toEqual(PAYLOAD_QR_SIN_DATOS);
    });

    it('el pipeline completo guarda el payload interpretado cuando sí hay QR', async () => {
      const facturaId = await crearFacturaConArchivo();
      const payload = parsearPayloadQrDian(
        `NumFac:323200000129\nNitFac:700085371\nCUFE:${'a'.repeat(64)}`,
      );
      const espiaQr = jest
        .spyOn(cufeDecoder, 'decodificarQrDeFactura')
        .mockResolvedValueOnce({ texto: 'irrelevante', payload });

      await extractionProcessor.procesar(facturaId, usuarioId);

      const fila = await prisma.extraccionCruda.findFirst({ where: { facturaId } });
      expect(fila?.payloadQr).toEqual(payload);
      // Y el CUFE del QR gana sobre el impreso, como ya exigía FR-008.
      const factura = await aislarPorUsuario(txHost, usuarioId, () =>
        facturaRepository.obtenerPorId(facturaId, usuarioId),
      );
      expect(factura?.cufe).toBe('a'.repeat(64));
      expect(factura?.cufeOrigen).toBe('qr');

      espiaQr.mockRestore();
    });
  });

  it('un fallo en detectarYRegistrar no deshace el resultado de la extracción ya guardado (S13)', async () => {
    const facturaId = await crearFacturaConArchivo();

    const duplicateMatching = app.get(DuplicateMatchingService);
    const espiaDuplicados = jest
      .spyOn(duplicateMatching, 'detectarYRegistrar')
      .mockRejectedValueOnce(new Error('fallo simulado de detección de duplicados'));

    await extractionProcessor.procesar(facturaId, usuarioId);

    const factura = await aislarPorUsuario(txHost, usuarioId, () => facturaRepository.obtenerPorId(facturaId, usuarioId));
    expect(factura?.comercioNombre).toBe(DATOS_EXTRAIDOS_VALIDOS.comercioNombre);
    expect(factura?.totalCentavos).toBe(DATOS_EXTRAIDOS_VALIDOS.totalCentavos);
    expect(['extraída', 'necesita_revisión']).toContain(factura?.estado);
    expect(espiaDuplicados).toHaveBeenCalledWith(facturaId, usuarioId);

    espiaDuplicados.mockRestore();
  });

  it('encolar() se procesa de verdad por la cola persistente, no por una llamada directa (S12)', async () => {
    const facturaId = await crearFacturaConArchivo();

    await extractionQueue.encolar(facturaId, usuarioId);

    const terminal = await esperarEstadoTerminal(facturaId);
    expect(['extraída', 'necesita_revisión']).toContain(terminal);
  }, 20_000);

  it('al arrancar, las facturas en recibida/procesando se reencolan en vez de marcarse fallida (S12)', async () => {
    const facturaRecibida = await crearFacturaConArchivo();
    const facturaProcesando = await crearFacturaConArchivo();
    await aislarPorUsuario(txHost, usuarioId, () =>
      facturaRepository.actualizarEstado(facturaProcesando, usuarioId, 'procesando'),
    );

    const colaFalsa = { encolar: jest.fn().mockResolvedValue(undefined) };
    const moduleRecuperacion = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(INVOICE_EXTRACTOR)
      .useValue(extractorFalso)
      .overrideProvider(ExtractionQueueService)
      .useValue(colaFalsa)
      .compile();
    const appRecuperacion = moduleRecuperacion.createNestApplication({ bodyParser: false });
    await appRecuperacion.init();

    try {
      const recuperacion = appRecuperacion.get(RecuperacionArranqueService);
      await recuperacion.onApplicationBootstrap();

      const llamadas = colaFalsa.encolar.mock.calls as [string, string][];
      expect(llamadas).toContainEqual([facturaRecibida, usuarioId]);
      expect(llamadas).toContainEqual([facturaProcesando, usuarioId]);

      // Nunca se marcaron fallida — siguen exactamente donde estaban, listas
      // para que la cola real las procese.
      const [recibidaDespues, procesandoDespues] = await aislarPorUsuario(txHost, usuarioId, () =>
        Promise.all([
          facturaRepository.obtenerPorId(facturaRecibida, usuarioId),
          facturaRepository.obtenerPorId(facturaProcesando, usuarioId),
        ]),
      );
      expect(recibidaDespues?.estado).toBe('recibida');
      expect(procesandoDespues?.estado).toBe('procesando');
    } finally {
      await appRecuperacion.close();
    }
  });

  /**
   * Auditoría F1: `boss.work()` sin opciones trae de a 1 trabajo por vez (el
   * default de pg-boss), así que un lote entero se extraía en serie por más
   * que `EXTRACTION_MAX_CONCURRENCY` dijera 3. Esto mide el solapamiento
   * real: con la cola limitada a 1, el máximo simultáneo nunca pasa de 1.
   */
  it('la cola procesa varias facturas en paralelo, no de a una (F1)', async () => {
    const facturas = await Promise.all([crearFacturaConArchivo(), crearFacturaConArchivo(), crearFacturaConArchivo()]);

    let simultaneas = 0;
    let picoSimultaneas = 0;
    const extractorLento = jest.fn().mockImplementation(async () => {
      simultaneas++;
      picoSimultaneas = Math.max(picoSimultaneas, simultaneas);
      await new Promise((resolve) => setTimeout(resolve, 600));
      simultaneas--;
      return DATOS_EXTRAIDOS_VALIDOS;
    });
    extractorFalso.extract = extractorLento;

    try {
      await Promise.all(facturas.map((facturaId) => extractionQueue.encolar(facturaId, usuarioId)));
      for (const facturaId of facturas) {
        expect(['extraída', 'necesita_revisión']).toContain(await esperarEstadoTerminal(facturaId));
      }
      expect(picoSimultaneas).toBeGreaterThan(1);
    } finally {
      extractorFalso.extract = jest.fn().mockResolvedValue(DATOS_EXTRAIDOS_VALIDOS);
    }
  }, 30_000);

  /**
   * Auditoría F3: antes cualquier excepción dejaba la factura en `fallida`,
   * así que un 429/529 del proveedor la quemaba en el primer intento en vez
   * de dejar que la cola reintentara.
   */
  describe('fallos transitorios vs permanentes (F3)', () => {
    it('un 529 del proveedor se propaga para que la cola reintente, y la factura NO queda fallida', async () => {
      const facturaId = await crearFacturaConArchivo();
      const sobrecarga = Object.assign(new Error('Overloaded'), { status: 529 });
      extractorFalso.extract = jest.fn().mockRejectedValue(sobrecarga);

      try {
        await expect(extractionProcessor.procesar(facturaId, usuarioId)).rejects.toThrow('Overloaded');

        const factura = await aislarPorUsuario(txHost, usuarioId, () =>
          facturaRepository.obtenerPorId(facturaId, usuarioId),
        );
        expect(factura?.estado).toBe('procesando');
      } finally {
        extractorFalso.extract = jest.fn().mockResolvedValue(DATOS_EXTRAIDOS_VALIDOS);
      }
    });

    it('una respuesta que no pasa la validación del dominio va directo a fallida, sin reintentos', async () => {
      const facturaId = await crearFacturaConArchivo();
      // `totalCentavos` con decimales: `validarExtraccion` lo rechaza. Volver
      // a pedir lo mismo daría el mismo resultado, así que no se reintenta.
      extractorFalso.extract = jest
        .fn()
        .mockResolvedValue({ ...DATOS_EXTRAIDOS_VALIDOS, totalCentavos: 10_000.5 });

      try {
        await expect(extractionProcessor.procesar(facturaId, usuarioId)).resolves.toBeUndefined();

        const factura = await aislarPorUsuario(txHost, usuarioId, () =>
          facturaRepository.obtenerPorId(facturaId, usuarioId),
        );
        expect(factura?.estado).toBe('fallida');
      } finally {
        extractorFalso.extract = jest.fn().mockResolvedValue(DATOS_EXTRAIDOS_VALIDOS);
      }
    });
  });

  /**
   * Auditoría F4: el barrido de arranque reencolaba sin `singletonKey`,
   * aunque el trabajo original siguiera vivo — dos extracciones de la misma
   * factura, con doble costo de LLM.
   */
  it('encolar dos veces la misma factura no crea un segundo trabajo (F4)', async () => {
    const facturaId = await crearFacturaConArchivo();
    // Bloquea al worker para que el primer trabajo siga vivo (created/active)
    // mientras se encola el segundo: es la ventana exacta que F4 describe.
    let liberar = (): void => {};
    const bloqueo = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    extractorFalso.extract = jest.fn().mockImplementation(async () => {
      await bloqueo;
      return DATOS_EXTRAIDOS_VALIDOS;
    });

    try {
      await extractionQueue.encolar(facturaId, usuarioId);
      await extractionQueue.encolar(facturaId, usuarioId);

      const [{ total }] = await prisma.$queryRaw<{ total: bigint }[]>`
        SELECT count(*) AS total FROM pgboss.job
        WHERE name = ${extractionQueue.nombreDeCola} AND data->>'facturaId' = ${facturaId}
      `;
      expect(Number(total)).toBe(1);
    } finally {
      liberar();
      extractorFalso.extract = jest.fn().mockResolvedValue(DATOS_EXTRAIDOS_VALIDOS);
      await esperarEstadoTerminal(facturaId);
    }
  }, 30_000);

  /**
   * La otra mitad de F4, y la que de verdad fija el `singletonKey`: bajo la
   * política `exclusive`, los trabajos SIN clave colisionan todos entre sí
   * (el índice único es sobre `(name, COALESCE(singleton_key, ''))`), así que
   * olvidarse de la clave no "desactiva" la deduplicación: la vuelve global y
   * deja una sola extracción viva en todo el sistema. Verificado: sin
   * `singletonKey`, este test falla y el de arriba pasa igual.
   */
  it('dos facturas distintas sí generan dos trabajos: la deduplicación es por factura, no global (F4)', async () => {
    const [primera, segunda] = await Promise.all([crearFacturaConArchivo(), crearFacturaConArchivo()]);

    let liberar = (): void => {};
    const bloqueo = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    extractorFalso.extract = jest.fn().mockImplementation(async () => {
      await bloqueo;
      return DATOS_EXTRAIDOS_VALIDOS;
    });

    try {
      await extractionQueue.encolar(primera, usuarioId);
      await extractionQueue.encolar(segunda, usuarioId);

      const [{ total }] = await prisma.$queryRaw<{ total: bigint }[]>`
        SELECT count(*) AS total FROM pgboss.job
        WHERE name = ${extractionQueue.nombreDeCola} AND data->>'facturaId' IN (${primera}, ${segunda})
      `;
      expect(Number(total)).toBe(2);
    } finally {
      liberar();
      extractorFalso.extract = jest.fn().mockResolvedValue(DATOS_EXTRAIDOS_VALIDOS);
      await Promise.all([esperarEstadoTerminal(primera), esperarEstadoTerminal(segunda)]);
    }
  }, 30_000);

  async function esperarEstadoTerminal(facturaId: string): Promise<string | undefined> {
    const ESTADOS_TERMINALES = new Set(['extraída', 'necesita_revisión', 'fallida', 'varias_facturas']);
    const limiteMs = Date.now() + 15_000;
    while (Date.now() < limiteMs) {
      const factura = await aislarPorUsuario(txHost, usuarioId, () => facturaRepository.obtenerPorId(facturaId, usuarioId));
      if (factura && ESTADOS_TERMINALES.has(factura.estado)) {
        return factura.estado;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error(`La factura ${facturaId} no llegó a un estado terminal a tiempo`);
  }
});
