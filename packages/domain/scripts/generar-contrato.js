// Proyecta el zod del dominio a JSON Schema y lo escribe en el archivo
// versionado que consume la implementación de extracción en otro lenguaje.
// Corre sobre `dist/`, no sobre las fuentes, para no necesitar un runtime de
// TypeScript: el script de npm construye antes de llamarlo.
//
// Si el archivo queda desactualizado, `test/contrato-extraccion.spec.ts`
// falla. No hace falta acordarse de correr esto: el test lo recuerda.
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { z } = require('zod');
const { extractedInvoiceDataSchema, RUTA_CONTRATO_EXTRACCION } = require('../dist/index.js');

const destino = resolve(__dirname, '..', '..', '..', RUTA_CONTRATO_EXTRACCION);
mkdirSync(dirname(destino), { recursive: true });

// Indentado y con salto final para que el diff de un cambio de contrato se
// lea línea por línea en vez de ser una sola línea gigante.
writeFileSync(destino, `${JSON.stringify(z.toJSONSchema(extractedInvoiceDataSchema), null, 2)}\n`);

console.log(`Contrato escrito en ${RUTA_CONTRATO_EXTRACCION}`);
