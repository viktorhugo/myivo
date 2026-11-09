import { EXTRACTION_ENGINE_IDS } from './extraction-engines';
import { validateEnv } from './env.schema';
import { REGISTRO_MOTORES } from '../modules/extraction/registro-motores';

/** Lo mínimo que el esquema exige siempre, sin nada específico de extracción. */
const ENTORNO_BASE = {
  DATABASE_URL: 'postgresql://usuario:clave@localhost:5432/base',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:3000',
  WEB_ORIGIN: 'http://localhost:5173',
  RESEND_API_KEY: 'clave-resend',
  EMAIL_FROM: 'Cufeo <no-reply@ejemplo.com>',
};

describe('EXTRACTION_ENGINE', () => {
  it('por defecto usa el motor con modelo de lenguaje', () => {
    const env = validateEnv({ ...ENTORNO_BASE, ANTHROPIC_API_KEY: 'clave' });
    expect(env.EXTRACTION_ENGINE).toBe('llm');
  });

  it('rechaza un motor que no existe en vez de caer a uno por defecto', () => {
    expect(() =>
      validateEnv({ ...ENTORNO_BASE, ANTHROPIC_API_KEY: 'clave', EXTRACTION_ENGINE: 'inventado' }),
    ).toThrow(/EXTRACTION_ENGINE/);
  });

  it('acepta cualquier id que el registro de motores declare', () => {
    // Cada motor exige su propia configuración, así que se le da la de todos;
    // lo que se verifica acá es que el id sea aceptado, no los requisitos.
    const configDeTodosLosMotores = {
      ANTHROPIC_API_KEY: 'clave',
      EXTRACTOR_URL: 'http://extractor:8000',
    };
    for (const motor of EXTRACTION_ENGINE_IDS) {
      expect(() =>
        validateEnv({ ...ENTORNO_BASE, ...configDeTodosLosMotores, EXTRACTION_ENGINE: motor }),
      ).not.toThrow();
    }
  });

  /**
   * El registro es la fuente de verdad de qué motores existen. Si alguien
   * agrega un id sin su fábrica (o al revés), esto lo caza además del
   * `satisfies` del compilador.
   */
  it('el registro tiene una fábrica por cada motor declarado, y ninguna de más', () => {
    expect(Object.keys(REGISTRO_MOTORES).sort()).toEqual([...EXTRACTION_ENGINE_IDS].sort());
  });
});

describe('EXTRACTION_WORKER_ENABLED', () => {
  it('viene activo por defecto: un despliegue de un solo proceso procesa su propia cola', () => {
    const env = validateEnv({ ...ENTORNO_BASE, ANTHROPIC_API_KEY: 'clave' });
    expect(env.EXTRACTION_WORKER_ENABLED).toBe(true);
  });

  /**
   * `z.coerce.boolean()` convertiría la cadena "false" en `true` (toda cadena
   * no vacía es verdadera en JavaScript), o sea que apagar el worker por
   * entorno lo habría dejado encendido en silencio. De ahí el enum explícito.
   */
  it('entiende "false" como apagado, no como una cadena no vacía', () => {
    const env = validateEnv({
      ...ENTORNO_BASE,
      ANTHROPIC_API_KEY: 'clave',
      EXTRACTION_WORKER_ENABLED: 'false',
    });
    expect(env.EXTRACTION_WORKER_ENABLED).toBe(false);
  });

  it('rechaza un valor que no sea true o false en vez de adivinar', () => {
    expect(() =>
      validateEnv({
        ...ENTORNO_BASE,
        ANTHROPIC_API_KEY: 'clave',
        EXTRACTION_WORKER_ENABLED: 'quizas',
      }),
    ).toThrow(/EXTRACTION_WORKER_ENABLED/);
  });
});

describe('requisitos de entorno del motor deterministic', () => {
  it('exige EXTRACTOR_URL, porque el motor no puede adivinar dónde vive el servicio', () => {
    expect(() =>
      validateEnv({ ...ENTORNO_BASE, EXTRACTION_ENGINE: 'deterministic' }),
    ).toThrow(/EXTRACTOR_URL/);
  });

  it('no exige ninguna API key de LLM: este motor no usa un modelo', () => {
    const env = validateEnv({
      ...ENTORNO_BASE,
      EXTRACTION_ENGINE: 'deterministic',
      EXTRACTOR_URL: 'http://extractor:8000',
    });
    expect(env.EXTRACTION_ENGINE).toBe('deterministic');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('rechaza una URL inválida en vez de descubrirlo en la primera factura', () => {
    expect(() =>
      validateEnv({
        ...ENTORNO_BASE,
        EXTRACTION_ENGINE: 'deterministic',
        EXTRACTOR_URL: 'extractor:8000',
      }),
    ).toThrow(/EXTRACTOR_URL/);
  });
});

describe('requisitos de entorno del motor llm', () => {
  it('exige la API key del proveedor activo', () => {
    expect(() => validateEnv({ ...ENTORNO_BASE, EXTRACTION_PROVIDER: 'gemini' })).toThrow(
      /GEMINI_API_KEY/,
    );
  });

  it('no exige las API keys de los proveedores inactivos', () => {
    const env = validateEnv({
      ...ENTORNO_BASE,
      EXTRACTION_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'clave',
    });
    expect(env.EXTRACTION_PROVIDER).toBe('gemini');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('nombra el motor en el mensaje, no solo el proveedor', () => {
    expect(() => validateEnv({ ...ENTORNO_BASE, EXTRACTION_PROVIDER: 'openai' })).toThrow(
      /EXTRACTION_ENGINE="llm"/,
    );
  });
});
