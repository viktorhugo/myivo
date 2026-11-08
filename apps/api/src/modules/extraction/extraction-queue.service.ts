import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TransactionHost } from '@nestjs-cls/transactional';
import { PgBoss } from 'pg-boss';
import type { Env } from '../../config/env.schema';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../auth/aislar-por-usuario';
import { FacturaRepository } from '../invoices/factura.repository';
import { TIMEOUT_PROVEEDOR_MS } from './extraction-adapter-shared';
import { ExtractionProcessor } from './extraction.processor';

/**
 * Los nombres de las dos colas se derivan de `EXTRACTION_QUEUE_NAME`, no son
 * constantes: dos procesos que comparten base pero corren código distinto
 * necesitan colas separadas, o cada uno procesaría los trabajos del otro con
 * su propia versión del pipeline. El default conserva el nombre vigente.
 *
 * Por qué el default termina en `-v2` (auditoría F4): la cola necesita
 * `policy: 'exclusive'` para que `singletonKey` deduplique de verdad, y la
 * política es inmutable — `createQueue` hace `ON CONFLICT DO NOTHING` y
 * `updateQueue` ni siquiera acepta `policy` (verificado en pg-boss 12.38.1:
 * plans.js `create_queue`, types.d.ts `UpdateQueueOptions`). Una cola ya
 * creada con la política vieja se quedaría en `standard` para siempre y la
 * deduplicación fallaría en silencio. Un nombre nuevo evitó eso sin borrar
 * nada: los trabajos que hayan quedado en la cola vieja los reencola solo el
 * barrido de arranque (recuperacion-arranque.service.ts), que los busca por
 * estado en la tabla `facturas`, no en la cola.
 */
function nombresDeCola(base: string): { principal: string; fallida: string } {
  return { principal: base, fallida: `${base}-fallida` };
}

export interface TrabajoExtraccion {
  facturaId: string;
  usuarioId: string;
}

/**
 * Tope de vida del trabajo, deliberadamente por encima del peor caso real:
 * 3 intentos del SDK (1 + 2 reintentos internos) × TIMEOUT_PROVEEDOR_MS, más
 * margen para decodificar la imagen y escribir en la base.
 */
const EXPIRACION_TRABAJO_SEGUNDOS = (TIMEOUT_PROVEEDOR_MS / 1000) * 3 + 120;

/**
 * Auditoría S12 — cola persistente sobre el mismo Postgres (pg-boss, sin
 * infraestructura nueva: usa `DATABASE_URL`), reemplaza el despacho
 * "fire-and-forget" directo que había antes (`extractionProcessor.procesar(id,
 * usuarioId).catch(...)` llamado sin esperar desde el controller). Si el
 * proceso se reinicia a mitad de una extracción, el trabajo sigue en la
 * tabla de pg-boss y se retoma solo — antes se perdía sin dejar rastro.
 *
 * `ExtractionProcessor.procesar()` solo lanza ante un fallo transitorio
 * (auditoría F3): el handler de abajo deja que suba y pg-boss reintenta con
 * backoff, con la factura todavía en `procesando`. Cualquier otro fallo lo
 * resuelve el processor dejando la factura en `fallida` sin lanzar — el
 * "éxito" del trabajo para pg-boss nunca significa que la extracción haya
 * salido bien, eso lo dice el estado de la Factura. Cuando los reintentos se
 * agotan, el trabajo cae en la cola de fallidos y ahí se marca
 * `fallida`.
 *
 * pg-boss usa el rol real de conexión (`DATABASE_URL`), no `cufeo_app` (ver
 * aislar-por-usuario.ts) — crea y mantiene su propio schema (`pgboss`),
 * ajeno a las tablas con RLS de la aplicación. El trabajo en sí sigue
 * corriendo dentro de `aislarPorUsuario` (vía ExtractionProcessor), igual que
 * antes del cambio a cola.
 */
