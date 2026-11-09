import { ConfigService } from '@nestjs/config';
import type { InvoiceExtractor } from '@cufeo/domain';
import type { Env } from '../../config/env.schema';
import type { ExtractionEngine } from '../../config/extraction-engines';
import { crearMotorLlm } from './motor-llm';
import { DeterministicInvoiceExtractorAdapter } from './motor-determinista.adapter';

export type FabricaDeMotor = (configService: ConfigService<Env, true>) => InvoiceExtractor;

/**
 * Qué construye cada motor de extracción. Reemplaza al `switch` que antes
 * vivía en `extraction.module.ts`: el módulo ya no sabe qué motores existen,
 * solo busca en este mapa el que `EXTRACTION_ENGINE` nombró.
 *
 * El `satisfies Record<ExtractionEngine, ...>` es lo que sostiene la promesa de
 * que agregar una implementación nueva es barato y seguro: si se agrega un id
 * en `extraction-engines.ts` sin su fábrica acá, el build falla; si se agrega
 * una fábrica de un id que no existe, también.
 *
 * Cada entrada es una función y no una clase con `@Injectable` porque los
 * motores no se inyectan: se elige uno al arranque y se expone detrás del
 * token `INVOICE_EXTRACTOR`. Quien lo consume (`ExtractionProcessor`) solo ve
 * el puerto `InvoiceExtractor`, nunca el motor concreto.
 */
export const REGISTRO_MOTORES = {
  llm: crearMotorLlm,
  deterministic: (configService) => new DeterministicInvoiceExtractorAdapter(configService),
} as const satisfies Record<ExtractionEngine, FabricaDeMotor>;
