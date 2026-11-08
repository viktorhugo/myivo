import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { extractedInvoiceDataSchema } from '../src/ports/invoice-extractor.port';
import { RUTA_CONTRATO_EXTRACCION } from '../src/ports/contrato-extraccion';

/**
 * El esquema de salida de una extracción vive una sola vez, en el zod del
 * dominio. El archivo JSON Schema es su proyección para quien no puede
 * importar TypeScript — el servicio de extracción determinista, que está en
 * otro lenguaje.
 *
 * Este test es lo que impide que las dos caras se desincronicen en silencio:
 * si alguien cambia el zod y no regenera el contrato, falla acá y no en
 * producción, con una extracción que el otro lado rechaza o acepta de más.
 */
describe('contrato de extracción publicado como JSON Schema', () => {
  const rutaAbsoluta = resolve(__dirname, '..', '..', '..', RUTA_CONTRATO_EXTRACCION);

  it('el archivo publicado coincide con el zod del dominio', () => {
    const publicado: unknown = JSON.parse(readFileSync(rutaAbsoluta, 'utf8'));

    expect(publicado).toEqual(z.toJSONSchema(extractedInvoiceDataSchema));
  });

  it('declara todos los campos que el dominio exige, sin inventar ninguno', () => {
    const publicado = JSON.parse(readFileSync(rutaAbsoluta, 'utf8')) as {
      properties: Record<string, unknown>;
      required: string[];
    };

    // La lista se deriva del zod, no se escribe a mano: si el dominio agrega
    // un campo, este test no hay que tocarlo.
    const delDominio = Object.keys(extractedInvoiceDataSchema.shape);
    expect(Object.keys(publicado.properties).sort()).toEqual([...delDominio].sort());
  });

  it('es un JSON Schema con los metadatos que un generador de código necesita', () => {
    const publicado = JSON.parse(readFileSync(rutaAbsoluta, 'utf8')) as Record<string, unknown>;

    expect(publicado.$schema).toBeDefined();
    expect(publicado.type).toBe('object');
  });
});