@Injectable()
export class ExtractionQueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(ExtractionQueueService.name);
  private readonly boss: PgBoss;
  private readonly concurrencia: number;
  private readonly procesaLaCola: boolean;
  /** Cola de la que este proceso encola y, si tiene el rol, toma trabajos. */
  readonly nombreDeCola: string;
  private readonly nombreDeColaFallida: string;

  constructor(
    private readonly extractionProcessor: ExtractionProcessor,
    private readonly facturaRepository: FacturaRepository,
    private readonly txHost: TransactionHost<PrismaTransactionalAdapter>,
    configService: ConfigService<Env, true>,
  ) {
    this.boss = new PgBoss({ connectionString: configService.get('DATABASE_URL', { infer: true }) });
    this.concurrencia = configService.get('EXTRACTION_MAX_CONCURRENCY', { infer: true });
    this.procesaLaCola = configService.get('EXTRACTION_WORKER_ENABLED', { infer: true });
    const colas = nombresDeCola(configService.get('EXTRACTION_QUEUE_NAME', { infer: true }));
    this.nombreDeCola = colas.principal;
    this.nombreDeColaFallida = colas.fallida;
  }

  async onModuleInit(): Promise<void> {
    this.boss.on('error', (error) =>
      this.logger.error('pg-boss', error instanceof Error ? error.stack : String(error)),
    );
    await this.boss.start();
    // Idempotente (pg-boss hace `ON CONFLICT DO NOTHING` internamente) — hace
    // falta llamarlo explícitamente, `work()`/`send()` no crean la cola solos.
    await this.boss.createQueue(this.nombreDeColaFallida);
    await this.boss.createQueue(this.nombreDeCola, {
      // Con `exclusive`, un `singletonKey` repetido no entra mientras el
      // anterior siga vivo (índice único sobre (name, singleton_key) para
      // estados <= active, o sea created/retry/active) — es lo que impide
      // que el barrido de arranque duplique un trabajo que sigue corriendo.
      policy: 'exclusive',
      deadLetter: this.nombreDeColaFallida,
    });
    await this.verificarPoliticaDeCola();

    // Encolar (`send`) funciona siempre; tomar trabajos (`work`) solo si este
    // proceso tiene el rol de worker. Dos procesos con worker sobre la misma
    // cola se roban trabajos entre sí, y cada uno los procesa con SU propia
    // configuración de extracción — exactamente el problema que tenían los
    // tests e2e, donde ocho apps en paralelo compartían esta cola y el
    // trabajo de un archivo lo tomaba el worker de otro.
    if (!this.procesaLaCola) {
      this.logger.log(
        'EXTRACTION_WORKER_ENABLED=false: este proceso encola extracciones pero no las procesa',
      );
      return;
    }

    // `localConcurrency` es la única barrera de concurrencia (auditoría F1):
    // sin esto pg-boss trae de a 1 trabajo por vez (su default), y toda la
    // extracción corría en serie por más que EXTRACTION_MAX_CONCURRENCY
    // dijera otra cosa. Acotar acá (y no después de tomar el trabajo) es lo
    // correcto: un trabajo no fetcheado no consume su `expireInSeconds`.
    await this.boss.work<TrabajoExtraccion>(
      this.nombreDeCola,
      { localConcurrency: this.concurrencia },
      async (trabajos) => {
        for (const trabajo of trabajos) {
          await this.extractionProcessor.procesar(trabajo.data.facturaId, trabajo.data.usuarioId);
        }
      },
    );

    await this.boss.work<TrabajoExtraccion>(this.nombreDeColaFallida, async (trabajos) => {
      for (const { data } of trabajos) {
        this.logger.error(
          `Extracción agotó sus reintentos para factura ${data.facturaId} — se marca fallida`,
        );
        await aislarPorUsuario(this.txHost, data.usuarioId, () =>
          this.facturaRepository.actualizarEstado(data.facturaId, data.usuarioId, 'fallida'),
        );
      }
    });
  }

  /**
   * La política de una cola ya creada es inmutable (ver nombresDeCola). Si
   * por lo que sea esta cola existiera con otra política, la deduplicación
   * por `singletonKey` no haría nada — mejor decirlo fuerte en el log que
   * dejar que falle en silencio y pagar extracciones duplicadas.
   */
  private async verificarPoliticaDeCola(): Promise<void> {
    const cola = await this.boss.getQueue(this.nombreDeCola);
    if (cola && cola.policy !== 'exclusive') {
      this.logger.error(
        `La cola ${this.nombreDeCola} existe con policy="${cola.policy}" en vez de "exclusive": ` +
          'la deduplicación por singletonKey NO está activa y una factura puede extraerse dos veces. ' +
          'Para corregirlo hay que borrar la cola (deleteQueue) con el sistema detenido, o usar un nombre nuevo.',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 30_000 });
  }

  /**
   * `singletonKey` = la factura (auditoría F4): con la política `exclusive`
   * de la cola, encolar dos veces la misma factura mientras la primera sigue
   * viva no crea un segundo trabajo. Sin esto, el barrido de arranque
   * duplicaba extracciones que todavía estaban corriendo — doble costo de
   * LLM, y un segundo intento sobre una factura ya terminal fallaba la
   * transición (409) y se reintentaba al pedo.
   *
   * `expireInSeconds` tiene que ser MAYOR que lo que puede tardar el trabajo
   * completo, o pg-boss lo da por colgado y lanza un duplicado mientras el
   * primero sigue vivo. El peor caso lo manda el proveedor:
   * TIMEOUT_PROVEEDOR_MS por intento × los reintentos internos del SDK, más
   * la decodificación de la imagen y las consultas. Antes eran 300 s con un
   * timeout de SDK de 10 min por defecto: el trabajo vencía antes que la
   * llamada que estaba esperando.
   */
  async encolar(facturaId: string, usuarioId: string): Promise<void> {
    await this.boss.send(this.nombreDeCola, { facturaId, usuarioId } satisfies TrabajoExtraccion, {
      retryLimit: 2,
      retryBackoff: true,
      expireInSeconds: EXPIRACION_TRABAJO_SEGUNDOS,
      singletonKey: facturaId,
    });
  }
}
