/**
 * Donde se publica el contrato de salida de una extracción como JSON Schema,
 * relativo a la raíz del repositorio.
 *
 * El esquema vive una sola vez: el zod de `invoice-extractor.port.ts`. Este
 * archivo es su proyección para quien no puede importar TypeScript — una
 * implementación de extracción escrita en otro lenguaje. Se genera con
 * `pnpm --filter @cufeo/domain contrato:generar` y un test
 * (`test/contrato-extraccion.spec.ts`) falla si quedó desactualizado.
 *
 * Se publica como archivo versionado en vez de generarse al construir la
 * imagen: así el contrato queda visible en el diff cuando cambia, que es
 * exactamente el momento en que el otro lado tiene que enterarse.
 */
export const RUTA_CONTRATO_EXTRACCION = 'contracts/extraccion-factura.schema.json';
