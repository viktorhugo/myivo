import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TransactionHost } from '@nestjs-cls/transactional';
import {
  clasificarDocumento,
  evaluarElegibilidad2026,
  PAYLOAD_QR_SIN_DATOS,
  UMBRAL_CONFIANZA_BAJA,
  validarExtraccion,
  verificarCuadreMonetario,
  type CufeOrigen,
  type DocumentoFactura,
  type ExtractedInvoiceData,
  type Factura,
  type InvoiceExtractor,
} from '@cufeo/domain';
import type { Env } from '../../config/env.schema';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../auth/aislar-por-usuario';
import { UsuarioService } from '../auth/usuario.service';
import { DuplicateMatchingService } from '../invoices/duplicate-matching.service';
import { FacturaRepository } from '../invoices/factura.repository';
import { FileStorageService } from '../invoices/file-storage.service';
import { decodificarQrDeFactura } from './cufe-decoder';
import { crearDocumentoFactura } from './documento-factura';
import { esErrorTransitorio } from './errores-transitorios';
import { VERSION_PROMPT_EXTRACCION } from './extraction-prompt';
import { INVOICE_EXTRACTOR } from './invoice-extractor.token';

/**
 * Orquestador de extracción (T031): toma una Factura en `recibida` (o
 * `fallida`, en un reintento — ambas transicionan a `procesando`), invoca el
 * extractor + el decodificador de CUFE, verifica el cuadre monetario, y
 * transiciona el estado según el resultado.
 *
 * No lo llama el controller directo (T031) — lo invoca el worker de
 * `extraction-queue.service.ts` (auditoría S12) al tomar el trabajo de la
 * cola; para cuando corre, la request HTTP que lo encoló (y la transacción
 * de rls-transaction.interceptor.ts que la envolvía) ya terminó hace rato.
 * Por eso abre sus propias transacciones con aislarPorUsuario() en vez de
 * heredar ninguna — specs/006-multi-usuario research.md § 3.
 *
 * FR-011 (`EXTRACTION_MAX_CONCURRENCY`) ya no se aplica acá con un semáforo
 * propio: lo impone la cola (`localConcurrency` en extraction-queue.service.ts,
 * auditoría F1). Un semáforo DESPUÉS de tomar el trabajo era peor que
 * inútil — pg-boss ya lo había marcado `active` y su `expireInSeconds`
 * corría mientras el trabajo esperaba un turno en memoria, así que un lote
 * grande podía vencer trabajos que ni siquiera habían empezado.
 *
 * Las transacciones son varias, no una sola para todo el método: la
 * transición a `procesando` debe quedar visible (COMMIT) de inmediato, antes
 * de la llamada lenta al proveedor de extracción — si todo fuera una sola
 * transacción, nadie vería "procesando" hasta que la extracción completa
 * terminara, rompiendo el propósito ya documentado de esa transición
 * intermedia (ver `procesar()` más abajo).
 */
@Injectable()
export class ExtractionProcessor {
  private readonly logger = new Logger(ExtractionProcessor.name);

  private readonly versionModelo: string;

  constructor(
    @Inject(INVOICE_EXTRACTOR) private readonly extractor: InvoiceExtractor,
    private readonly facturaRepository: FacturaRepository,
    private readonly fileStorage: FileStorageService,
    private readonly duplicateMatching: DuplicateMatchingService,
    private readonly usuarioService: UsuarioService,
    private readonly txHost: TransactionHost<PrismaTransactionalAdapter>,
    configService: ConfigService<Env, true>,
  ) {
    const proveedor = configService.get('EXTRACTION_PROVIDER', { infer: true });
    const modelo = configService.get('EXTRACTION_MODEL', { infer: true });
    this.versionModelo = `${proveedor}:${modelo}`;
  }

  /**
   * Lanza SOLO ante un fallo transitorio (auditoría F3: rate limit,
   * sobrecarga o corte de red — ver errores-transitorios.ts), para que el
   * worker de la cola lo propague y pg-boss reintente con backoff dejando la
   * factura en `procesando`. Cualquier otro fallo termina en `fallida`
   * (FR-013) sin lanzar, igual que antes.
   *
   * Antes esto decía "nunca lanza", pero la primera transacción de abajo
   * quedaba fuera del try/catch: un fallo ahí ya se propagaba igual, en
   * contra de lo que prometía el comentario. Ahora toda la secuencia está
   * cubierta y la clasificación decide quién se propaga.
   *
   * La transición a `procesando` es condicional: si el llamador ya la hizo
   * (p. ej. `POST /invoices/:id/reprocess`, que transiciona antes de
   * responder para que el frontend vea el estado intermedio en vez de solo
   * el resultado final), repetirla lanzaría por ser `procesando -> procesando`,
   * una transición no definida en la máquina de estados.
   */
  async procesar(facturaId: string, usuarioId: string): Promise<void> {
    let actual: Factura | null;
    try {
      actual = await aislarPorUsuario(this.txHost, usuarioId, async () => {
        const factura = await this.facturaRepository.obtenerPorId(facturaId, usuarioId);
        if (factura && factura.estado !== 'procesando') {
          await this.facturaRepository.actualizarEstado(facturaId, usuarioId, 'procesando');
        }
        return factura;
      });
    } catch (error) {
      return this.manejarFallo(facturaId, usuarioId, error);
    }

    return this.procesarExtraccion(facturaId, usuarioId, actual);
  }

