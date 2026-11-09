# Feature: extractor determinista seleccionable por variable de entorno

Objetivo: una segunda implementación de extracción de facturas que NO usa un LLM (QR DIAN + capa de texto del PDF + OCR local), conviviendo con la actual, seleccionable por variable de entorno, y con el camino abierto para una tercera implementación futura.
Rama: `extractor-determinista` (base `44eaa3f`). Estrategia de entrega: `ask-on-risk`, rebanadas de ~400 líneas autoradas.
Runners: `pnpm --filter @cufeo/api test` (Jest, unit + e2e), `pnpm --filter @cufeo/domain test`, `pnpm --filter @cufeo/web test` (Vitest), y `uv run pytest` dentro de `apps/extractor`.

## Specs

### S1 — Dos implementaciones conviviendo, elegidas por variable de entorno

Requisito literal del usuario (2026-11-07):

> "quiero crear otra api o microservicio (analisa la manera mas robusta) o no se si dentro de la que ya tenemos, pero lo que basicamente quiero crear el mismo proceso que hace el modelo de IA para procesar la imagen de la factura o pdf, haciendo una validacion a fondo de que lenguaje de programacion seria el mas recomendado para usar para este tipo de procesos.
> aparte con la creacion de este proceso se deberia dejar la version que tenemos actualmente y manejar cualquiera de las dos mediante una variable de entorno"

Y la ampliación del mismo día:

> "no importa si salo un poco mas caro pero lo que quiero es poder tener estas dos alternativas y si mas adelante sale otra implementacion deberia ser facil poder implementar, por eso quiero que me propongas lo mas robusto para este cambio, hacer lo que se tenga que hacer, si necesitas buscar en internet busca lo que necesites, ademas me mimagino que todo lo que se ah implementado en este proyecto debe ser sobre los mejores estandares de calidad y las mejores practicas de programacion, arquitectura, patrones, etc... vamos exfuerzate"

Aceptación:
- La implementación actual basada en LLM queda intacta y sigue siendo el valor por defecto.
- Una variable de entorno nueva elige el motor. El arranque falla rápido si el valor es inválido o si falta la configuración que ese motor requiere (constitution Principio VII).
- Agregar un tercer motor NO exige tocar `ExtractionProcessor`, el dominio, ni ningún otro motor: solo un archivo nuevo y su registro.

### S2 — Lenguaje y topología, con la justificación registrada

