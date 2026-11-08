import { ConfigService } from '@nestjs/config';
import type { InvoiceExtractor } from '@cufeo/domain';
import type { Env } from '../../config/env.schema';
import { ClaudeInvoiceExtractorAdapter } from './claude-invoice-extractor.adapter';
import { OpenAIInvoiceExtractorAdapter } from './openai-invoice-extractor.adapter';
import { GeminiInvoiceExtractorAdapter } from './gemini-invoice-extractor.adapter';
import { OpenAICompatibleInvoiceExtractorAdapter } from './openai-compatible-invoice-extractor.adapter';

/**
 * Motor `llm`: delega la lectura de la factura a un modelo de visión. Cuál,
 * lo decide `EXTRACTION_PROVIDER` (FR-031, research.md § 10).
 *
 * `EXTRACTION_ENGINE` y `EXTRACTION_PROVIDER` son dos decisiones distintas y
 * se mantienen separadas: la primera elige la IMPLEMENTACIÓN de extracción, la
 * segunda elige el proveedor dentro de este motor. Un motor que no use un
 * modelo no mira `EXTRACTION_PROVIDER` para nada.
 *
 * El anotado de retorno `InvoiceExtractor` (no `InvoiceExtractor | undefined`)
 * hace que TypeScript rechace el build si se agrega un proveedor al enum de
 * `env.schema.ts` sin añadir su rama aquí.
 */
export function crearMotorLlm(configService: ConfigService<Env, true>): InvoiceExtractor {
  const proveedor = configService.get('EXTRACTION_PROVIDER', { infer: true });
  switch (proveedor) {
    case 'claude':
      return new ClaudeInvoiceExtractorAdapter(configService);
    case 'openai':
      return new OpenAIInvoiceExtractorAdapter(configService);
    case 'gemini':
      return new GeminiInvoiceExtractorAdapter(configService);
    case 'zai':
    case 'qwen':
    case 'kimi':
    case 'openrouter':
      return new OpenAICompatibleInvoiceExtractorAdapter(configService);
    case 'deepseek':
      // La API pública de DeepSeek todavía es solo texto (verificado
      // jul-2026 — su visión sigue en pruebas gray-scale, sin lanzamiento
      // general). Este extractor manda una foto de la factura: sin
      // soporte de imágenes no puede cumplir el contrato de
      // InvoiceExtractor, así que se rechaza acá en vez de arrancar con un
      // adaptador que fallaría (o alucinaría) en cada extracción real.
      // Para reactivarlo cuando DeepSeek lance visión: borra este case (el
      // preset ya está listo en openai-compatible-invoice-extractor.adapter.ts,
      // solo hace falta que caiga en la misma rama que zai/qwen/kimi).
      throw new Error(
        'EXTRACTION_PROVIDER="deepseek": su API pública todavía no soporta imágenes, no puede usarse para extraer facturas',
      );
  }
}
