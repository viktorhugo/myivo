import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PgBoss } from 'pg-boss';
import type { Env } from '../../config/env.schema';
import { ExtractionProcessor } from './extraction.processor';

export const COLA_EXTRACCION = 'extraccion-factura';

export interface TrabajoExtraccion {
  facturaId: string;
  usuarioId: string;
}

/**
 * Auditoría S12 — cola persistente sobre el mismo Postgres (pg-boss, sin
 * infraestructura nueva: usa `DATABASE_URL`), reemplaza el despacho
 * "fire-and-forget" directo que había antes (`extractionProcessor.procesar(id,
 * usuarioId).catch(...)` llamado sin esperar desde el controller). Si el
 * proceso se reinicia a mitad de una extracción, el trabajo sigue en la
 * tabla de pg-boss y se retoma solo — antes se perdía sin dejar rastro.
 *
 * `ExtractionProcessor.procesar()` nunca lanza (ver su propio comentario):
 * siempre termina en un estado final de Factura (extraída/necesita_revisión/
 * fallida/varias_facturas). Por eso el handler de abajo tampoco lanza en el
 * camino normal — el "éxito" del trabajo para pg-boss solo certifica que el
 * proceso no murió a mitad de camino, nunca que la extracción haya salido
 * bien; eso ya lo decide el estado de la Factura, no pg-boss. El reintento de
 * pg-boss (`retryLimit`/`retryBackoff`) protege justo el caso que antes no
 * existía: un crash del proceso deja el trabajo "activo" hasta que vence
 * `expireInSeconds`, y recién ahí pg-boss lo marca para reintento.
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

  constructor(
    private readonly extractionProcessor: ExtractionProcessor,
    configService: ConfigService<Env, true>,
  ) {
    this.boss = new PgBoss({ connectionString: configService.get('DATABASE_URL', { infer: true }) });
  }

  async onModuleInit(): Promise<void> {
    this.boss.on('error', (error) =>
      this.logger.error('pg-boss', error instanceof Error ? error.stack : String(error)),
    );
    await this.boss.start();
    // Idempotente (pg-boss hace `ON CONFLICT DO NOTHING` internamente) — hace
    // falta llamarlo explícitamente, `work()`/`send()` no crean la cola solos.
    await this.boss.createQueue(COLA_EXTRACCION);
    await this.boss.work<TrabajoExtraccion>(COLA_EXTRACCION, async (trabajos) => {
      for (const trabajo of trabajos) {
        await this.extractionProcessor.procesar(trabajo.data.facturaId, trabajo.data.usuarioId);
      }
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 30_000 });
  }

  /**
   * `expireInSeconds` generoso: una extracción real llama a un proveedor LLM
   * y puede tardar bastante — un valor corto marcaría como "colgado" (y
   * dispararía un reintento duplicado) un trabajo que en realidad sigue
   * corriendo bien.
   */
  async encolar(facturaId: string, usuarioId: string): Promise<void> {
    await this.boss.send(
      COLA_EXTRACCION,
      { facturaId, usuarioId } satisfies TrabajoExtraccion,
      { retryLimit: 2, retryBackoff: true, expireInSeconds: 300 },
    );
  }
}
