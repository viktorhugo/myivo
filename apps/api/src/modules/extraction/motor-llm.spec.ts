import type { ConfigService } from '@nestjs/config';
import type { Env, ExtractionProvider } from '../../config/env.schema';
import { crearMotorLlm } from './motor-llm';
import { ClaudeInvoiceExtractorAdapter } from './claude-invoice-extractor.adapter';
import { OpenAIInvoiceExtractorAdapter } from './openai-invoice-extractor.adapter';
import { GeminiInvoiceExtractorAdapter } from './gemini-invoice-extractor.adapter';
import { OpenAICompatibleInvoiceExtractorAdapter } from './openai-compatible-invoice-extractor.adapter';

/** Devuelve la clave pedida desde un objeto plano, con la forma que usa `configService.get(k, { infer: true })`. */
function configFalso(valores: Partial<Env>): ConfigService<Env, true> {
  return {
    get: (clave: keyof Env) => valores[clave],
  } as unknown as ConfigService<Env, true>;
}

const ADAPTADOR_ESPERADO: Record<Exclude<ExtractionProvider, 'deepseek'>, unknown> = {
  claude: ClaudeInvoiceExtractorAdapter,
  openai: OpenAIInvoiceExtractorAdapter,
  gemini: GeminiInvoiceExtractorAdapter,
  zai: OpenAICompatibleInvoiceExtractorAdapter,
  qwen: OpenAICompatibleInvoiceExtractorAdapter,
  kimi: OpenAICompatibleInvoiceExtractorAdapter,
  openrouter: OpenAICompatibleInvoiceExtractorAdapter,
};

/**
 * Este `switch` vivía en `extraction.module.ts` y no tenía ningún test. Al
 * moverlo detrás del registro de motores se fija acá su comportamiento, para
 * que el refactor no pueda haber cambiado a qué adaptador va cada proveedor.
 */
describe('crearMotorLlm', () => {
  for (const [proveedor, claseEsperada] of Object.entries(ADAPTADOR_ESPERADO)) {
    it(`para "${proveedor}" construye ${(claseEsperada as { name: string }).name}`, () => {
      const extractor = crearMotorLlm(
        configFalso({
          EXTRACTION_PROVIDER: proveedor as ExtractionProvider,
          EXTRACTION_MODEL: 'modelo-de-prueba',
          ANTHROPIC_API_KEY: 'clave',
          OPENAI_API_KEY: 'clave',
          GEMINI_API_KEY: 'clave',
          ZAI_API_KEY: 'clave',
          QWEN_API_KEY: 'clave',
          KIMI_API_KEY: 'clave',
          OPENROUTER_API_KEY: 'clave',
        }),
      );

      expect(extractor).toBeInstanceOf(claseEsperada as new () => unknown);
    });
  }

  it('rechaza deepseek en vez de arrancar con un adaptador que no puede leer imágenes', () => {
    expect(() =>
      crearMotorLlm(
        configFalso({
          EXTRACTION_PROVIDER: 'deepseek',
          EXTRACTION_MODEL: 'modelo-de-prueba',
          DEEPSEEK_API_KEY: 'clave',
        }),
      ),
    ).toThrow(/deepseek/);
  });
});
