/**
 * Implementaciones de extracción disponibles. `EXTRACTION_ENGINE` elige una, y
 * esta lista es la fuente de verdad: el enum de la variable de entorno se
 * deriva de acá, no se escribe aparte.
 *
 * Vive en `config/` y no junto a los adaptadores a propósito: `env.schema.ts`
 * necesita estos ids para validar la configuración al arranque, y no puede
 * importar nada que arrastre Nest o los SDK de los proveedores.
 *
 * Para agregar una implementación hacen falta exactamente tres cosas, y el
 * compilador obliga a las tres (los `satisfies Record<ExtractionEngine, ...>`):
 * un id acá, su fábrica en `registro-motores.ts`, y sus requisitos de entorno
 * en `env.schema.ts`.
 */
export const EXTRACTION_ENGINE_IDS = ['llm', 'deterministic'] as const;

export type ExtractionEngine = (typeof EXTRACTION_ENGINE_IDS)[number];
