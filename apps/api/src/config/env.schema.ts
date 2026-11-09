import { z } from 'zod';
import { EXTRACTION_ENGINE_IDS, type ExtractionEngine } from './extraction-engines';

/**
 * Qué implementación de extracción se usa. El enum se deriva de
 * `EXTRACTION_ENGINE_IDS`, así que registrar un motor nuevo lo habilita acá
 * sin tocar esta línea.
 */
export const extractionEngineSchema = z.enum(EXTRACTION_ENGINE_IDS);

/**
 * Proveedor de extracción activo (FR-031, research.md § 10). Agregar un
 * proveedor nuevo implica: un valor aquí, su API key abajo, y una entrada en
 * `API_KEY_POR_PROVEEDOR` — el resto de la validación es genérico.
 */
export const extractionProviderSchema = z.enum([
  'claude',
  'openai',
  'gemini',
  'zai',
  'qwen',
  'kimi',
  'deepseek',
  'openrouter',
]);

export type ExtractionProvider = z.infer<typeof extractionProviderSchema>;

const API_KEY_POR_PROVEEDOR = {
  claude: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  zai: 'ZAI_API_KEY',
  qwen: 'QWEN_API_KEY',
  kimi: 'KIMI_API_KEY',
  // La API pública de DeepSeek todavía es solo texto (jul-2026) — su visión
  // está en pruebas gray-scale, sin API general. Preset ya cableado en
  // openai-compatible-invoice-extractor.adapter.ts (misma forma que
  // zai/qwen/kimi) pero extraction.module.ts la rechaza explícitamente
  // hasta que soporte imágenes — ver el comentario ahí para reactivarla.
  deepseek: 'DEEPSEEK_API_KEY',
  // Agregador (research por pedido del usuario, jul-2026): una sola cuenta
  // da acceso a muchos modelos abiertos con visión (Qwen3-VL, GLM, Llama,
  // etc.) vía API compatible con OpenAI — EXTRACTION_MODEL elige cuál, p.
  // ej. "qwen/qwen3.7-flash" (confirmado en openrouter.ai/api/v1/models).
  openrouter: 'OPENROUTER_API_KEY',
} as const satisfies Record<ExtractionProvider, string>;

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  IMAGE_STORAGE_PATH: z.string().min(1).default('./data/invoices'),

  // specs/007-despliegue-produccion — FR-012/FR-013 (US3): un lote grande
  // (p. ej. 80 archivos) no debe poder tumbar el servidor por tamaño o
  // cantidad sin límite. Defaults generosos para fotos de celular (spec.md
  // § Assumptions), configurables sin cambiar código.
  UPLOAD_MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(20),
  UPLOAD_MAX_FILES_PER_BATCH: z.coerce.number().int().positive().default(100),

  // specs/006-multi-usuario/research.md § 1 — Better Auth. Reemplaza
  // SESSION_SECRET/AUTH_USERNAME/AUTH_PASSWORD_HASH: ya no hay una sola
  // cuenta fija, cualquiera se registra (FR-001).
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET debe tener al menos 32 caracteres'),
  BETTER_AUTH_URL: z.string().url(),
  // Origen exacto (protocolo+host+puerto) desde donde el navegador carga el
  // frontend — Better Auth rechaza por CSRF cualquier request cuyo header
  // Origin no esté en esta lista, sin importar que el proxy de Vite/Nginx
  // reenvíe la petición: el navegador siempre manda el Origin real de la
  // página, no el del proxy.
  WEB_ORIGIN: z.string().url(),

  // research.md § 2 — Resend, para el correo de verificación (FR-002).
  RESEND_API_KEY: z.string().min(1),
  EMAIL_FROM: z.string().min(1, 'Remitente del correo de verificación, ej. "Cufeo <no-reply@tu-dominio.com>"'),
  // `memoria` keeps emails in-process (tests) instead of calling Resend.
  EMAIL_TRANSPORTE: z.enum(['resend', 'memoria']).default('resend'),

  // Optional: Sentry error reporting is a no-op when unset.
  SENTRY_DSN: z.string().url().optional(),
  // Explicit cap for JSON bodies (Express default is 100kb, implicit).
  JSON_BODY_LIMIT: z.string().min(1).default('100kb'),

  EXTRACTION_ENGINE: extractionEngineSchema.default('llm'),
  // Solo lo mira el motor `llm` — ver motor-llm.ts.
  EXTRACTION_PROVIDER: extractionProviderSchema.default('claude'),
  EXTRACTION_MODEL: z.string().min(1).default('claude-sonnet-5'),
  // FR-011 (US3): cuántas extracciones corren a la vez como máximo — sin
  // esto, un lote de N archivos dispara N llamadas simultáneas al proveedor
  // de extracción (research.md § 4). Conservador por defecto: personal, un
  // solo proceso Node, no hace falta agresivo.
  EXTRACTION_MAX_CONCURRENCY: z.coerce.number().int().positive().default(3),
  // Si este proceso procesa la cola de extracción, además de encolar en ella.
  // Encolar funciona siempre (es lo que hace el controller al recibir una
  // factura); esto decide si además corre el worker y el barrido de
  // recuperación al arranque. Apagarlo permite servir la API desde un proceso
  // y extraer desde otro, sin que los dos compitan por los mismos trabajos.
  //
  // Enum explícito y no `z.coerce.boolean()`: ese convertiría la cadena
  // "false" en `true` (toda cadena no vacía es verdadera en JavaScript) y
  // dejaría el worker encendido en silencio justo cuando se quiso apagarlo.
  EXTRACTION_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((valor) => valor === 'true'),
  // Nombre base de la cola de extracción. Dos despliegues que comparten base
  // de datos pero corren código distinto (una migración blue/green, o dos
  // versiones en paralelo) necesitan colas separadas: con una sola, cada uno
  // procesaría los trabajos del otro con su propia versión del pipeline.
  //
  // El default mantiene el nombre vigente, así que un despliegue existente no
  // cambia de cola al actualizar. El `-v2` es histórico: la política de una
  // cola es inmutable en pg-boss, y cambiarla exigió un nombre nuevo
  // (ver extraction-queue.service.ts).
  EXTRACTION_QUEUE_NAME: z.string().min(1).default('extraccion-factura-v2'),
  // Solo lo mira el motor `deterministic`. Sin default a propósito: el
  // servicio vive en la red interna de compose y su nombre de host depende
  // del despliegue, así que adivinarlo sería arrancar apuntando a un sitio
  // que no existe y descubrirlo en la primera factura.
  //
  // El refinamiento de protocolo no es decorativo: `z.string().url()` acepta
  // `extractor:8000`, porque `new URL()` lo parsea feliz con protocolo
  // `extractor:`. Sin esto, una URL sin esquema pasaba la validación de
  // arranque y recién fallaba en la primera factura. Es la misma trampa que
  // hacía que un QR de campos clave-valor se guardara entero como CUFE
  // (ver packages/domain/src/tax-rules/qr-dian.ts).
  EXTRACTOR_URL: z
    .string()
    .url()
    .refine((valor) => /^https?:$/.test(new URL(valor).protocol), {
      message: 'Debe empezar con http:// o https://',
    })
    .optional(),

  // Cada API key es opcional a nivel de forma: solo se exige la del
  // proveedor activo (ver superRefine abajo) — así no hace falta configurar
  // las 6 para usar una sola (constitution Principio VII).
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  ZAI_API_KEY: z.string().min(1).optional(),
  QWEN_API_KEY: z.string().min(1).optional(),
  KIMI_API_KEY: z.string().min(1).optional(),
  DEEPSEEK_API_KEY: z.string().min(1).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
});

