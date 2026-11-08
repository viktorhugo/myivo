import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectTransaction } from '@nestjs-cls/transactional';
import {
  TransicionEstadoInvalidaError,
  evaluarElegibilidad2026,
  medioPagoSchema,
  tipoDocumentoSchema,
  transicionar,
  type ArchivoDerivado,
  type ConfianzaCampos,
  type CorreccionManual,
  type Factura,
  type FacturaEstado,
  type ItemFactura,
  type IvaTarifa,
  type MedioPago,
  type PayloadQrDian,
  type ResultadoValidacionDian,
  type TipoDocumento,
} from '@cufeo/domain';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type {
  Factura as FacturaPrisma,
  FacturaEstado as FacturaEstadoPrisma,
  PrismaClient,
  ValidacionDian as ValidacionDianPrisma,
} from '@prisma/client';
import type { FiltrosFactura } from './dto/filtrar-facturas.dto';
import { normalizarNombreComercio } from './duplicate-matching.service';

const ESTADO_A_DOMINIO: Record<FacturaEstadoPrisma, FacturaEstado> = {
  recibida: 'recibida',
  procesando: 'procesando',
  extraida: 'extraída',
  necesita_revision: 'necesita_revisión',
  fallida: 'fallida',
  varias_facturas: 'varias_facturas',
};

const ESTADO_A_PRISMA: Record<FacturaEstado, FacturaEstadoPrisma> = {
  recibida: 'recibida',
  procesando: 'procesando',
  extraída: 'extraida',
  necesita_revisión: 'necesita_revision',
  fallida: 'fallida',
  varias_facturas: 'varias_facturas',
};

const archivosDerivadosJsonSchema = z.array(
  z.object({
    ruta: z.string(),
    tipoTransformacion: z.string(),
    creadoEn: z.string(),
  }),
);

type ArchivoDerivadoJson = z.infer<typeof archivosDerivadosJsonSchema>[number];

/** `derivados` is a JSON column: validate its shape instead of trusting a cast. */
export function parsearDerivadosJson(valor: Prisma.JsonValue): ArchivoDerivadoJson[] {
  return archivosDerivadosJsonSchema.parse(valor);
}

/**
 * Frontera BigInt→number (specs/007-despliegue-produccion, US6,
 * research.md § 8): las columnas monetarias son `BigInt` en Postgres (corrige
 * el desborde de `Int` a ~$21,4M COP), pero el dominio sigue viendo `number`
 * — seguro porque cualquier monto real, incluso "muy superior a 21,4
 * millones", queda muy por debajo de `Number.MAX_SAFE_INTEGER` expresado en
 * centavos. Ningún llamador de esta función MUST convertir a mano.
 */
function centavosANumero(valor: bigint | null): number | null {
  return valor !== null ? Number(valor) : null;
}

/** Exportado para reutilizar en DuplicateMatchingService (mapea las facturas candidatas embebidas). */
export function aDominio(fila: FacturaPrisma): Factura {
  const derivados: ArchivoDerivado[] = parsearDerivadosJson(fila.derivados).map((derivado) => ({
    ...derivado,
    creadoEn: new Date(derivado.creadoEn),
  }));

  return {
    id: fila.id,
    estado: ESTADO_A_DOMINIO[fila.estado],
    rutaImagenOriginal: fila.rutaImagenOriginal,
    derivados,
    comercioNombre: fila.comercioNombre,
    comercioNIT: fila.comercioNIT,
    fechaHoraCompra: fila.fechaHoraCompra,
    moneda: fila.moneda,
    subtotalCentavos: centavosANumero(fila.subtotalCentavos),
    ivaPorTarifa: fila.ivaPorTarifa as unknown as IvaTarifa[],
    impuestoConsumoCentavos: centavosANumero(fila.impuestoConsumoCentavos),
    propinaCentavos: centavosANumero(fila.propinaCentavos),
    totalCentavos: centavosANumero(fila.totalCentavos),
    medioPago: fila.medioPago,
    adquirienteNombre: fila.adquirienteNombre,
    adquirienteIdentificacion: fila.adquirienteIdentificacion,
    cufe: fila.cufe,
    cufeOrigen: fila.cufeOrigen,
    confianzaCampos: fila.confianzaCampos as unknown as ConfianzaCampos,
    tipoDocumento: fila.tipoDocumento,
    elegibilidadTributaria: fila.elegibilidadTributaria,
    elegibilidadMotivo: fila.elegibilidadMotivo,
    creadaEn: fila.creadaEn,
    actualizadaEn: fila.actualizadaEn,
    eliminadaEn: fila.eliminadaEn,
  };
}

