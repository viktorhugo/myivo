import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectTransaction, TransactionHost } from '@nestjs-cls/transactional';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env.schema';
import { aislarPorUsuario, type PrismaTransactionalAdapter } from '../auth/aislar-por-usuario';
import { ExtractionQueueService } from '../extraction/extraction-queue.service';

/**
 * US4 (specs/007-despliegue-produccion, FR-015/FR-016): al arrancar, ninguna
 * factura debe quedar indefinidamente atascada por una interrupción previa
 * (reinicio, redespliegue, caída).
 *
 * Auditoría S12: antes esto marcaba `procesando -> fallida` directo — con la
 * cola persistente (extraction-queue.service.ts) el trabajo real no se
 * perdió, solo el proceso que lo estaba corriendo; lo correcto es reencolarlo
 * para que se reintente, no darlo por perdido. Cubre `recibida` además de
 * `procesando`: una factura puede quedar en `recibida` si el proceso murió
 * entre crearla y encolar su extracción (invoices.controller.ts). Si la
 * extracción vuelve a fallar de verdad, `ExtractionProcessor.procesar()` la
 * deja en `fallida` igual que siempre — esto no cambia ese camino.
 *
 * `usuarios` no tiene RLS (data-model.md § Aislamiento a dos capas, solo
 * `facturas` y sus dependientes lo tienen) — listarlos es una lectura
 * directa. Por cada cuenta, el barrido de sus facturas atascadas sí corre
 * dentro de `aislarPorUsuario` (mismo helper que ya usa
 * ExtractionProcessor), respetando RLS igual que cualquier otra operación.
 */
@Injectable()
export class RecuperacionArranqueService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RecuperacionArranqueService.name);
  private readonly procesaLaCola: boolean;

  constructor(
    @InjectTransaction() private readonly prisma: PrismaClient,
    private readonly extractionQueue: ExtractionQueueService,
    private readonly txHost: TransactionHost<PrismaTransactionalAdapter>,
    configService: ConfigService<Env, true>,
  ) {
    this.procesaLaCola = configService.get('EXTRACTION_WORKER_ENABLED', { infer: true });
  }

  async onApplicationBootstrap(): Promise<void> {
    // El barrido es parte del rol de worker: reencola trabajo perdido para
    // que alguien lo procese. Un proceso que solo sirve la API no debe
    // hacerlo — reencolaría las facturas atascadas de TODAS las cuentas, y
    // las tomaría el worker de otro proceso con otra configuración.
    if (!this.procesaLaCola) {
      // Dicho en voz alta a propósito: si TODOS los procesos tienen el worker
      // apagado, las facturas que quedaron atascadas en una corrida anterior
      // no las recupera nadie. Sin esta línea ese modo de falla no se ve en
      // los logs — el servicio de la cola avisa que no procesa, pero no que
      // además se salteó el barrido.
      this.logger.log(
        'EXTRACTION_WORKER_ENABLED=false: se omite el barrido de recuperación; otro proceso con el worker activo debe hacerlo',
      );
      return;
    }

    const usuarios = await this.prisma.user.findMany({ select: { id: true } });

    for (const { id: usuarioId } of usuarios) {
      // Una cuenta con datos inconsistentes nunca debe impedir que el resto
      // se recupere, ni tumbar el arranque del sistema entero.
      try {
        await this.recuperarFacturasDeUsuario(usuarioId);
      } catch (error) {
        this.logger.error(
          `Recuperación al arranque falló para la cuenta ${usuarioId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  private async recuperarFacturasDeUsuario(usuarioId: string): Promise<void> {
    const atascadas = await aislarPorUsuario(this.txHost, usuarioId, () =>
      this.prisma.factura.findMany({
        where: { usuarioId, estado: { in: ['recibida', 'procesando'] }, eliminadaEn: null },
        select: { id: true, estado: true },
      }),
    );

    for (const { id: facturaId, estado } of atascadas) {
      await this.extractionQueue.encolar(facturaId, usuarioId);

      // FR-016: registro estructurado del evento de recuperación —
      // data-model.md § Evento de recuperación al arranque. Es log, no una
      // tabla nueva: el requisito pide explícitamente "queda registrada en
      // el log del sistema", no en la base de datos.
      this.logger.warn({
        evento: 'recuperacion_arranque',
        facturaId,
        usuarioId,
        estadoOrigen: estado,
        accion: 'reencolada',
      });
    }
  }
}