  private async procesarExtraccion(
    facturaId: string,
    usuarioId: string,
    actual: Factura | null,
  ): Promise<void> {
    try {
      const factura =
        actual ??
        (await aislarPorUsuario(this.txHost, usuarioId, () =>
          this.facturaRepository.obtenerPorId(facturaId, usuarioId),
        ));
      if (!factura) {
        throw new Error(`Factura ${facturaId} no encontrada`);
      }

      const original = await this.fileStorage.leer(factura.rutaImagenOriginal);
      // El documento viaja completo (bytes originales + tipo) hasta el puerto:
      // un PDF conserva así su capa de texto, que es el dato exacto que el
      // emisor reportó. Quien necesite la imagen la pide con `.imagen()`, y
      // el PDF se rasteriza a lo sumo una vez por documento aunque el QR y el
      // extractor la pidan en paralelo (ver documento-factura.ts).
      const documento = crearDocumentoFactura(original);

      const [datos, qr, identificacionesPropias] = await Promise.all([
        this.extraerYValidar(documento),
        decodificarQrDeFactura(documento),
        // Reemplaza MIS_IDENTIFICACIONES: propia de cada cuenta (FR-007).
        // Fuera de cualquier transacción — User no tiene RLS (data-model.md
        // § Aislamiento a dos capas, solo Factura y dependientes lo tienen).
        this.usuarioService.identificacionesDe(usuarioId),
      ]);

      await aislarPorUsuario(this.txHost, usuarioId, async () => {
        // FR-028/FR-010 (specs/002-rediseno-visual-web US3): una foto con más de
        // un documento de compra queda marcada, no mezclada — ningún campo
        // extraído se persiste, el usuario recaptura cada documento por separado.
        if (datos.múltiplesDocumentos) {
          await this.facturaRepository.actualizarEstado(facturaId, usuarioId, 'varias_facturas');
          return;
        }

        const { cufe, cufeOrigen } = this.resolverCufe(qr?.payload.cufe ?? null, datos.cufeImpreso);

        // Clasificación tributaria (US3, constitution Principio IV): reglas
        // determinísticas del dominio, nunca una opinión del LLM.
        const tipoDocumento = clasificarDocumento({
          cufe,
          comercioNombre: datos.comercioNombre,
          totalCentavos: datos.totalCentavos,
          items: datos.items,
        });
        const elegibilidad = evaluarElegibilidad2026(
          { tipoDocumento, adquirienteIdentificacion: datos.adquirienteIdentificacion, medioPago: datos.medioPago },
          identificacionesPropias,
        );

        await this.facturaRepository.guardarResultadoExtraccion(
          facturaId,
          usuarioId,
          {
            comercioNombre: datos.comercioNombre,
            comercioNIT: datos.comercioNIT,
            fechaHoraCompra: datos.fechaHoraCompra ? new Date(datos.fechaHoraCompra) : null,
            moneda: datos.moneda,
            subtotalCentavos: datos.subtotalCentavos,
            ivaPorTarifa: datos.ivaPorTarifa,
            impuestoConsumoCentavos: datos.impuestoConsumoCentavos,
            propinaCentavos: datos.propinaCentavos,
            totalCentavos: datos.totalCentavos,
            medioPago: datos.medioPago,
            adquirienteNombre: datos.adquirienteNombre,
            adquirienteIdentificacion: datos.adquirienteIdentificacion,
            cufe,
            cufeOrigen,
            confianzaCampos: datos.confianzaCampos,
            tipoDocumento,
            elegibilidadTributaria: elegibilidad.elegible,
            elegibilidadMotivo: elegibilidad.motivo,
          },
          datos.items.map((item) => ({
            descripcion: item.descripcion,
            cantidad: item.cantidad,
            valorUnitarioCentavos: item.valorUnitarioCentavos,
            valorTotalCentavos: item.valorTotalCentavos,
            nivelConfianza: item.confianza,
          })),
        );

        await this.facturaRepository.registrarExtraccionCruda(facturaId, {
          jsonCrudo: datos,
          versionPrompt: VERSION_PROMPT_EXTRACCION,
          versionModelo: this.versionModelo,
          // Se guarda el payload completo, no solo el CUFE que termina en la
          // Factura: es la única forma de auditar después qué traía el QR de
          // verdad y de medir cuánto de una factura se puede resolver sin
          // modelo (S9 del documento de la feature).
          //
          // Sin QR legible va el payload vacío, NO `null`: `null` queda
          // reservado para las filas anteriores a que esta columna existiera.
          // Con `null` en los dos casos no se podría distinguir "se buscó y no
          // había nada" de "nunca se registró".
          payloadQr: qr?.payload ?? PAYLOAD_QR_SIN_DATOS,
        });

        const necesitaRevision = this.necesitaRevision(datos, cufeOrigen);
        await this.facturaRepository.actualizarEstado(
          facturaId,
          usuarioId,
          necesitaRevision ? 'necesita_revisión' : 'extraída',
        );
      });

      // Auditoría S13 — fuera de la transacción de arriba, en la suya propia,
      // DESPUÉS de que esa ya hizo COMMIT: un try/catch de JS no "des-aborta"
      // una transacción de Postgres — si detectarYRegistrar() fallara dentro
      // de la misma transacción que guardó el resultado, Postgres la deja
      // abortada igual (cualquier sentencia que falle tumba el resto de la
      // transacción), y el COMMIT final deshace también guardarResultadoExtraccion/
      // registrarExtraccionCruda/actualizarEstado de arriba, pese al catch.
      // Separarla es lo único que de verdad cumple FR-021 (un fallo acá nunca
      // tumba una extracción que sí funcionó).
      if (!datos.múltiplesDocumentos) {
        try {
          await aislarPorUsuario(this.txHost, usuarioId, () =>
            this.duplicateMatching.detectarYRegistrar(facturaId, usuarioId),
          );
        } catch (errorDuplicados) {
          this.logger.error(
            `Detección de duplicados falló para factura ${facturaId}`,
            errorDuplicados instanceof Error ? errorDuplicados.stack : String(errorDuplicados),
          );
        }
      }
    } catch (error) {
      await this.manejarFallo(facturaId, usuarioId, error);
    }
  }