/** Mapea la fila enriquecida del listado (con la validación DIAN más reciente ya incluida) — contracts/api.md, specs/003-validacion-dian. */
function aDominioConValidacion(
  fila: FacturaPrisma & { validacionesDian: ValidacionDianPrisma[] },
): FacturaConValidacion {
  const ultima = fila.validacionesDian[0];
  return {
    ...aDominio(fila),
    ultimaValidacionDian: ultima
      ? { resultado: ultima.resultado as ResultadoValidacionDian, creadaEn: ultima.creadaEn }
      : null,
  };
}

/** Campos que produce la extracción (US2) + clasificación tributaria (US3) — ver `data-model.md` § Factura. */
export type CamposExtraidosFactura = Pick<
  Factura,
  | 'comercioNombre'
  | 'comercioNIT'
  | 'fechaHoraCompra'
  | 'moneda'
  | 'subtotalCentavos'
  | 'ivaPorTarifa'
  | 'impuestoConsumoCentavos'
  | 'propinaCentavos'
  | 'totalCentavos'
  | 'medioPago'
  | 'adquirienteNombre'
  | 'adquirienteIdentificacion'
  | 'cufe'
  | 'cufeOrigen'
  | 'confianzaCampos'
  | 'tipoDocumento'
  | 'elegibilidadTributaria'
  | 'elegibilidadMotivo'
>;

export type ItemFacturaInput = Omit<ItemFactura, 'id' | 'facturaId'>;

export interface ExtraccionCrudaInput {
  jsonCrudo: unknown;
  versionPrompt: string;
  versionModelo: string;
  /** Payload del QR ya interpretado, o `null` si el documento no traía uno legible. */
  payloadQr: PayloadQrDian | null;
}

/** Resumen de la validación DIAN más reciente de una factura — contracts/api.md, specs/003-validacion-dian. */
export interface UltimaValidacionDian {
  resultado: ResultadoValidacionDian;
  creadaEn: Date;
}

export interface FacturaConValidacion extends Factura {
  /** `null` si la factura nunca se validó contra la DIAN (FR-006). */
  ultimaValidacionDian: UltimaValidacionDian | null;
}

export interface ResultadoListado {
  items: FacturaConValidacion[];
  conteo: number;
  /** Centavos. Solo suma documentos en COP (FR-027). */
  sumaTotal: number;
}

function parsearEntero(valor: string): number {
  const numero = Number(valor);
  if (!Number.isInteger(numero)) {
    throw new BadRequestException(`Valor no es un entero válido: "${valor}"`);
  }
  return numero;
}

function parsearFecha(valor: string): Date {
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) {
    throw new BadRequestException(`Fecha inválida: "${valor}"`);
  }
  return fecha;
}

function parsearMedioPago(valor: string): MedioPago {
  const resultado = medioPagoSchema.safeParse(valor);
  if (!resultado.success) {
    throw new BadRequestException(`medioPago inválido: "${valor}"`);
  }
  return resultado.data;
}

function parsearTipoDocumento(valor: string): TipoDocumento {
  const resultado = tipoDocumentoSchema.safeParse(valor);
  if (!resultado.success) {
    throw new BadRequestException(`tipoDocumento inválido: "${valor}"`);
  }
  return resultado.data;
}

function parsearTexto(valor: string): string {
  return valor;
}

/**
 * Campos corregibles vía `PATCH /invoices/:id/fields` (FR-011/FR-012). El
 * nombre público (clave) es el usado en la API y guardado en
 * `CorreccionManual.campo` — puede diferir del nombre de columna de Prisma
 * (p. ej. "total" -> `totalCentavos`) porque el primero es de negocio y el
 * segundo expone su unidad. No es una lista exhaustiva de columnas de
 * Factura: solo las que tiene sentido corregir a mano (no `id`, `estado`,
 * `derivados`, etc.) — evita que el endpoint se convierta en una escritura
 * arbitraria de columnas.
 */
const CAMPOS_CORREGIBLES: Record<
  string,
  { columna: keyof Prisma.FacturaUpdateInput; parsear: (valor: string) => unknown }