Decisión tomada tras la investigación del 2026-11-07, con evidencia:
- **Python** para el motor determinista. PaddleOCR PP-OCRv5 tiene modelo para alfabeto latino; en el benchmark de recibos de imagetotable.ai (SROIE, un solo proveedor, tomado como indicativo y no como prueba) PaddleOCR da CER 0.20 contra 0.33 de Tesseract, y la mejor extracción de campos por reglas de los motores tradicionales. `tesseract.js` (la única vía razonable en Node) es justamente el peor de la tabla.
- **Microservicio interno separado**, no dentro de la API de Nest: otro runtime, y aislamiento de memoria — hay un caso reportado (PaddlePaddle/PaddleOCR#17955) de PP-OCR 3.x consumiendo ~43 GB de RSS con el modelo latino en CPU. Dentro del proceso de la API eso tumbaría también la autenticación.
- **Rust descartado por ahora**: `oar-ocr` corre PP-OCRv5 sobre ONNX pero está en versiones 0.x con API inestable. Queda anotado como posible motor futuro, que es exactamente lo que S1 debe permitir.

Aceptación: la decisión y su evidencia quedan escritas en el repositorio (no solo en esta conversación), y el servicio no tiene base de datos propia ni estado propio: la API sigue siendo la única dueña del estado y del aislamiento por usuario.

### S3 — El puerto del dominio recibe el documento original, no una imagen rasterizada

Hoy `InvoiceExtractor.extract(image: Buffer)` recibe un PNG: `ExtractionProcessor` rasteriza el PDF (`renderizarPrimeraPagina`) ANTES de llamar al adaptador, así que la capa de texto del PDF se destruye antes de que cualquier motor la vea. Un motor determinista la necesita: es texto exacto, sin OCR.

Aceptación:
- El puerto pasa a recibir el documento tal como se subió, con su tipo.
- Los 4 adaptadores LLM siguen comportándose exactamente igual que antes (rasterizan por su cuenta, vía un helper compartido).
- Ningún test existente del pipeline cambia de expectativa por este refactor.

### S4 — El payload completo del QR deja de descartarse

`cufe-decoder.ts` hoy decodifica el QR y devuelve SOLO el CUFE (`extraerCufeDeTexto`). Según el Anexo Técnico 1.9 de la DIAN, ese QR puede traer también `NumFac, FecFac, HorFac, NitFac, DocAdq, ValFac, ValIva, ValOtroIm, ValTolFac` — campos que hoy el LLM vuelve a adivinar de la imagen teniendo el dato exacto al lado. Hay emisores que imprimen solo la URL de consulta, así que los dos formatos deben soportarse.

Aceptación: el payload crudo del QR se decodifica a pares clave-valor cuando los trae, se persiste para poder auditarlo, y el CUFE se sigue resolviendo igual que hoy para no cambiar el comportamiento existente.

### S5 — Un solo contrato de datos entre Node y Python

El esquema de salida vive en `packages/domain` (`extractedInvoiceDataSchema`, zod). No se duplica a mano en Python.

Aceptación: el contrato se genera desde el zod del dominio (ya se usa `z.toJSONSchema` en el adaptador de Gemini), y existen tests de contrato de los dos lados que fallan si los esquemas se desincronizan.

### S6 — Reglas de parseo tributario colombiano, testeadas

El motor determinista necesita reglas propias: NIT con dígito de verificación (módulo 11), CUFE de 96 caracteres hexadecimales, montos en formato colombiano (`$ 1.234.567`), tarifas de IVA 19/5/0, y cuadre `subtotal + IVA + otros = total` para derivar la confianza por campo.

Aceptación: cada regla tiene test unitario (constitution Principio VIII), y la confianza por campo es un valor CALCULADO, nunca inventado — un campo leído del QR tiene confianza máxima, uno leído por OCR no.

### S7 — Operación: el servicio se cae solo, nunca arrastra a la API

Aceptación:
- Límite de memoria explícito en `docker-compose.yml` para el contenedor del extractor.
- Healthcheck que responde listo solo DESPUÉS de cargar los modelos.
- Usuario no-root y modelos incluidos en la imagen (sin descarga en caliente al arrancar).
- Solo en la red interna, sin puerto publicado al host.
- Un fallo del servicio se clasifica como transitorio o permanente reusando `esErrorTransitorio`, de modo que la cola reintente lo que vale reintentar (ver `extraction-queue.service.ts`).

### S8 — Enmienda de la constitución, no omisión

El servicio sube el requisito de RAM de la VPS por encima de los 2 GB que supone el tope de "menos de 25 USD/mes" del Principio VII. El usuario autorizó el aumento explícitamente (2026-11-07: "por parte de la enmienda de la constitución se puede subir sin problema").

Aceptación: el Principio VII se enmienda en forma, con Sync Impact Report y bump de versión, declarando el costo nuevo y por qué. No se deja el texto viejo contradiciendo la realidad del despliegue.

### S9 — Medir antes de afirmar

Nadie sabe todavía qué tan bien le va al motor determinista con facturas reales de este usuario: la base de desarrollo tiene 1 factura y 0 filas en `extracciones_crudas`.

Aceptación: existe un arnés que corre los dos motores sobre un conjunto de documentos y reporta precisión por campo, para decidir con números. No se declara el motor determinista "mejor" o "peor" en ninguna documentación sin esa medición.

### S10 — Extraer TODA la información de la factura, no solo lo que hoy se persiste

Petición del usuario (2026-11-08):

> "jarvis tambien vamos a tener que agregar otra tarea para poder sacar toda la informacion de la factura para poder hacer varias clasificaciones y validaciones para futuras tareas"

Hoy el contrato (`extractedInvoiceDataSchema`) se queda con lo que el producto actual necesita: comercio, NIT, fecha, montos, medio de pago, adquiriente, CUFE, ítems y confianza. Una factura real trae bastante más que eso, y varias cosas que ya se descartan serían la base de clasificaciones y validaciones futuras.

Esta spec queda ABIERTA a propósito: todavía no está decidido qué campos entran. Antes de ampliar el contrato hace falta saber qué trae de verdad una factura del usuario, y eso lo responde la instrumentación de T9, no una lista escrita de memoria. Candidatos identificados hasta ahora, sin compromiso:

- Del QR DIAN, que ya se persiste completo desde T2 pero no se mapea: `NumFac` (número de factura), `HorFac` (hora separada de la fecha), y la URL de consulta del catálogo.
- De la representación gráfica: régimen tributario del emisor, resolución de facturación, dirección y ciudad, teléfono, rango de numeración autorizado, forma y medio de pago de la DIAN, plazo, retenciones (ReteFuente, ReteIVA, ReteICA), descuentos, propina discriminada, código de barras, y el detalle por ítem (código, unidad de medida, descuento, IVA por línea).
- Derivados que hoy se recalculan en cada consulta en vez de guardarse.

Aceptación: ningún campo entra al contrato sin (a) evidencia de que aparece en facturas reales del usuario, (b) un consumidor concreto que lo necesite, y (c) su propia regla de confianza. Agregar campos "porque podrían servir" es justo lo que convierte un contrato en un basurero.

## Tasks

| ID | Specs | Ruta | Estado | Evidencia |
|---|---|---|---|---|
| T1 | S3, S4 | inline | hecha | Puerto a `DocumentoFactura` + parser del QR DIAN. RED/GREEN y checks en L4. |
| T2 | S4 | inline | hecha | Persistir el payload del QR. Migración aplicada a test y a desarrollo (ver L6). |
| T3 | S1 | inline | hecha | Registro de motores + `EXTRACTION_ENGINE` con validación por motor. Ver L8. |
| T4 | — | inline | hecha | `EXTRACTION_WORKER_ENABLED` + worker por archivo en los tests. Suite estable: 165/165 en tres corridas. Ver L9. |
| T5 | S5 | inline | hecha | Contrato publicado en `contracts/`, generador y test de desincronización. Ver L11. |
| T6 | S2, S7 | delegada | en curso | `apps/extractor`: FastAPI, Dockerfile, compose, CI. Camino capa de texto de PDF + ensamblado desde el payload del QR. |
| T7 | S6 | delegada | bloqueada | Camino OCR. **El motor cambia: ONNX, no paddlepaddle** (ver L15). Depende de T6 y de liberar disco. |
| T8 | S1, S7 | inline | pendiente | Adaptador `DeterministicInvoiceExtractor` en Node: timeouts, errores transitorios, e2e. |
| T9 | S9 | inline | pendiente | Arnés de evaluación de los dos motores. |
| T10 | S8 | inline | pendiente | Enmienda de la constitución. |

Ruta de T6 y T7: ver L12. NO van en paralelo — T7 depende del andamiaje de T6 (mismo `pyproject.toml`, mismo paquete), así que no son unidades independientes y el disparador de paralelismo no aplica.

## Log

### L1 — Petición original del usuario, verbatim (2026-11-07)

> "quiero crear otra api o microservicio (analisa la manera mas robusta) o no se si dentro de la que ya tenemos, pero lo que basicamente quiero crear el mismo proceso que hace el modelo de IA para procesar la imagen de la factura o pdf, haciendo una validacion a fondo de que lenguaje de programacion seria el mas recomendado para usar para este tipo de procesos.
> aparte con la creacion de este proceso se deberia dejar la version que tenemos actualmente y manejar cualquiera de las dos mediante una variable de entorno"

### L2 — Ampliación del alcance, verbatim (2026-11-07)

> "no importa si salo un poco mas caro pero lo que quiero es poder tener estas dos alternativas y si mas adelante sale otra implementacion deberia ser facil poder implementar, por eso quiero que me propongas lo mas robusto para este cambio, hacer lo que se tenga que hacer, si necesitas buscar en internet busca lo que necesites, ademas me mimagino que todo lo que se ah implementado en este proyecto debe ser sobre los mejores estandares de calidad y las mejores practicas de programacion, arquitectura, patrones, etc... vamos exfuerzate"

Esto cambia el veredicto de la investigación previa (registrada como L11 en `odd/tasks/mejoras-auditoria-integral.md`), que recomendaba quedarse en Node con `tesseract.js` por el tope de costo de la constitución. Con el tope levantado, Python + PaddleOCR vuelve a ser viable y es la opción mejor sustentada.

### L3 — Autorización de la enmienda y confirmación de ODD (2026-11-07)

> "Vale comiensa por favor,
> por parte de la enmienda de la constitución se puede subir sin problema
> otra pregunta ya tenemos el plan, todo lo que se implemente se tiene que trabajar bajo ODD de gentle-ai
> tambien quisiera saber primero para esta implementacion que modelo es el mejor indicado ?"

Decidido: toda la feature va bajo ODD (este documento). Modelo de trabajo recomendado y aceptado: `claude-opus-5-5` para diseño de puerto y registro; `claude-sonnet-5-5` alcanza para las unidades mecánicas contra contrato fijo (T6, T7).

### L4 — T1 cerrada: puerto `DocumentoFactura` + parser del QR DIAN (2026-11-07)

Cubre S3 y la parte de parseo de S4 (la persistencia del payload pasó a T2 por ser una migración).

Qué cambió:

- `packages/domain/src/tax-rules/qr-dian.ts` (nuevo): `parsearPayloadQrDian`. Resuelve el identificador en orden campo `CUFE`/`CUDE`/`CUDS` → query param de la URL → texto suelto, y SOLO acepta el texto suelto si tiene forma de identificador. Antes, un QR de campos clave-valor terminaba guardando el payload entero como CUFE: `new URL('NumFac:323200000129')` parsea bien (protocolo `numfac:`), así que el camino de respaldo devolvía el blob completo. Ese valor nunca habría conciliado contra la DIAN.
- El ejemplo publicado del anexo trae un CUFE de 64 hexadecimales aunque el propio anexo lo define como SHA-384 (96). Se aceptan las dos longitudes en vez de elegir una: descartar la otra tiraría identificadores reales. Esto lo encontró el test, no la lectura del documento.
- `packages/domain/src/ports/invoice-extractor.port.ts`: `extract(image: Buffer)` → `extract(documento: DocumentoFactura)`, con `bytes`, `tipo` e `imagen()`.
- `apps/api/src/modules/extraction/documento-factura.ts` (nuevo): fábrica que cachea la PROMESA del rasterizado, no su resultado — el QR y el adaptador de visión piden la imagen en paralelo y comparten un único render; un render fallido limpia el caché para no envenenar el reintento de la cola.
- `extraction-adapter-shared.ts`: `prepararJpegParaModelo(documento)`, único camino de los 4 adaptadores de visión. Los 4 adaptadores cambiaron solo su firma y esa llamada.
- `cufe-decoder.ts`: `decodificarCufeDesdeQr` → `decodificarQrDeFactura`, devuelve el payload completo y el texto crudo; `extraerCufeDeTexto` se borró (su lógica, corregida, vive en el dominio).
- `extraction.processor.ts`: arma el documento una vez y lo pasa al puerto; ya no rasteriza él mismo.

Evidencia:

- RED observado en los dos tests nuevos antes de implementar (`Cannot find module` en ambos), GREEN después.
- `@cufeo/domain`: 83/83. `@cufeo/api`: 142/143. Typecheck, lint y build limpios en ambos paquetes.
- Base de datos de desarrollo intacta: conteo de las 13 tablas idéntico antes y después (facturas=1, usuarios=22, sesiones=52, cuentas_auth=22, verificaciones=4, resto en 0).

Riesgo: none. Primero lo anoté como item 3 (contratos que otros consumen) por el cambio de firma del puerto, pero la lista dice explícitamente que un cambio pedido no es alto riesgo por sí mismo: `InvoiceExtractor` es un export interno del monorepo, el cambio lo pide S3, y el compilador obliga a actualizar las cuatro implementaciones y los dobles de test. El único cambio de comportamiento existente —la resolución del CUFE ante un QR de campos— es el arreglo del bug que S4 nombra, y queda fijado por test.

`gentle-ai review assess` (base `dcda1c2`, `--committed-only`): `medium`, `review_due: false`, motivo `under_budget`, 13 rutas / 517 líneas. No entra al ciclo de review nativo; queda acumulando en la rebanada. La primera corrida devolvió `high` por `unassessable` (el directorio `.atl/` sin versionar, ajeno a esta feature) — se repitió con `--untracked-scope=exclude` y el inventario esperado, y ahí dio el tier real.

### L5 — Fallo preexistente en la suite, no causado por este cambio (2026-11-07)

`extraction-pipeline.e2e-spec.ts` → "la cola procesa varias facturas en paralelo, no de a una (F1)" falla cuando corre la suite COMPLETA, y pasa cuando corre sola (8/8).

Verificación diferencial contra el commit base `44eaa3f` (trabajo guardado en stash, `@cufeo/domain` reconstruido, misma suite): falla **el mismo test**, 135/136. O sea que ya fallaba antes de esta feature.

Causa: Jest corre los archivos e2e en procesos paralelos (se ven tres PID distintos en el log), cada uno levanta su propia app Nest con su propio worker de pg-boss sobre la MISMA cola `extraccion-factura-v2` de la misma base. El trabajo que encola el test del pipeline lo puede tomar el worker de otro archivo, cuyo `INVOICE_EXTRACTOR` es el adaptador real. De ahí el error observado: `Input buffer contains unsupported image format` en `extraerYValidar`, que el extractor falso del test nunca podría producir.

Esto no es cosmético: T8 agrega tests e2e del motor determinista sobre la misma cola, así que el robo de trabajos entre archivos va a volver a morder. Se agenda como T4, antes de esos tests. Mientras no esté arreglado, este test cuenta como fallo ambiental conocido de la suite completa.

Corrección a lo que escribí primero acá: dije "reproducible, no flake". Es impreciso. Falló 2 de 2 corridas en ese momento y después pasó (ver L7, 147/147). Es una **carrera** que gana seguido pero no siempre, no un fallo determinista. La causa diagnosticada no cambia; lo que cambia es que no se puede usar como semáforo.

Nota sobre el registro previo: `odd/tasks/mejoras-auditoria-integral.md` L10 anotó "136/136" para T12. Con la suite completa el número real era 135/136; la medición de entonces no expuso este fallo.

### L6 — T2 cerrada, con una acción pendiente del usuario (2026-11-07)

Cierra S4. Migración `20261108000000_payload_qr_extraccion_cruda`: columna `payload_qr JSONB` nullable en `extracciones_crudas`, más `payloadQr` en `ExtraccionCrudaInput` y el `ExtractionProcessor` pasándole `qr?.payload ?? null`.

`null` y "payload sin CUFE" son estados distintos a propósito: `null` significa "esta extracción corrió antes de que esto se guardara o el documento no traía QR legible"; un payload con `cufe: null` significa "se leyó un QR y no identificaba ningún documento". Mezclarlos haría inútil la medición de S9.

Evidencia:

- 11/11 en `extraction-pipeline.e2e-spec.ts` con los tres casos nuevos (payload completo, `null`, y el pipeline entero sobre un archivo sin QR). Que pasen prueba además que la migración se aplicó: `test/global-setup.ts` corre `prisma migrate deploy` contra `<db>_test` antes de la suite.
- Suite completa de la API: 145/146. El único fallo es el preexistente de L5, idéntico al del commit base.
- Typecheck y lint limpios.
- Base de datos de desarrollo intacta: mismos 13 conteos, 16 migraciones aplicadas, y la columna `payload_qr` NO existe allí todavía.

Honestidad sobre el test-first: acá no se observó RED antes de implementar. El cambio de interfaz sí forzó un fallo de compilación en cada llamador (evidencia más débil que un RED de comportamiento), pero los tres tests de comportamiento se escribieron después del código. Queda anotado como desvío del S-policy, no disimulado.

No se cubrió con test el camino "QR legible de verdad en una imagen": exigiría un generador de QR como dependencia nueva solo para el test, y agregar una dependencia toca el punto 5 de la lista de alto riesgo. El parseo del payload ya está cubierto por los 13 tests unitarios de `qr-dian.spec.ts`; lo que falta es la foto con QR real, que entra naturalmente en el arnés de T9 con facturas de verdad.

Migración a la base de desarrollo: el primer intento lo bloqueó el entorno por modificar un recurso compartido (salvaguarda correcta: ahí viven la cuenta y las facturas reales). El usuario la autorizó explícitamente el 2026-11-08 ("dale no pasa nada haz la migracion de todas formas estamos en desarrollo") y se aplicó.

- El contenedor `myivo-postgres-1` estaba detenido; se levantó con `podman start` (no `compose up`, que apunta al contexto equivocado y crea un duplicado).
- `npx prisma migrate deploy`: 17 migraciones encontradas, aplicada solo `20261108000000_payload_qr_extraccion_cruda`.
- Después: `_prisma_migrations` 16 → 17 y nada más. Los 12 conteos de datos idénticos (facturas=1, usuarios=22, sesiones=52, cuentas_auth=22, verificaciones=4, resto en 0). Columna confirmada: `payload_qr / jsonb / nullable=YES`.

Riesgo: item 1 (migraciones). Aditiva y reversible con un `DROP COLUMN`, pero sigue siendo una migración y por eso va en su propio commit.

### L7 — Review nativo del commit de la migración: aprobado, y sus dos avisos corregidos (2026-11-08)

Consentimiento `granted` dado por el usuario. Lineage `review-44ee2c84a62b4568`, lentes `review-risk` y `review-reliability`, acknowledgement exacto ejecutado (`gentle-ai.review-acknowledged/v1`, `authority: burned`).

Nota de proceso: el preflight original (`review-d1e496d99b597a5f`) quedó obsoleto porque commiteé el documento ODD DESPUÉS de congelar el candidato, y el documento era una de sus rutas. No se reconstruyó ningún comando a mano: se re-consultó STATUS, que ofreció un target fresco. Lección para el resto de la feature: congelar el candidato recién cuando no queden escrituras pendientes en sus rutas.

Resultado: `state: approved`, cero hallazgos en `review-risk`, dos avisos no bloqueantes en `review-reliability`. Ambos corregidos como trabajo aparte, después del acknowledgement:

**`R3-null-semantics-conflated`** (`extraction.processor.ts`) — el aviso tenía razón y era una contradicción mía. El comentario de la migración y el del schema decían que `NULL` significa "fila anterior a la columna" y que un documento sin QR se guarda como payload con `cufe: null`; el código escribía `qr?.payload ?? null`, colapsando los dos casos. El contrato de datos se contradecía a sí mismo y la medición de S9 habría quedado ciega.

Arreglo: nuevo `PAYLOAD_QR_SIN_DATOS` congelado en el dominio, y el processor guarda ese payload vacío cuando no hay QR legible. `NULL` queda reservado de verdad para las filas anteriores a la migración. El SQL de la migración NO se tocó —ya está aplicado y Prisma guarda su checksum— y además su comentario ahora describe el comportamiento real.

**`R3-no-nonnull-pipeline-coverage`** (`extraction-pipeline.e2e-spec.ts`) — ningún test corría el processor sobre un documento CON QR, así que la rama que guarda el payload no estaba probada de punta a punta. Arreglo sin dependencias nuevas: `jest.spyOn` sobre `cufeDecoder.decodificarQrDeFactura` (el mismo patrón que ya usa `documento-factura.spec.ts` con `pdf-decoder`) para inyectar un payload interpretado de verdad por `parsearPayloadQrDian`. El test verifica el payload persistido y además que el CUFE del QR gane sobre el impreso, como ya exigía FR-008. Sigue faltando la foto con QR real, que entra en T9 con facturas de verdad.

Evidencia: `@cufeo/domain` 83/83, `@cufeo/api` **147/147 (suite completa, cero fallos)**, typecheck y lint limpios en ambos paquetes. Base de desarrollo intacta: 17 migraciones y los 12 conteos de datos sin cambio.

Riesgo: none. Cambia cómo se escribe una columna recién creada que ningún lector consume todavía, y el nuevo comportamiento queda fijado por dos tests.

### L8 — T3 cerrada: registro de motores y `EXTRACTION_ENGINE` (2026-11-08)

Cierra S1. El `switch` sobre `EXTRACTION_PROVIDER` que vivía en `extraction.module.ts` se movió a `motor-llm.ts`, y el módulo ahora solo resuelve `REGISTRO_MOTORES[motor]`. El módulo no conoce ningún motor concreto.

La promesa de "agregar otra implementación es fácil" no queda en la prosa: la sostiene el compilador. Un motor nuevo necesita exactamente tres cosas, y cada una tiene un `satisfies Record<ExtractionEngine, ...>` que rompe el build si falta:

1. un id en `config/extraction-engines.ts` (`EXTRACTION_ENGINE_IDS`),
2. su fábrica en `registro-motores.ts`,
3. sus requisitos de entorno en `REQUISITOS_POR_MOTOR` de `env.schema.ts`.

El enum de `EXTRACTION_ENGINE` se deriva de `EXTRACTION_ENGINE_IDS`, así que registrar un motor lo habilita en la variable de entorno sin tocar el esquema.

Dos decisiones que vale aclarar:

- `EXTRACTION_ENGINE` y `EXTRACTION_PROVIDER` quedan separadas a propósito. La primera elige la IMPLEMENTACIÓN; la segunda elige el proveedor dentro del motor `llm`. Un motor sin modelo de lenguaje no mira `EXTRACTION_PROVIDER` para nada.
- Los requisitos de entorno se validan POR MOTOR, no globalmente. Antes el esquema exigía siempre la API key del proveedor activo; con un motor sin LLM eso haría fallar el arranque por una credencial que nunca se usaría.

Hoy `EXTRACTION_ENGINE_IDS` tiene un solo valor, `llm`. Eso es deliberado: no se registra un motor `deterministic` que todavía no existe. El valor entra en T8, junto con el adaptador que lo implementa.

Se borró `apiKeyDelProveedorActivo()` de `env.schema.ts`: no tenía ningún llamador, y su comentario ("`superRefine` ya lo exige al arranque") dejaba de ser cierto al volverse la validación condicional por motor.

Cambio de mensaje: la validación que faltaba una API key decía `Requerida porque EXTRACTION_PROVIDER="x"` y ahora dice `Requerida porque EXTRACTION_ENGINE="llm" y EXTRACTION_PROVIDER="x"`. Ningún test asertaba el texto anterior (se verificó por grep). El cambio es necesario: con dos ejes de configuración, nombrar solo uno deja al lector sin saber por qué se le pide esa clave.

Evidencia:

- RED observado antes de implementar (`Cannot find module './extraction-engines'`), GREEN después: 7/7 en `env.schema.spec.ts`.
- `motor-llm.spec.ts` nuevo, 8/8: fija a qué adaptador va cada uno de los 7 proveedores y que `deepseek` se rechaza. Es la protección diferencial del `switch` movido, que no tenía ningún test.
- Suite completa de la API: 160/162. Los 2 fallos son de la carrera de la cola (L5), en un archivo que T3 no toca; ese archivo aislado da 12/12.
- Typecheck y lint limpios.

Riesgo: item 3 (contratos que otros consumen) — `EXTRACTION_ENGINE` es una variable de configuración nueva, pero tiene default y nada que funcionara antes deja de funcionar. Lo que sí cambió para un consumidor es el texto del error de arranque, que no estaba fijado por ningún test. Se declara acá en vez de pasarlo por alto.

La carrera de la cola pasó de 1 a 2 tests fallando al sumar dos suites. Ya no es un fallo ambiental anotado para después: está degradando la verificación de cada tarea. T4 pasa a ser lo siguiente.

### L9 — T4 cerrada: la carrera de la cola, resuelta en su causa (2026-11-08)

Cierra el hallazgo de L5. No era un problema de tests: era que **nada distinguía un proceso que encola de uno que procesa**. Ocho apps e2e en paralelo levantaban cada una su worker de pg-boss sobre la misma cola de la misma base, y el trabajo que encolaba un archivo lo tomaba el worker de otro, con SU propio extractor. La prueba directa es la firma del error: `Input buffer contains unsupported image format` dentro de un test cuyo extractor falso no toca sharp — solo puede venir de que lo procesó otro proceso.

Arreglo, que además es una capacidad real de despliegue y no andamiaje de test: `EXTRACTION_WORKER_ENABLED` (default `true`). Encolar funciona siempre —`send` no depende del worker—; la variable decide si este proceso además corre `boss.work()` y el barrido de recuperación al arranque. Permite servir la API desde un proceso y extraer desde otro sin que compitan por los mismos trabajos.

Detalle que vale registrar: el esquema usa un enum explícito `['true','false']` y no `z.coerce.boolean()`. Ese habría convertido la cadena `"false"` en `true` —toda cadena no vacía es verdadera en JavaScript— dejando el worker encendido en silencio justo cuando se quiso apagarlo. Hay test para eso.

En los tests, cuál archivo procesa la cola se decide en `test/worker-por-archivo.ts`, enganchado como `setupFilesAfterEnv`. Dos intentos anteriores fallaron y conviene dejar escrito por qué, porque no es obvio:

1. Ponerlo en un `beforeAll` llega **tarde**: `ConfigModule.forRoot()` valida el entorno cuando se IMPORTA `app.module.ts`, no cuando se compila el módulo de prueba.
2. Ponerlo en `jest.setup.ts` (`setupFiles`) llega **temprano**: ahí todavía no se sabe qué archivo va a correr — se verificó con una sonda que `expect` es `undefined` en esa fase.

`setupFilesAfterEnv` es el único punto que cumple las dos condiciones: el framework ya está instalado (existe `expect.getState().testPath`) y el archivo de test todavía no se cargó.

Evidencia:

- RED observado en los tres tests del interruptor antes de implementarlo, GREEN después.
- Suite completa de la API: **165/165, 22 de 22 suites, en tres corridas consecutivas sin pausa**. Antes del arreglo fallaban entre 1 y 5 tests según cuántas suites corrieran en paralelo.
- Se descartó saturación de conexiones como causa alternativa: `max_connections` es 100 y el pico observado fue 6.
- Typecheck, lint y build limpios. Base de desarrollo intacta (17 migraciones, 12 conteos sin cambio).

Riesgo: item 5 (entorno y despliegue). `EXTRACTION_WORKER_ENABLED` tiene default `true`, así que un despliegue existente de un solo proceso sigue comportándose igual sin configurar nada. Lo que un despliegue multiproceso SÍ debe saber es que apagarlo en todos los procesos deja las facturas encoladas sin procesar para siempre; queda dicho en el comentario del esquema y en el log de arranque, que dice explícitamente que este proceso encola pero no procesa.

### L10 — Review nativo de T3+T4: aprobado, y tres de sus cuatro avisos corregidos (2026-11-08)

Consentimiento `granted`. Lineage `review-c3da7af244eb03b0`, lentes `review-resilience` y `review-reliability`, acknowledgement exacto ejecutado (`authority: burned`). `state: approved`, cuatro avisos no bloqueantes.

**`R3-worker-gate-untested`** (WARNING) — el aviso más valioso: ningún test mostraba qué pasa con `EXTRACTION_WORKER_ENABLED=false`. Los tests nuevos solo verificaban que el esquema parsea el valor. Si la guarda se invertía o se borraba, toda la suite seguía pasando y en producción un proceso que solo debía servir la API volvía a competir por trabajos en silencio.

Arreglo: `test/worker-apagado.e2e-spec.ts`, que corre con el worker apagado (no está en la lista de `worker-por-archivo.ts`) y verifica las tres cosas observables: encolar sigue funcionando, nadie procesa el trabajo (la factura se queda en `recibida`), y el barrido de arranque no encola nada.

Se comprobó que el test sirve, no solo que pasa: con la guarda reemplazada por `if (false)`, 2 de sus 3 casos fallan. Después se restauró el código y el `git diff` se verificó limpio.

**`R3-queue-isolation-one-directional`** (WARNING) — también correcto, y mi comentario sobreafirmaba. Apagar el worker en los otros archivos quitaba la dirección obvia del problema pero no la otra: el worker del archivo que sí procesa podía tomar trabajos encolados por otros archivos, porque todos compartían la misma cola.

Arreglo: `EXTRACTION_QUEUE_NAME` (default `extraccion-factura-v2`, el nombre vigente), y los dos nombres de cola se derivan de él en vez de ser constantes. En los tests, `worker-por-archivo.ts` le da a cada archivo su propia cola, derivada del nombre del archivo para que sea estable entre corridas. En producción resuelve un caso real: dos despliegues que comparten base pero corren código distinto (blue/green, o dos versiones en paralelo) necesitan colas separadas, o cada uno procesaría los trabajos del otro con su propia versión del pipeline.

Resto que NO quedó cerrado, dicho explícitamente en el comentario del archivo en vez de disimulado: el barrido de arranque del archivo que procesa recorre TODAS las cuentas —en producción debe hacerlo—, así que puede reencolar en su propia cola facturas atascadas de otros archivos y extraerlas con su extractor falso. La suite corre estable, pero queda escrito como el primer camino a revisar si algún archivo empieza a fallar de forma intermitente con facturas ya extraídas.

**`R4-recovery-skip-silent`** (SUGGESTION) — el servicio de la cola avisaba que no procesa, pero nada decía que además se salteó el barrido de recuperación. Si TODOS los procesos tienen el worker apagado, las facturas atascadas de una corrida anterior no las recupera nadie y ese modo de falla no se veía en los logs. Agregada una línea de log que lo dice.

**`R3-startup-error-message-changed`** (WARNING) — ya estaba declarado en L8. El aviso confirma el análisis: solo afecta a una configuración que la línea base ya rechazaba, así que ninguna entrada válida cambia de comportamiento; lo único real es que herramientas de operación que hicieran match contra el texto viejo dejan de machear. No se revierte: con dos ejes de configuración, nombrar solo uno deja al operador sin saber por qué se le pide esa clave.

Evidencia: suite completa de la API **168/168, 23 de 23 suites, en tres corridas consecutivas**. Typecheck, lint y build limpios. Base de desarrollo intacta (17 migraciones, 12 conteos sin cambio).

Riesgo: item 5 (entorno y despliegue). `EXTRACTION_QUEUE_NAME` tiene default igual al nombre vigente, así que un despliegue existente no cambia de cola al actualizar. Cambiarlo en un despliegue con trabajos pendientes los deja en la cola vieja: solo los recupera el barrido de arranque, que los busca por estado en `facturas` y no en la cola.

### L11 — T5 cerrada: el contrato publicado como JSON Schema (2026-11-08)

Cierra la mitad de S5 que se puede cerrar hoy. El esquema de salida de una extracción sigue viviendo una sola vez, en el zod de `invoice-extractor.port.ts`; `contracts/extraccion-factura.schema.json` es su proyección para quien no puede importar TypeScript.

Decisiones:

- **Archivo versionado, no generado al construir la imagen.** Así un cambio de contrato aparece en el diff, que es justo el momento en que el otro lado tiene que enterarse. Generado con `pnpm --filter @cufeo/domain contrato:generar`, indentado y con salto final para que el diff se lea línea por línea.
- **El test es el recordatorio, no la disciplina.** `test/contrato-extraccion.spec.ts` compara el archivo publicado contra `z.toJSONSchema()` en vivo. Nadie necesita acordarse de regenerar: si el zod cambió y el archivo no, falla el test. Y la lista de campos del segundo caso se deriva de `extractedInvoiceDataSchema.shape`, así que agregar un campo al dominio no obliga a tocar el test.
- **El generador corre sobre `dist/`, no sobre las fuentes**, para no necesitar un runtime de TypeScript; el script de npm construye antes.

Se comprobó que el test sirve, no solo que pasa: con un `campoInventado` agregado a mano al archivo publicado, 2 de sus 3 casos fallan. Después se restauró y se verificó que el árbol quedó limpio.

CI ya lo cubre sin cambios: `pnpm exec turbo run test --filter=@cufeo/domain` corre esta suite.

La otra mitad de S5 —el test de contrato del lado de Python— entra en T6, que es cuando existe el servicio que lo consume. No se adelanta un test de un lado que no está escrito.

Dato que apareció leyendo el CI y vale registrar: el job de la API corre `jest --runInBand`, o sea en serie. La carrera de la cola de L5/L9 nunca habría aparecido en CI, solo en local — lo que explica por qué sobrevivió tanto sin que nadie la viera.

Evidencia: `@cufeo/domain` 86/86 (10 suites), `@cufeo/api` 168/168 (23 suites). Typecheck y lint limpios en ambos paquetes.

Riesgo: none. Agrega un archivo generado, su generador y sus tests; ningún camino existente cambia de comportamiento.

### L12 — Correcciones al plan antes de delegar T6 (2026-11-08)

**No hay paralelismo entre T6 y T7.** Lo había anotado al crear este documento y estaba mal. El disparador de paralelismo del Writer trigger exige unidades *independientes* con superficies disjuntas, y T7 necesita el `pyproject.toml`, el layout del paquete y el cargador del contrato que crea T6. Una entrega que depende de otra no es independiente. Van en secuencia. T6 se delega igual, por el motivo de contexto: es un servicio nuevo completo cuya salida en bruto no necesito conservar.

**El servicio NO decodifica el QR.** Evité una segunda vuelta al puerto. Opciones que miré: (a) que el puerto cargue también el payload del QR, (b) que cada motor decodifique lo que necesita, (c) que el adaptador determinista reuse el decodificador que ya existe en Node.

Elegí (c). `decodificarQrDeFactura(documento)` ya funciona en Node con jsQR y ya está probado; el adaptador de T8 lo llama y le manda el payload al servicio. Así hay UNA sola implementación de lectura de QR en el proyecto, el servicio no necesita una librería de QR, y el puerto no cambia dos veces en la misma feature. El costo es decodificar el QR dos veces en Node para una extracción determinista (el processor y el adaptador), sobre una imagen ya rasterizada y memoizada — barato frente a mantener dos lectores de QR en dos lenguajes.

Entonces el servicio recibe `{bytes del documento, tipo, payload del QR ya interpretado}` y devuelve algo con la forma del contrato publicado.

**Entorno verificado antes de delegar**, para no descubrirlo a mitad de camino: Python 3.13.7, `uv` 0.11.32, Podman 5.8.5. `paddlepaddle==3.0.0` y `paddleocr` resuelven para esta plataforma (macOS x86_64, Python 3.13) — se comprobó con `uv pip install --dry-run` en un venv desechable, no se instaló nada.

**Restricción real de disco, que bloquea T7.** La máquina tiene 6.6 GB libres. Una imagen con PaddleOCR y OpenCV pesa del orden de 2-4 GB, y ya hubo un incidente en este proyecto donde un `podman build` dejó el disco en 178 MB. No voy a construir esa imagen sin que el usuario decida. T6 no tiene ese problema: sus dependencias (FastAPI, pypdfium2) son chicas.

Decisión deliberada de no verificar PaddleOCR en caliente todavía: el objetivo de producción es un contenedor linux/amd64, así que una prueba en macOS diría poco de lo que importa, y la prueba que sí importa es justamente la que no cabe en el disco disponible.

### L13 — T6 cerrada: el servicio de extracción determinista, primera rebanada (2026-11-08)

Cubre S2 y S7. Delegada a un escritor acotado por el motivo de contexto, con las tres superficies de edición declaradas (`apps/extractor/**`, `docker-compose.yml`, `.github/workflows/ci.yml`). El diff se verificó contra esas superficies antes de aceptarlo: nada fuera.

`apps/extractor` es un servicio FastAPI sin base de datos, sin estado y sin escritura a disco. `POST /extract` recibe `{document: {contentBase64, type}, qrPayload?}` y devuelve **exactamente un documento del contrato**. Los nombres del `qrPayload` son los españoles de `PayloadQrDian` a propósito, para que el adaptador de T8 reenvíe el resultado de `decodificarQrDeFactura` sin remapear nada.

Códigos: 200 extraído (puede venir todo en null, que es un resultado y no un error), 413 cuerpo sobre 20 MiB, 422 el cuerpo no era lo que decía ser (permanente), 500 defecto del propio servicio (transitorio). Eso le da a T8 lo que necesita para reusar `esErrorTransitorio`.

**Verificación propia, además del spot check.** Lo que reportó el escritor lo volví a correr (60 passed, mypy estricto limpio, ruff limpio), y agregué tres comprobaciones que ninguna de las dos partes había hecho:

1. **El parser de montos, con mis propios casos adversarios**: 19 de 19 correctos, incluidos `1.234.567,89` y `1,234,567.89` (imágenes espejo que de leerse al revés difieren en cinco órdenes de magnitud), `1.500` → 1500 pesos, `$ 19.900` → 19900 pesos, y los rechazos de `1.234.56`, `1.234,5678`, `,50` y `1.`. Este era el archivo de mayor consecuencia: un monto silenciosamente mal es el peor modo de falla del proyecto.
2. **El cruce de contrato entre lenguajes**: tomé una respuesta real del servicio con un payload de QR de la DIAN y la pasé por el zod de Node. `validarExtraccion`: OK. Y además `verificarCuadreMonetario`: `{cuadra: true, diferenciaCentavos: 0}`. El servicio validaba contra el JSON Schema, que es la proyección; esto cierra el lazo contra la fuente.
3. **Las dos cosas que harían fallar la imagen nunca construida**: que `extractor.api.app:app` exista a nivel de módulo (el `CMD` de uvicorn lo importa así) y que `EXTRACTOR_CONTRACT_PATH` funcione — probado con el contrato copiado a otra ruta, `/health` responde 200.

**Corrección mía sobre lo entregado**: no había lockfile, así que CI podía resolver versiones distintas a las locales mientras el lado Node sí tiene `pnpm-lock.yaml`. Agregué `uv.lock` y cambié el job a `pip install uv` + `uv sync --frozen` + `uv run`. Instalar uv con pip evita depender de una acción de terceros cuya versión no podía verificar, y `--frozen` convierte el lockfile en tripwire: una dependencia nueva sin lockear no pasa CI. Ensayé la secuencia exacta del job en local: ruff, ruff format, mypy y pytest, todo verde.

Decisiones del escritor que acepté, con su razón: comentarios en español en los dos archivos compartidos (sus convenciones ya son españolas) e inglés bajo `apps/extractor/`; `mem_limit` en vez de `deploy.resources.limits`, porque este proyecto despliega con Podman y ahí `deploy:` se ignora en silencio — un límite que se cree puesto y no lo está es peor que ninguno; la tarifa de IVA se deriva del monto del QR contra `ValFac` y se refuta cuando no hay base para dividir, en vez de inventar una tarifa; `items: []` y `múltiplesDocumentos: false` siempre, porque ninguna fuente determinista de esta rebanada puede saberlos.

**Lo que NO está probado, y es el riesgo real**: la imagen nunca se construyó, por los 6.6 GB de disco. El Dockerfile está revisado y sus dos puntos de falla más probables verificados fuera del contenedor, pero la imagen base, el `pip install` interno, la combinación `read_only: true` + `PYTHONDONTWRITEBYTECODE` y el comando del healthcheck no se ejecutaron en ninguna parte.

Tamaño: ~2060 líneas autoradas, muy por encima de la heurística de ~400. Es un servicio nuevo completo con sus tests y su documentación, que es la unidad coherente más chica acá; no se partió artificialmente.

Scratch del escritor (`/tmp/extractor-scratch.v2dEM7`, 144 MB) borrado por el padre. El `.venv` y las cachés dentro de `apps/extractor/` quedan: están en su `.gitignore` y son el entorno de desarrollo, no scratch.

Riesgo: item 5 (agrega un contenedor a `docker-compose.yml` y un job a CI, y la imagen nunca se construyó) e item 2 (un listener nuevo que parsea archivos subidos por cualquier usuario — mitigado con: sin puerto publicado, uid 1002 no privilegiado, `cap_drop: ALL`, `no-new-privileges`, rootfs de solo lectura, tope de 20 MiB de cuerpo y de 5 páginas de lectura).

### L14 — Node vs Python para decodificar el QR: medido, no opinado (2026-11-08)

Pregunta del usuario: cuál es mejor para decodificar el QR, Node o Python, para una aplicación robusta. Se midió en vez de responder de memoria.

**Método.** Se generó un corpus de 34 imágenes del MISMO QR DIAN (dos familias: payload de campos clave-valor y payload de solo URL) con las degradaciones de una foto real de factura: limpio, escala 3x y 2x, rotación 5/15/45/90°, desenfoque leve y fuerte, perspectiva leve y media, ruido gaussiano, bajo contraste, sombra lateral, JPEG de calidad 18, y dos combinaciones. Las mismas imágenes se pasaron por los tres candidatos: jsQR sobre sharp (lo que ya usa el proyecto, por el camino real de `cufe-decoder.ts`), `cv2.QRCodeDetector` y `zxing-cpp`.

**Defecto del corpus, encontrado y corregido.** Las variantes rotadas estaban recortando las esquinas del QR, donde viven los patrones de localización — rotaba dentro del mismo lienzo. Eran imágenes imposibles, no difíciles, y los tres motores fallaban en ellas. Regeneradas con lienzo expandido, los tres dan 6/6 en rotación. Se excluyeron esas 6 del conteo final. Sin esa corrección la conclusión habría sido "todos fallan con rotación", que es falso.

**Resultado sobre las 28 imágenes válidas:**

| Motor | Aciertos | Texto incorrecto | Tiempo |
|---|---|---|---|
| jsQR sobre sharp, como estaba | 25/28 | 0 | 36 ms |
| jsQR + `normalize()` | **27/28** | 0 | 41 ms |
| `cv2.QRCodeDetector` (Python) | **28/28** | 0 | 41 ms |
| `zxing-cpp` (Python) | 26/28 | 0 | 6 ms |

**El dato más importante no es el conteo: ningún motor devolvió nunca un texto incorrecto.** Cero en los tres, en las 28 variantes. Un CUFE mal leído que pareciera válido sería mucho peor que no leerlo, y ninguna de las tres librerías tiene ese modo de falla. `cv2.wechat_qrcode` quedó fuera: devolvió 0/34 porque necesita archivos de modelo que la rueda headless no trae.

**Decisión: el QR se queda en Node.** La diferencia real entre la mejor opción de cada lenguaje es UN caso de 28 (ruido gaussiano fuerte sobre el payload de campos). Pagar por ese caso un salto de red, un segundo lector de QR que mantener en otro lenguaje, y que la lectura del QR dependa de un contenedor que el propio `docker-compose.yml` permite que esté caído, no se sostiene. El lenguaje no era la palanca.

**Mejora implementada, que sí salió de medir:** `normalize()` antes de jsQR, en `cufe-decoder.ts`. Estira el rango de luminancia a 0-255 y recupera los dos casos de bajo contraste — que es exactamente lo que produce una tirilla térmica desvaída o una foto mal iluminada. 25/28 → 27/28 con una línea. Va solo en el camino del QR y no en `decodificarImagenAJpeg`: ese alimenta a los modelos de visión, que leen bien una imagen de bajo contraste y a los que normalizar les cambiaría lo que ven sin que nadie lo haya pedido.

RED observado antes de implementar: el test del fixture de bajo contraste falla y los otros dos pasan. GREEN después. Fixtures nuevos en `apps/api/test/fixtures/`: `qr-bajo-contraste.png` (1418 bytes, rango de gris 111-188) y `sin-qr.png` (186 bytes).

Suite completa de la API: 171/171, 24 de 24 suites.

Riesgo: none. Cambia solo el preprocesamiento del camino de lectura de QR, en la dirección de leer MÁS QR de los que leía, y queda fijado por tres tests.

### L15 — PaddleOCR medido en caliente: el motor cambia (2026-11-08)

El usuario pidió revisar bien e instalar PaddleOCR + OpenCV. Se instaló y se midió sobre una tirilla POS sintética en español de 620x618 px con ruido, desenfoque leve y sombra lateral. Los resultados cambian la decisión de S2 para el camino de OCR.

**Dos trampas de configuración, antes de medir nada:**

1. `lang='latin'` **no existe** en PaddleOCR 3.7.0, aunque la documentación consultada en L11 de `mejoras-auditoria-integral` listaba un modelo "latin" de PP-OCRv5. Lanza `ValueError: No models are available`. Lo que funciona es `lang='es'`, que internamente resuelve a `latin_PP-OCRv5_mobile_rec` — el modelo existe, no el valor de `lang`.
2. El default `ocr_version=None` **crashea** con `(InvalidArgument) Type of attribute: strides is not right`. O sea que `PaddleOCR(lang='es')` tal cual no arranca; hay que fijar `ocr_version='PP-OCRv5'` explícito.

**Medición, mismo documento, mismas dos inferencias seguidas:**

| | PaddleOCR 3.7.0 + paddlepaddle 3.0.0 | RapidOCR + onnxruntime 1.23.2 |
|---|---|---|
| Inicialización | 2.4 s / 406 MB | 0.0 s / 70 MB |
| 1ª inferencia | 21.7 s / **5196 MB** | 1.7 s / 398 MB |
| 2ª inferencia | 28.3 s / **6408 MB** | 0.9 s / 502 MB |
| Tamaño instalado | 841 MB | 273 MB |
| Líneas leídas | 23 | 21 |

**La memoria CRECE entre inferencias con paddlepaddle**: 5.2 GB → 6.4 GB. No es un pico puntual, es el issue PaddlePaddle/PaddleOCR#17955 manifestándose en forma más suave que los 43 GB reportados. Acotar hilos (`OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `FLAGS_use_mkldnn=0`) no cambió nada. El `mem_limit: 512m` que T6 puso en compose haría OOM en la primera factura, y subirlo a 8 GB para una tirilla de 620 px no es una opción en un VPS chico.

Unidad verificada antes de creer las cifras: en macOS `ru_maxrss` viene en bytes (proceso vacío = 9.8 MB con la misma fórmula), así que los MB son reales.

**Decisión: el motor de OCR pasa a ONNX, no paddlepaddle.** Se conservan los modelos de PaddleOCR, que es de donde venía el argumento de precisión — RapidOCR corre PP-OCRv6_rec_small, más nuevo que el v5 que usa el otro camino. Lo que se descarta es el framework, no el modelo. 13 a 30 veces más rápido, 13 veces menos memoria, un tercio del tamaño instalado, y precisión equivalente en este documento.

**Hallazgo de ingeniería para T7, más importante que la elección de motor:** los dos motores agrupan las cajas de texto distinto y los dos produjeron al menos una línea con la cantidad pegada al precio. RapidOCR leyó `18.900` donde la verdad es cantidad 1 y precio 8.900; PaddleOCR pegó `3 11.400`. **Un monto leído del texto concatenado de una línea es exactamente el modo de falla silencioso que este proyecto más teme.** T7 debe parsear importes desde la geometría de cada caja (columnas), nunca desde el texto unido de la línea, y el parser de montos debe rechazar un token que contenga más de un número.

**Disco**: la prueba dejó el equipo en 1 GB libre. Se recuperaron 1.3 GB limpiando la caché de descargas de `uv` y 841 MB borrando el venv de la prueba de paddle. Quedan ~2 GB. `~/.paddlex` (294 MB de modelos descargados) está en el home del usuario y no se toca sin que lo decida.

### L16 — Revisión de Veryfi como referente: lo aprovechable es su taxonomía (2026-11-08)

Pedido del usuario: revisar cómo hace este proceso Veryfi. Se leyó su documentación (`docs.veryfi.com`, la página de tecnología y la de procesar un documento). La búsqueda web amplia no se pudo hacer: límite de 5 horas alcanzado.

**No publican sus internos.** Nada sobre plantillas contra modelos propios contra LLM, nada sobre las etapas del pipeline, nada sobre cómo manejan inclinación o desenfoque. El único número de precisión es un titular de blog ("99.56% en recibos de gastos") sin método declarado — no se usa como evidencia de nada.

**Lo aprovechable es su superficie de API**, que revela qué campos considera necesarios un producto maduro de este espacio. Cuatro aprendizajes que cambian nuestro diseño:

1. **Dos confianzas, no una.** Devuelven `score` (qué tan seguro está el modelo de que el valor predicho pertenece a ese campo) y por separado `ocr_score`. Son preguntas distintas: "¿leí bien estos caracteres?" contra "¿este valor va en este campo?". Nuestro `confianzaCampos` las mezcla en un solo número, así que un total leído nítido pero tomado de la casilla equivocada es indistinguible de uno leído con dificultad en la casilla correcta. Candidato fuerte para S10.
2. **`tax_lines` con `base`**, además de `name`, `rate`, `total` y `total_inclusive`. Nuestro `ivaPorTarifa` es solo `{tarifa, valorCentavos}`. En T6 el escritor tuvo que negarse a emitir una línea de IVA cuando el QR daba el monto sin base para dividir (ver L13): guardar la base resuelve ese caso en vez de derivarlo o descartarlo.
3. **`bounding_boxes` como opción**, formato `[página, x1, y1, x2, y2]`. Confirma de forma independiente el hallazgo de L15: un producto maduro expone la geometría porque es la que resuelve las columnas de una tirilla. Refuerza el requisito ya anotado para T7.
4. **Señales de calidad del documento**: `is_blurry` por página y la rotación detectada. Hoy no reportamos ninguna — una foto borrosa simplemente extrae mal y el usuario no sabe por qué. Candidato para S10.

Campos suyos que amplían la lista de candidatos de S10: `line_items` con `text`, `type`, `price`, `quantity`, `tax`, `total`, `subtotal` y `sku`; y `ocr_text` crudo (nosotros ya guardamos el equivalente en `extracciones_crudas`).

**Dos decisiones nuestras que quedan validadas por contraste**: su array `warnings` MARCA problemas de integridad ("subtotal que no coincide con la suma de los ítems") en vez de rechazar el documento, misma filosofía que `verificarCuadreMonetario`; y tienen `is_duplicate`, igual que nuestra detección de duplicados.

Detalle operativo anotado para T8: su API tiene un corte de 120 s en el balanceador y lo resuelven con una cabecera `Idempotency-Key`. Nuestro adaptador hablará con un servicio en la red interna sin balanceador, pero la idea de que un reintento no duplique trabajo ya la cubre el `singletonKey` de pg-boss (ver `extraction-queue.service.ts`).
