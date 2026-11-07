import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ThrottlerGuard } from '@nestjs/throttler';
import { TransactionHost } from '@nestjs-cls/transactional';
import { unlink } from 'node:fs/promises';
import type { CorreccionManual, Factura, ItemFactura, MarcaPosibleDuplicado } from '@cufeo/domain';
import type { Response } from 'express';
import { mimeTypeDeArchivo } from '../../common/mime';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../auth/aislar-por-usuario';
import { SessionUsuarioGuard } from '../auth/guards/session-usuario.guard';
import { SinTransaccionAutomatica } from '../auth/rls-transaction.interceptor';
import { UsuarioId } from '../auth/usuario-id.decorator';
import { UsuarioService } from '../auth/usuario.service';
import { ExtractionQueueService } from '../extraction/extraction-queue.service';
import { corregirCamposSchema, normalizarCorrecciones } from './dto/corregir-campos.dto';
import { filtrarFacturasSchema } from './dto/filtrar-facturas.dto';
import { resolverDuplicadoSchema } from './dto/resolver-duplicado.dto';
import { DuplicateMatchingService, type MarcaPendienteConFacturas } from './duplicate-matching.service';
import { FacturaRepository, type ResultadoListado } from './factura.repository';
import { FileStorageService } from './file-storage.service';
import { ImagenWebService, TIPO_TRANSFORMACION_WEB } from './imagen-web.service';

export interface FacturaDetalle extends Factura {
  items: ItemFactura[];
  correcciones: CorreccionManual[];
}

@Controller('invoices')
@UseGuards(SessionUsuarioGuard)
export class InvoicesController {
  private readonly logger = new Logger(InvoicesController.name);

  constructor(
    private readonly facturaRepository: FacturaRepository,
    private readonly fileStorage: FileStorageService,
    private readonly extractionQueue: ExtractionQueueService,
    private readonly duplicateMatching: DuplicateMatchingService,
    private readonly imagenWeb: ImagenWebService,
    private readonly usuarioService: UsuarioService,
    private readonly txHost: TransactionHost<PrismaTransactionalAdapter>,
  ) {}

  /**
   * Guarda cada imagen de inmediato y crea una Factura en `recibida` por
   * archivo, de forma independiente entre sí (FR-001/FR-002/FR-003). La
   * extracción (US2, auditoría S12) se encola de inmediato pero SIN esperar
   * su resultado — un fallo de extracción posterior nunca afecta esta
   * respuesta.
   *
   * Auditoría S38: todas las copias a disco corren primero, en paralelo,
   * ANTES de abrir ninguna transacción — `@SinTransaccionAutomatica()` saca
   * esta ruta del wrap global de rls-transaction.interceptor.ts (que
   * envuelve todo el request por defecto), así que la copia lenta no
   * mantiene una conexión Postgres abierta sin necesidad. Recién después
   * abrimos una transacción propia, acotada a las escrituras reales (mismo
   * patrón que extraction.processor.ts, que tampoco hereda la del
   * interceptor por correr fire-and-forget).
   */
  @Post()
  @UseGuards(ThrottlerGuard)
  @UseInterceptors(FilesInterceptor('files'))
  @SinTransaccionAutomatica()
  async subir(
    @UploadedFiles() files: Express.Multer.File[],
    @UsuarioId() usuarioId: string,
  ): Promise<Factura[]> {
    if (!files || files.length === 0) {
      throw new BadRequestException('Debes adjuntar al menos un archivo');
    }

    try {
      const rutas = await Promise.all(
        files.map((file) => this.fileStorage.guardarOriginalDesdeArchivo(file.originalname, file.path)),
      );

      const facturas = await aislarPorUsuario(this.txHost, usuarioId, async () => {
        const creadas: Factura[] = [];
        for (const ruta of rutas) {
          creadas.push(await this.facturaRepository.crear(ruta, usuarioId));
        }
        return creadas;
      });

      await Promise.all(
        facturas.map((factura) =>
          this.extractionQueue.encolar(factura.id, usuarioId).catch((error: unknown) => {
            this.logger.error(
              `Encolar extracción falló para factura ${factura.id}`,
              error instanceof Error ? error.stack : String(error),
            );
          }),
        ),
      );

      return facturas;
    } finally {
      // Multer's temp copies are never the stored original; drop them even on failure.
      await Promise.all(files.map((file) => unlink(file.path).catch(() => undefined)));
    }
  }

  /**
   * Lista filtrable (FR-022): fechaDesde, fechaHasta, comercio, montoMin,
   * montoMax, tipoDocumento, elegibilidad, estado — todos combinables.
   * `sumaTotal` refleja el mismo filtro pero solo documentos en COP (FR-027).
   */
  @Get()
  async listar(@Query() query: unknown, @UsuarioId() usuarioId: string): Promise<ResultadoListado> {
    const filtros = filtrarFacturasSchema.parse(query);
    return this.facturaRepository.listar(filtros, usuarioId);
  }

  /** Detalle completo: campos extraídos, confianzaCampos, ítems y correcciones previas (FR-024). */
  @Get(':id')
  async obtener(@Param('id') id: string, @UsuarioId() usuarioId: string): Promise<FacturaDetalle> {
    const factura = await this.facturaRepository.obtenerPorId(id, usuarioId);
    if (!factura) {
      throw new NotFoundException(`Factura ${id} no encontrada`);
    }

    const [items, correcciones] = await Promise.all([
      this.facturaRepository.obtenerItems(id, usuarioId),
      this.facturaRepository.obtenerCorrecciones(id, usuarioId),
    ]);

    return { ...factura, items, correcciones };
  }