> = {
  comercioNombre: { columna: 'comercioNombre', parsear: parsearTexto },
  comercioNIT: { columna: 'comercioNIT', parsear: parsearTexto },
  fechaHoraCompra: { columna: 'fechaHoraCompra', parsear: parsearFecha },
  moneda: { columna: 'moneda', parsear: parsearTexto },
  subtotal: { columna: 'subtotalCentavos', parsear: parsearEntero },
  impuestoConsumo: { columna: 'impuestoConsumoCentavos', parsear: parsearEntero },
  propina: { columna: 'propinaCentavos', parsear: parsearEntero },
  total: { columna: 'totalCentavos', parsear: parsearEntero },
  medioPago: { columna: 'medioPago', parsear: parsearMedioPago },
  adquirienteNombre: { columna: 'adquirienteNombre', parsear: parsearTexto },
  adquirienteIdentificacion: { columna: 'adquirienteIdentificacion', parsear: parsearTexto },
  cufe: { columna: 'cufe', parsear: parsearTexto },
  // NO incluir elegibilidadTributaria/elegibilidadMotivo aquí — son siempre
  // CALCULADOS (FR-016), nunca editables a mano.
  tipoDocumento: { columna: 'tipoDocumento', parsear: parsearTipoDocumento },
};

/** Columnas que alimentan el cálculo de elegibilidad (FR-015) — corregirlas dispara el recálculo (FR-017). */
const CAMPOS_QUE_AFECTAN_ELEGIBILIDAD = new Set<keyof Prisma.FacturaUpdateInput>([
  'tipoDocumento',
  'adquirienteIdentificacion',
  'medioPago',
]);

function serializarValorOriginal(valor: unknown): string {
  if (valor === null || valor === undefined) {
    return 'null';
  }
  if (valor instanceof Date) {
    return valor.toISOString();
  }
  return String(valor);
}

@Injectable()
export class FacturaRepository {
  // @InjectTransaction() (no PrismaService directo): así cada llamada usa la
  // transacción activa en el contexto CLS actual — la del request
  // (rls-transaction.interceptor.ts) o la que extraction.processor.ts abre
  // por su cuenta — con `app.usuario_id` ya fijado (specs/006-multi-usuario
  // research.md § 3). El `usuarioId` explícito en cada método de abajo es
  // una segunda capa (defensa en profundidad, tasks.md T012) — RLS es la
  // garantía real.
  constructor(@InjectTransaction() private readonly prisma: PrismaClient) {}

  async crear(rutaImagenOriginal: string, usuarioId: string): Promise<Factura> {
    const fila = await this.prisma.factura.create({
      data: { rutaImagenOriginal, usuarioId },
    });
    return aDominio(fila);
  }

  /** Excluye por defecto los registros con soft-delete (FR-009) — equivalente a "no encontrado". */
  async obtenerPorId(id: string, usuarioId: string): Promise<Factura | null> {
    const fila = await this.prisma.factura.findFirst({ where: { id, usuarioId, eliminadaEn: null } });
    return fila ? aDominio(fila) : null;
  }

  /** Facturas activas con CUFE — candidatas para conciliación en lote (specs/003-validacion-dian US2). */
  async listarConCufe(usuarioId: string): Promise<{ id: string; cufe: string }[]> {
    const filas = await this.prisma.factura.findMany({
      where: { usuarioId, cufe: { not: null }, eliminadaEn: null },
      select: { id: true, cufe: true },
    });
    return filas.map((fila) => ({ id: fila.id, cufe: fila.cufe as string }));
  }

  /**
   * Año de la factura no eliminada más antigua (por `fechaHoraCompra`) — para
   * poblar el selector de año del reporte anual (specs/004-reporte-anual-renta
   * research.md § 4). `null` si no hay ninguna factura con fecha extraída
   * todavía. No incluye el año más reciente: el tope superior del selector es
   * siempre el año en curso, que el frontend ya calcula localmente.
   */
  async obtenerAnioMasAntiguo(usuarioId: string): Promise<number | null> {
    const agregado = await this.prisma.factura.aggregate({
      where: { usuarioId, eliminadaEn: null },
      _min: { fechaHoraCompra: true },
    });
    return agregado._min.fechaHoraCompra?.getFullYear() ?? null;
  }

  /**
   * Soft-delete (FR-009/FR-029, constitution Principio I): marca `eliminadaEn`
   * sin tocar ningún otro campo ni el archivo original. Idempotente por
   * construcción — `obtenerPorId` ya excluye una factura ya eliminada, así
   * que reintentar sobre ella devuelve `null` en vez de un segundo efecto.
   * Devuelve `null` si el id no existe, no es de esta cuenta, o ya estaba eliminada.
   */
  async eliminar(id: string, usuarioId: string): Promise<Factura | null> {
    const actual = await this.obtenerPorId(id, usuarioId);
    if (!actual) {
      return null;
    }
    const fila = await this.prisma.factura.update({
      where: { id },
      data: { eliminadaEn: new Date() },
    });
    return aDominio(fila);
  }

