import { forwardRef, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { InvoiceExtractor } from '@cufeo/domain';
import type { Env } from '../../config/env.schema';
import { InvoicesModule } from '../invoices/invoices.module';
import { REGISTRO_MOTORES } from './registro-motores';
import { ExtractionProcessor } from './extraction.processor';
import { ExtractionQueueService } from './extraction-queue.service';
import { INVOICE_EXTRACTOR } from './invoice-extractor.token';

/**
 * Resuelve el motor que `EXTRACTION_ENGINE` nombró y lo expone detrás del
 * puerto `InvoiceExtractor`. El módulo ya no conoce ningún motor concreto: la
 * lista vive en `registro-motores.ts` y agregar uno no toca este archivo.
 */
function crearExtractor(configService: ConfigService<Env, true>): InvoiceExtractor {
  const motor = configService.get('EXTRACTION_ENGINE', { infer: true });
  return REGISTRO_MOTORES[motor](configService);
}

@Module({
  imports: [forwardRef(() => InvoicesModule)],
  providers: [
    {
      provide: INVOICE_EXTRACTOR,
      useFactory: crearExtractor,
      inject: [ConfigService],
    },
    ExtractionProcessor,
    ExtractionQueueService,
  ],
  exports: [ExtractionProcessor, ExtractionQueueService],
})
export class ExtractionModule {}