  /**
   * Sirve el byte-stream original sin importar el `estado` de la factura —
   * el fallo de un procesamiento posterior nunca implica pérdida del archivo.
   *
   * `?variant=web` devuelve en cambio una rendición JPEG apta para navegador:
   * las fotos de iPhone llegan en HEIC y ningún navegador las renderiza. El
   * original permanece intacto y siempre accesible sin el parámetro
   * (constitution Principio I).
   */
  @Get(':id/image')
  async imagen(
    @Param('id') id: string,
    @Query('variant') variant: string | undefined,
    @UsuarioId() usuarioId: string,
    @Res() res: Response,
  ): Promise<void> {
    const factura = await this.facturaRepository.obtenerPorId(id, usuarioId);
    if (!factura) {
      throw new NotFoundException(`Factura ${id} no encontrada`);
    }

    if (variant === TIPO_TRANSFORMACION_WEB) {
      const imagen = await this.imagenWeb.obtenerParaNavegador(
        factura.id,
        usuarioId,
        factura.rutaImagenOriginal,
        factura.derivados,
      );
      res.setHeader('Content-Type', imagen.mimeType);
      res.send(imagen.contenido);
      return;
    }

    const contenido = await this.fileStorage.leer(factura.rutaImagenOriginal);
    res.setHeader('Content-Type', mimeTypeDeArchivo(factura.rutaImagenOriginal));
    res.send(contenido);
  }

  /**
   * Corrige uno o más campos extraídos (FR-011/FR-012). Cada corrección crea
   * su propio registro `CorreccionManual`, diferenciado del valor extraído.
   */
  @Patch(':id/fields')
  async corregirCampos(
    @Param('id') id: string,
    @Body() body: unknown,
    @UsuarioId() usuarioId: string,
  ): Promise<FacturaDetalle> {
    const correcciones = normalizarCorrecciones(corregirCamposSchema.parse(body));
    const identificacionesPropias = await this.usuarioService.identificacionesDe(usuarioId);

    for (const correccion of correcciones) {
      await this.facturaRepository.aplicarCorreccion(
        id,
        usuarioId,
        correccion.campo,
        correccion.valorCorregido,
        identificacionesPropias,
      );
    }

    return this.obtener(id, usuarioId);
  }

  /**
   * Soft-delete (FR-009/FR-029, constitution Principio I): nunca usa el verbo
   * HTTP DELETE — es una transición de estado, no una operación destructiva
   * sobre el recurso (contracts/api.md). Idempotente: eliminar una factura ya
   * eliminada responde 404 en vez de un segundo efecto.
   */
  @Post(':id/delete')
  async eliminar(@Param('id') id: string, @UsuarioId() usuarioId: string): Promise<Factura> {
    const factura = await this.facturaRepository.eliminar(id, usuarioId);
    if (!factura) {
      throw new NotFoundException(`Factura ${id} no encontrada`);
    }
    return factura;
  }

  /**
   * Reintenta/reprocesa la extracción de una factura en `fallida` (FR-013),
   * `necesita_revisión`, o `extraída` — este último par permite volver a
   * extraer cuando algo externo a la extracción cambió (p. ej. la
   * identificación propia configurada) sin borrar y resubir el archivo
   * (specs/005-captura-pdf-facturas). No aplica a otros estados. Despacha sin
   * esperar — igual que `subir()` — y transiciona a `procesando` antes de
   * responder: si esperara el resultado completo, la respuesta nunca
   * reflejaría el estado intermedio y el frontend jamás vería "procesando",
   * solo el resultado final.
   */
  @Post(':id/reprocess')
  @UseGuards(ThrottlerGuard)
  async reprocesar(@Param('id') id: string, @UsuarioId() usuarioId: string): Promise<Factura> {
    const factura = await this.facturaRepository.obtenerPorId(id, usuarioId);
    if (!factura) {
      throw new NotFoundException(`Factura ${id} no encontrada`);
    }
    const ESTADOS_REPROCESABLES: readonly Factura['estado'][] = ['fallida', 'necesita_revisión', 'extraída'];
    if (!ESTADOS_REPROCESABLES.includes(factura.estado)) {
      throw new BadRequestException(
        `No se puede reprocesar una factura en estado "${factura.estado}"`,
      );
    }

    const enProceso = await this.facturaRepository.actualizarEstado(id, usuarioId, 'procesando');

    try {
      await this.extractionQueue.encolar(id, usuarioId);
    } catch (error) {
      this.logger.error(
        `Encolar reintento de extracción falló para factura ${id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return enProceso;
  }

  /** Marcas de posible duplicado en `pendiente_confirmacion`, cada una con las dos facturas candidatas (FR-020). */
  @Get('duplicates/pending')
  async duplicadosPendientes(@UsuarioId() usuarioId: string): Promise<MarcaPendienteConFacturas[]> {
    return this.duplicateMatching.obtenerPendientes(usuarioId);
  }

  /** Resuelve una marca pendiente: "duplicado" la confirma, "distinto" la descarta — no bloquea el resto de un lote (FR-020/FR-021). */
  @Post('duplicates/:id/resolve')
  async resolverDuplicado(
    @Param('id') id: string,
    @Body() body: unknown,
    @UsuarioId() usuarioId: string,
  ): Promise<MarcaPosibleDuplicado> {
    const { resolucion } = resolverDuplicadoSchema.parse(body);
    return this.duplicateMatching.resolver(id, usuarioId, resolucion);
  }
}