  /**
   * Añade un archivo derivado al registro (constitution Principio I: el
   * derivado se vincula al original, nunca lo reemplaza). `derivados` is a JSON
   * column rewritten as a whole, so the row is locked first: two concurrent
   * writers would otherwise each read the old list and one would be lost.
   */
  async registrarDerivado(id: string, usuarioId: string, derivado: ArchivoDerivado): Promise<void> {
    const filas = await this.prisma.$queryRaw<{ derivados: Prisma.JsonValue }[]>`
      SELECT derivados FROM facturas WHERE id = ${id} AND "usuarioId" = ${usuarioId} FOR UPDATE
    `;
    const fila = filas[0];
    if (!fila) {
      return;
    }

    const existentes = parsearDerivadosJson(fila.derivados);
    const sinEseTipo = existentes.filter(
      (existente) => existente.tipoTransformacion !== derivado.tipoTransformacion,
    );
    const actualizados: ArchivoDerivadoJson[] = [
      ...sinEseTipo,
      {
        ruta: derivado.ruta,
        tipoTransformacion: derivado.tipoTransformacion,
        creadoEn: derivado.creadoEn.toISOString(),
      },
    ];

    await this.prisma.factura.update({
      where: { id },
      data: { derivados: actualizados },
    });
  }

  /**
   * Lista filtrable (FR-022): todos los filtros son combinables (AND). El
   * agregado `sumaTotal` refleja el mismo filtro pero solo suma documentos
   * en COP (FR-027) — `conteo` sí incluye documentos en otras monedas,
   * porque no es un agregado monetario.
   */
  async listar(filtros: FiltrosFactura, usuarioId: string): Promise<ResultadoListado> {
    // Excluidas por defecto (FR-009) — sin flag para incluirlas, esta feature no trae papelera.
    const where: Prisma.FacturaWhereInput = { usuarioId, eliminadaEn: null };

    if (filtros.fechaDesde || filtros.fechaHasta) {
      const filtroFecha: Prisma.DateTimeNullableFilter = {};
      if (filtros.fechaDesde) filtroFecha.gte = filtros.fechaDesde;
      if (filtros.fechaHasta) filtroFecha.lte = filtros.fechaHasta;
      where.fechaHoraCompra = filtroFecha;
    }
    if (filtros.comercio) {
      where.comercioNombre = { contains: filtros.comercio, mode: 'insensitive' };
    }
    if (filtros.montoMin !== undefined || filtros.montoMax !== undefined) {
      // BigIntNullableFilter (no IntNullableFilter, US6) — acepta `number`
      // directo para gte/lte, sin conversión manual a BigInt: el filtro
      // viene de un query param, siempre muy por debajo de
      // Number.MAX_SAFE_INTEGER (research.md § 8).
      const filtroMonto: Prisma.BigIntNullableFilter = {};
      if (filtros.montoMin !== undefined) filtroMonto.gte = filtros.montoMin;
      if (filtros.montoMax !== undefined) filtroMonto.lte = filtros.montoMax;
      where.totalCentavos = filtroMonto;
    }
    if (filtros.tipoDocumento) {
      where.tipoDocumento = filtros.tipoDocumento;
    }
    if (filtros.moneda) {
      where.moneda = filtros.moneda;
    }
    if (filtros.elegibilidad !== undefined) {
      where.elegibilidadTributaria = filtros.elegibilidad;
    }
    if (filtros.estado) {
      where.estado = ESTADO_A_PRISMA[filtros.estado];
    }

    const [filas, conteo, agregado] = await Promise.all([
      this.prisma.factura.findMany({
        where,
        orderBy: { creadaEn: 'desc' },
        // Una sola consulta (Prisma resuelve el `take: 1` por factura, no
        // N+1 desde el código de la aplicación) — FR-006, contracts/api.md.
        include: { validacionesDian: { orderBy: { creadaEn: 'desc' }, take: 1 } },
      }),
      this.prisma.factura.count({ where }),
      this.prisma.factura.aggregate({
        where: { ...where, moneda: 'COP' },
        _sum: { totalCentavos: true },
      }),
    ]);

    return {
      items: filas.map(aDominioConValidacion),
      conteo,
      sumaTotal: centavosANumero(agregado._sum.totalCentavos) ?? 0,
    };
  }

