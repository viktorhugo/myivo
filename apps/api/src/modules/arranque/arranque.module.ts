import { Module } from '@nestjs/common';
import { ExtractionModule } from '../extraction/extraction.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { RecuperacionArranqueService } from './recuperacion-arranque.service';

/**
 * US4 (specs/007-despliegue-produccion) — ver recuperacion-arranque.service.ts.
 * `ExtractionModule` importado aparte (no solo vía `InvoicesModule`): este
 * módulo necesita `ExtractionQueueService` (auditoría S12) para reencolar,
 * y `InvoicesModule` no lo re-exporta — solo `FacturaRepository`,
 * `FileStorageService` y `DuplicateMatchingService`.
 */
@Module({
  imports: [InvoicesModule, ExtractionModule],
  providers: [RecuperacionArranqueService],
})
export class ArranqueModule {}
