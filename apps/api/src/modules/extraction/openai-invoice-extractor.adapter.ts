import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import {
  extractedInvoiceDataSchema,
  type DocumentoFactura,
  type ExtractedInvoiceData,
  type InvoiceExtractor,
} from '@cufeo/domain';
import type { Env } from '../../config/env.schema';
import { EXTRACTION_SCHEMA_NAME, EXTRACTION_SYSTEM_PROMPT, EXTRACTION_USER_MESSAGE } from './extraction-prompt';
import { prepararJpegParaModelo, MAX_TOKENS_EXTRACCION, TIMEOUT_PROVEEDOR_MS } from './extraction-adapter-shared';

/**
 * Adaptador de `InvoiceExtractor` sobre OpenAI — research.md § 10.
 * `chat.completions.parse()` + `zodResponseFormat` da salida estructurada
 * estricta (JSON Schema), igual de rigurosa que la de Claude — mismo schema
 * Zod del dominio, sin duplicar el contrato por proveedor.
 */

// No confirmado (todavía) que OpenAI tenga el mismo problema que Claude con
// salida estructurada estricta + arreglos largos, pero el presupuesto
// generoso de MAX_TOKENS_EXTRACCION es gratis si no se usa.
@Injectable()
export class OpenAIInvoiceExtractorAdapter implements InvoiceExtractor {
  private readonly client: OpenAI;
  private readonly modelo: string;

  constructor(configService: ConfigService<Env, true>) {
    this.client = new OpenAI({
      apiKey: configService.get('OPENAI_API_KEY', { infer: true }),
      timeout: TIMEOUT_PROVEEDOR_MS,
    });
    this.modelo = configService.get('EXTRACTION_MODEL', { infer: true });
  }

  async extract(documento: DocumentoFactura): Promise<ExtractedInvoiceData> {
    const jpeg = await prepararJpegParaModelo(documento);

    const completion = await this.client.chat.completions.parse({
      model: this.modelo,
      max_completion_tokens: MAX_TOKENS_EXTRACCION,
      messages: [
        { role: 'system', content: EXTRACTION_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: EXTRACTION_USER_MESSAGE },
            {
              type: 'image_url',
              image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
            },
          ],
        },
      ],
      response_format: zodResponseFormat(extractedInvoiceDataSchema, EXTRACTION_SCHEMA_NAME),
    });

    const datos = completion.choices[0]?.message.parsed;
    if (!datos) {
      throw new Error('OpenAI no devolvió una salida estructurada parseable');
    }
    return datos;
  }
}