  /** `usuarioId` explícito (tasks.md T012) — defensa en profundidad además de RLS, igual que el resto de los métodos de esta clase. */
  async obtenerItems(facturaId: string, usuarioId: string): Promise<ItemFactura[]> {
    const filas = await this.prisma.itemFactura.findMany({ where: { facturaId, factura: { usuarioId } } });
    return filas.map((fila) => ({
      id: fila.id,
      facturaId: fila.facturaId,
      descripcion: fila.descripcion,
      cantidad: fila.cantidad,
      valorUnitarioCentavos: centavosANumero(fila.valorUnitarioCentavos),
      valorTotalCentavos: centavosANumero(fila.valorTotalCentavos),
      nivelConfianza: fila.nivelConfianza,
    }));
  }

  /** `usuarioId` explícito (tasks.md T012) — defensa en profundidad además de RLS, igual que el resto de los métodos de esta clase. */
  async obtenerCorrecciones(facturaId: string, usuarioId: string): Promise<CorreccionManual[]> {
    const filas = await this.prisma.correccionManual.findMany({
      where: { facturaId, factura: { usuarioId } },
      orderBy: { corregidoEn: 'asc' },
    });
    return filas.map((fila) => ({
      id: fila.id,
      facturaId: fila.facturaId,
      campo: fila.campo,
      valorExtraidoOriginal: fila.valorExtraidoOriginal,
      valorCorregido: fila.valorCorregido,
      corregidoEn: fila.corregidoEn,
    }));
  }

  /**
   * Valida la transición contra la máquina de estados antes de persistir.
   * Antes lanzaba un `Error` genérico, que `GlobalExceptionFilter` solo sabe
   * mapear a 500 — con las excepciones de Nest tipadas de abajo, 404/409 le
   * llegan al cliente sin tocar el filtro (`HttpException` ya hace ese
   * mapeo).
   */
  async actualizarEstado(id: string, usuarioId: string, nuevoEstado: FacturaEstado): Promise<Factura> {
    const actual = await this.obtenerPorId(id, usuarioId);
    if (!actual) {
      throw new NotFoundException(`Factura ${id} no encontrada`);
    }

    try {
      transicionar(actual.estado, nuevoEstado);
    } catch (error) {
      if (error instanceof TransicionEstadoInvalidaError) {
        throw new ConflictException(error.message);
      }
      throw error;
    }

    const fila = await this.prisma.factura.update({
      where: { id },
      data: { estado: ESTADO_A_PRISMA[nuevoEstado] },
    });
    return aDominio(fila);
  }

  /**
   * Persiste el resultado de un intento de extracción: reemplaza los ítems
   * (un reprocesamiento no debe duplicarlos) y actualiza los campos
   * extraídos de la Factura. NO toca `estado` — eso siempre pasa por
   * `actualizarEstado` para no crear una segunda ruta de transición que se
   * salte la máquina de estados.
   *
   * Sin `$transaction([...])` propio a propósito: `this.prisma` ya resuelve
   * al cliente de la transacción activa (siempre hay una — la del request o
   * la que abre extraction.processor.ts, aislar-por-usuario.ts), y ese
   * cliente no expone `$transaction` (Prisma lo omite en el tipo del
   * cliente transaccional, para no anidar). La atomicidad ya la da esa
   * transacción externa.
   */
  async guardarResultadoExtraccion(
    facturaId: string,
    usuarioId: string,
    campos: CamposExtraidosFactura,
    items: ItemFacturaInput[],
  ): Promise<Factura> {
    const actual = await this.obtenerPorId(facturaId, usuarioId);
    if (!actual) {
      throw new NotFoundException(`Factura ${facturaId} no encontrada`);
    }

    await this.prisma.itemFactura.deleteMany({ where: { facturaId } });
    await this.prisma.itemFactura.createMany({
      data: items.map((item) => ({ ...item, facturaId })),
    });
    const fila = await this.prisma.factura.update({
      where: { id: facturaId },
      data: {
        comercioNombre: campos.comercioNombre,
        comercioNombreNormalizado: campos.comercioNombre
          ? normalizarNombreComercio(campos.comercioNombre)
          : null,
        comercioNIT: campos.comercioNIT,
        fechaHoraCompra: campos.fechaHoraCompra,
        moneda: campos.moneda,
        subtotalCentavos: campos.subtotalCentavos,
        ivaPorTarifa: campos.ivaPorTarifa as unknown as Prisma.InputJsonValue,
        impuestoConsumoCentavos: campos.impuestoConsumoCentavos,
        propinaCentavos: campos.propinaCentavos,
        totalCentavos: campos.totalCentavos,
        medioPago: campos.medioPago,
        adquirienteNombre: campos.adquirienteNombre,
        adquirienteIdentificacion: campos.adquirienteIdentificacion,
        cufe: campos.cufe,
        cufeOrigen: campos.cufeOrigen,
        confianzaCampos: campos.confianzaCampos as unknown as Prisma.InputJsonValue,
        tipoDocumento: campos.tipoDocumento,
        elegibilidadTributaria: campos.elegibilidadTributaria,
        elegibilidadMotivo: campos.elegibilidadMotivo,
      },
    });
    return aDominio(fila);
  }