/**
 * Qué exige del entorno cada motor de extracción. Separado por motor porque
 * los requisitos no se solapan: pedirle a un motor sin modelo de lenguaje la
 * API key de un proveedor de LLM haría fallar el arranque por una credencial
 * que nunca va a usar.
 *
 * El `satisfies Record<ExtractionEngine, ...>` obliga a declarar los
 * requisitos de todo motor que se registre — un motor nuevo no puede colarse
 * sin decir qué configuración necesita.
 */
const REQUISITOS_POR_MOTOR = {
  llm: (config: z.infer<typeof baseEnvSchema>, ctx: z.RefinementCtx) => {
    const claveRequerida = API_KEY_POR_PROVEEDOR[config.EXTRACTION_PROVIDER];
    if (!config[claveRequerida]) {
      ctx.addIssue({
        code: 'custom',
        path: [claveRequerida],
        message: `Requerida porque EXTRACTION_ENGINE="llm" y EXTRACTION_PROVIDER="${config.EXTRACTION_PROVIDER}"`,
      });
    }
  },
  deterministic: (config: z.infer<typeof baseEnvSchema>, ctx: z.RefinementCtx) => {
    if (!config.EXTRACTOR_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['EXTRACTOR_URL'],
        message:
          'Requerida porque EXTRACTION_ENGINE="deterministic" — p. ej. http://extractor:8000 en la red interna de compose',
      });
    }
  },
} as const satisfies Record<
  ExtractionEngine,
  (config: z.infer<typeof baseEnvSchema>, ctx: z.RefinementCtx) => void
>;

export const envSchema = baseEnvSchema.superRefine((config, ctx) => {
  REQUISITOS_POR_MOTOR[config.EXTRACTION_ENGINE](config, ctx);
});

export type Env = z.infer<typeof baseEnvSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuración de entorno inválida:\n${issues}`);
  }
  return result.data as Env;
}