  /**
   * Auditoría F3. Un fallo transitorio se propaga tal cual: el worker de la
   * cola lo deja subir y pg-boss reintenta con backoff, con la factura
   * todavía en `procesando` — marcarla `fallida` acá le mentiría al usuario
   * sobre algo que el sistema va a reintentar solo. Cuando se acaban los
   * reintentos, el trabajo cae en la cola de fallidos y recién ahí se marca
   * `fallida` (ver extraction-queue.service.ts).
   */
  private async manejarFallo(facturaId: string, usuarioId: string, error: unknown): Promise<void> {
    const transitorio = esErrorTransitorio(error);
    this.logger.error(
      `Extracción ${transitorio ? 'con fallo transitorio (se reintenta)' : 'fallida'} para factura ${facturaId}`,
      error instanceof Error ? error.stack : String(error),
    );

    if (transitorio) {
      throw error;
    }

    await aislarPorUsuario(this.txHost, usuarioId, () =>
      this.facturaRepository.actualizarEstado(facturaId, usuarioId, 'fallida'),
    );
  }

  private async extraerYValidar(documento: DocumentoFactura): Promise<ExtractedInvoiceData> {
    const crudo = await this.extractor.extract(documento);
    // Segunda capa de validación (constitution Principio III): el dominio no
    // asume que un adaptador concreto respetó el contrato del puerto, más
    // allá de la validación de forma que ya haya hecho la API del proveedor.
    return validarExtraccion(crudo);
  }

  private resolverCufe(
    cufePorQr: string | null,
    cufeImpreso: string | null,
  ): { cufe: string | null; cufeOrigen: CufeOrigen | null } {
    if (cufePorQr) {
      return { cufe: cufePorQr, cufeOrigen: 'qr' };
    }
    if (cufeImpreso) {
      return { cufe: cufeImpreso, cufeOrigen: 'ocr_respaldo' };
    }
    return { cufe: null, cufeOrigen: null };
  }

  private necesitaRevision(datos: ExtractedInvoiceData, cufeOrigen: CufeOrigen | null): boolean {
    const cuadre = verificarCuadreMonetario(datos);
    if (!cuadre.cuadra) {
      return true;
    }
    if (cufeOrigen === 'ocr_respaldo') {
      // FR-008: el CUFE de respaldo (no leído de QR) siempre implica confianza reducida.
      return true;
    }
    const confianzas = [
      ...Object.values(datos.confianzaCampos),
      ...datos.items.map((item) => item.confianza),
    ];
    return confianzas.some((valor) => valor < UMBRAL_CONFIANZA_BAJA);
  }
}