  /** Constitution Principio III: preserva la salida cruda del proveedor de extracción. */
  async registrarExtraccionCruda(facturaId: string, datos: ExtraccionCrudaInput): Promise<void> {
    await this.prisma.extraccionCruda.create({
      data: {
        facturaId,
        jsonCrudo: datos.jsonCrudo as Prisma.InputJsonValue,
        versionPrompt: datos.versionPrompt,
        versionModelo: datos.versionModelo,
        payloadQr: datos.payloadQr === null ? Prisma.DbNull : (datos.payloadQr as unknown as Prisma.InputJsonValue),
      },
    });
  }

  /**
   * Aplica una corrección manual a un campo (FR-011/FR-012): guarda el valor
   * extraído original (antes de sobrescribirlo) en `CorreccionManual` y
   * actualiza la Factura. Si el campo corregido alimenta la elegibilidad
   * (`tipoDocumento`, `adquirienteIdentificacion`, `medioPago`), recalcula y
   * persiste `elegibilidadTributaria`/`elegibilidadMotivo` en la misma
   * transacción (FR-017) — nunca queda un estado intermedio inconsistente.
   */
  async aplicarCorreccion(
    facturaId: string,
    usuarioId: string,
    campo: string,
    valorCorregido: string,
    identificacionesPropias: readonly string[],
  ): Promise<Factura> {
    const definicion = CAMPOS_CORREGIBLES[campo];
    if (!definicion) {
      throw new BadRequestException(`Campo no corregible: "${campo}"`);
    }

    // A soft-deleted invoice is "not found" for every write, same as for reads (FR-009).
    const actual = await this.prisma.factura.findFirst({ where: { id: facturaId, usuarioId, eliminadaEn: null } });
    if (!actual) {
      throw new NotFoundException(`Factura ${facturaId} no encontrada`);
    }

    const valorParseado = definicion.parsear(valorCorregido);
    const valorOriginalTexto = serializarValorOriginal(
      actual[definicion.columna as keyof FacturaPrisma],
    );

    // Sin `$transaction(async (tx) => ...)` propio, mismo motivo que
    // guardarResultadoExtraccion: `this.prisma` ya es el cliente de la
    // transacción externa activa, que no expone `$transaction`.
    await this.prisma.correccionManual.create({
      data: { facturaId, campo, valorExtraidoOriginal: valorOriginalTexto, valorCorregido },
    });

    const datosActualizacion: Prisma.FacturaUpdateInput = { [definicion.columna]: valorParseado };
    if (definicion.columna === 'comercioNombre') {
      datosActualizacion.comercioNombreNormalizado =
        typeof valorParseado === 'string' ? normalizarNombreComercio(valorParseado) : null;
    }

    let filaActualizada = await this.prisma.factura.update({
      where: { id: facturaId },
      data: datosActualizacion,
    });

    if (CAMPOS_QUE_AFECTAN_ELEGIBILIDAD.has(definicion.columna)) {
      const resultado = evaluarElegibilidad2026(
        {
          tipoDocumento: filaActualizada.tipoDocumento ?? 'desconocido',
          adquirienteIdentificacion: filaActualizada.adquirienteIdentificacion,
          medioPago: filaActualizada.medioPago,
        },
        identificacionesPropias,
      );
      filaActualizada = await this.prisma.factura.update({
        where: { id: facturaId },
        data: {
          elegibilidadTributaria: resultado.elegible,
          elegibilidadMotivo: resultado.motivo,
        },
      });
    }

    return aDominio(filaActualizada);
  }
}
