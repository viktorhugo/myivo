/**
 * Decide, por archivo de test, si este proceso corre el worker de extracción.
 *
 * El problema: cada archivo e2e levanta su propia app, Jest los corre en
 * procesos paralelos, y todos apuntan a la misma base de test. Con el worker
 * encendido en todos, ocho workers de pg-boss competían por la MISMA cola y el
 * trabajo que encolaba un archivo lo tomaba el worker de otro, que tiene su
 * propio extractor configurado. De ahí fallos intermitentes en los tests de la
 * cola, con errores imposibles para su propio extractor falso.
 *
 * Por qué acá y no en `jest.setup.ts` (`setupFiles`): `ConfigModule.forRoot()`
 * valida el entorno cuando se IMPORTA `app.module.ts`, no cuando se compila el
 * módulo de prueba. O sea que ponerlo en un `beforeAll` llega tarde, y en
 * `setupFiles` no se sabe todavía qué archivo va a correr (`expect` no existe
 * ahí). `setupFilesAfterEnv` es el único punto que cumple las dos cosas: el
 * framework ya está instalado, así que `expect.getState().testPath` existe, y
 * el archivo de test todavía no se cargó.
 *
 * Solo los archivos listados acá procesan la cola. El resto encola igual —
 * `send` no depende del worker— simplemente nadie toma esos trabajos, que es
 * justo lo que esos tests esperan.
 */
const ARCHIVOS_QUE_PROCESAN_LA_COLA = ['extraction-pipeline.e2e-spec.ts'];

const archivo = expect.getState().testPath ?? '';
const procesa = ARCHIVOS_QUE_PROCESAN_LA_COLA.some((nombre) => archivo.endsWith(nombre));

process.env.EXTRACTION_WORKER_ENABLED = procesa ? 'true' : 'false';
