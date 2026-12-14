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

El motor determinista necesita reglas propias: NIT con dígito de verificación (módulo 11), CUFE/CUDE hexadecimal de 64 o 96 caracteres (ver L4), montos en formato colombiano (`$ 1.234.567`), tarifas de IVA 19/5/0, y cuadre `subtotal + IVA + otros = total` para derivar la confianza por campo.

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
| T6 | S2, S7 | delegada | hecha | `apps/extractor`: FastAPI, Dockerfile, compose, CI. Camino capa de texto de PDF + payload del QR. Ver L13, commit `bdc6c42`. |
| T7 | S6 | delegada | hecha | Camino OCR sobre ONNX. Imagen construida y corrida. Ver L17. |
| T8 | S1, S7 | inline | hecha | Adaptador en Node + motor `deterministic` registrado. Integración real probada. Ver L18. |
| T9 | S9 | inline | hecha | Arnés con censo de QR. Primera medición real, y el defecto que la contaminaba. Ver L19. |
| T10 | S8 | inline | hecha | Constitución a 2.4.0 y el extractor detrás de un perfil de compose. Ver L20, commit `61f6b5f`. |
| T11 | S10 | inline | pendiente | Ampliar el contrato con la información que hoy se descarta. Bloqueada: depende de que haya más facturas reales que medir (ver L19). |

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

### L17 — T7 cerrada: el camino de OCR, y dos correcciones a lo que yo mismo había escrito (2026-11-08)

Cubre S6. Delegada con el motor ya decidido por la medición de L15. De paso cierra el riesgo abierto de L13: **la imagen se construyó y se corrió**.

Arquitectura: se extendió, no se duplicó. `Source.OCR` con peso base 0.45 (0.75 de la capa de texto × 0.6: el OCR arrastra toda la duda del significado, que viene de las mismas etiquetas impresas, MÁS una duda independiente sobre los caracteres), multiplicado además por el score por caja del motor. Eso es la lección de las dos confianzas de Veryfi (L16) hecha concreta: "¿leí bien estos caracteres?" y "¿este valor va en este campo?" se calculan por separado. Módulos nuevos: `nit.py`, `identifiers.py`, `iva.py`, `labels.py`, `dates.py`, `geometry.py`, `preprocessing.py`, `sources/ocr.py`.

**Corrección 1: el NIT que yo puse en el prompt estaba mal.** Le pedí usar `890.300.279-7` como caso válido. El módulo 11 sobre `890300279` da **4**, no 7. Lo verifiqué con implementación propia escrita desde la definición del algoritmo, contra cuatro NITs publicados: DIAN `800197268-4`, Ecopetrol `899999068-1`, Bancolombia `890903938-8`, Banco de Occidente `890300279-4` — los cuatro coinciden. Después contrasté su implementación contra la mía en 5000 NITs aleatorios: **cero discrepancias**, y la distribución confirma que cubre la rama difícil (el dígito 1 aparece el doble porque resto 1 y resto 10 ambos dan 1 — ahí una implementación ingenua produce un 10 imposible). El escritor usó mi `-7` como caso de RECHAZO, que es mejor test del que pedí.

**Corrección 2: enderezar y binarizar la imagen NO ayudan, pero la inclinación sí había que corregirla.** Midió las dos cosas sobre 9 variantes degradadas: nada le gana a la imagen cruda, y binarizar (adaptativo u Otsu) **destruye** lecturas que eran perfectas — el reconocedor de PP-OCRv6 trabaja sobre niveles de gris y dos tonos tiran el gradiente que lee.

Pero al re-puntuar sobre *campos correctamente extraídos* en vez de *tokens leídos*, apareció algo que la primera tabla no podía mostrar: en una página inclinada el motor leía todas las cifras bien y **la agrupación en filas las pegaba a la etiqueta equivocada** — 4° a lo largo de los 600 px que separan la columna de etiquetas de la de cifras mueve la cifra más que una altura de línea, así que `SUBTOTAL` quedaba a la altura de la cifra de la fila siguiente. Eso producía **montos equivocados, no faltantes**, y habría entrado en silencio.

El arreglo no es de píxeles sino de coordenadas: el motor ya devuelve cada caja como un cuadrilátero rotado, así que la inclinación de la página es la inclinación mediana de sus cajas (verificado: −4.06° en una página a +4°). `geometry.py` de-rota las coordenadas — sin segunda inferencia y sin un solo píxel remuestreado. Campos extraídos después del arreglo: 7/7 en toda inclinación y degradación medida. `preprocess()` quedó en decodificar más un tope de resolución, y las tablas completas están en su docstring para que quien cambie el motor repita la medición en vez de re-derivar la suposición.

**El bug que encontré yo, verificando.** `parse_single_amount_token('-1.234,56')` devolvía **positivo**: su regex de extracción de dígitos no incluía el signo, así que recortaba el `-` antes de que el parser base —que sí sabe leerlo— lo recibiera. Una nota crédito o una línea de descuento se habría convertido en un cargo del mismo monto: monto equivocado con los dígitos correctos, exactamente lo que este servicio existe para evitar. Arreglado con `-?` en el patrón, que solo engancha cuando sigue un dígito, así que el guion de `SUB-TOTAL 45.000` no vuelve negativo ese monto. Cinco tests nuevos, RED observado en tres antes de arreglar.

**Verificaciones propias, además del spot check:** 15 casos adversarios míos sobre la guarda de montos (15/15, incluidos `1 8.900` → None, `19%` → None, `DESCUENTO -2.000` → negativo, `SUB-TOTAL 45.000` → positivo); `amounts.py` confirmado puramente aditivo (44 líneas agregadas, 0 borradas); y el cruce entre lenguajes repetido para el camino de OCR, que no existía la vez anterior: una tirilla inclinada y desvaída da 200, cifras correctas que cuadran (46.700 + 8.873 + 4.670 = 60.243), `validarExtraccion` OK y `verificarCuadreMonetario` con diferencia cero.

**Medición de operación**, por documento: carga de modelos 0.67 s / 61 MB; tirilla 760×584 en 1.33 s / ~600 MB; A4 2480×3508 en 3.66 s / 1068 MB; foto de 12 MP en 3.82 s / 1147 MB; 6000×8000 con el tope de 2000 px en 1085 MB. **Sin crecimiento de memoria entre inferencias** (587 → 587 → 595 → 597 MB): la patología de paddlepaddle de L15 está ausente. El tope de resolución es el único paso de preprocesamiento con ganancia medida (1271 → 1085 MB sin perder ningún campo), y hace que la memoria del contenedor dependa de una constante y no de la resolución que produzca un celular.

`mem_limit` de 512m a **1536m**: el peor pico medido más ~40% de margen, y no más, porque el límite debe seguir matando al contenedor antes que al host — un OOM del extractor es un reintento de la cola, un OOM del host se lleva la API y la autenticación.

**Una inferencia a la vez**, con un `threading.Lock`: FastAPI corre un endpoint síncrono en un pool de hilos, así que sin eso dos peticiones concurrentes intentan dos inferencias de ~1 GB y se matan entre sí. No es un paliativo: onnxruntime ya usa los núcleos dentro de una inferencia, así que dos concurrentes no terminarían antes, solo pedirían el doble de memoria. Hay test que afirma concurrencia observada de exactamente 1.

**La imagen se construyó y se corrió**, que era el riesgo abierto de T6: `podman build` exit 0, 618 MB, con una aserción en tiempo de construcción de que los modelos ONNX vienen dentro del paquete (los 32 MB de `PP-OCRv6_det_small`, `PP-OCRv6_rec_small` y el clasificador) — esa aserción es lo único sobre lo que se apoya la regla de "nada se descarga en caliente". Corrida con las restricciones del compose (`--read-only --tmpfs --memory=1536m --cap-drop ALL --security-opt no-new-privileges`): `/health` 200 tras el 503 inicial, `/extract` con imagen inclinada 200 en 2.07 s con todas las cifras correctas, con PDF con capa de texto y QR 200 en **0.014 s** (los 14 ms son la prueba de que el OCR no corrió), con foto de 12 MP 200 en 4.77 s y pico de 605 MB sin OOM, y con bytes que no son imagen **422**. Disco: 15 GB antes, 11 GB después. Imagen `localhost/cufeo-extractor:t7` dejada para inspección; `podman rmi cufeo-extractor:t7` la libera.

**Tres cambios de comportamiento en caminos existentes**, declarados y no disimulados: (1) un documento `imagen` con bytes indecodificables ahora da **422** en vez de 200 con nulos — es correcto (el adaptador de Node detecta el tipo por bytes mágicos, así que es error del cliente, y permanente significa que la cola deja de reintentar; 422 no está en `ESTADOS_TRANSITORIOS`, verificado), pero cambió dos tests existentes, cuya intención se preservó dándoles un PNG en blanco real; (2) un PDF sin capa de texto ahora se rasteriza y se le pasa OCR en vez de no dar nada — aditivo; (3) el buscador de CUFE impreso encuentra algo más, con un diferencial viejo-contra-nuevo explícito sobre 10 entradas: 8 idénticas, 2 donde el viejo devolvía `None` y el nuevo encuentra el CUFE real, **cero casos donde el viejo encontraba y el nuevo no, y cero donde alguno invente uno**.

Evidencia: `uv run python -m pytest` **131 passed** (60 de T6 + 66 de T7 + 5 míos), ruff y ruff format limpios, mypy estricto limpio en 37 archivos, `uv lock --check` al día, `uv sync --frozen --extra dev` (lo que corre CI) pasa.

`items` sigue en `[]` y `medioPago` en `null`: la geometría para leer una tabla de ítems ya está, pero QUÉ campos lleva un ítem es S10, que está deliberadamente abierta.

Nota al margen: se corrigió el texto de S6, que decía "CUFE de 96 caracteres hexadecimales" y contradecía tanto a `qr-dian.ts` como a esta implementación — L4 ya había establecido que se aceptan 64 y 96.

Riesgo: item 3 (los tres cambios de comportamiento de arriba; el 422 es el único donde algo que antes respondía ahora falla, y solo afecta entradas que el adaptador de Node no debería mandar) e item 5 (cuatro dependencias nuevas con un tope deliberado en `onnxruntime<1.24` —la 1.23.2 es la última con ruedas para macOS x86_64, sin ese tope `uv lock` no resuelve un solo lockfile que sirva en este Mac Intel y en linux/amd64—, un `mem_limit` cambiado, y un Dockerfile que ahora instala `libglib2.0-0`; mitigado por haber construido la imagen, corrido el contenedor bajo las restricciones del compose y ejercitado `/health` y `/extract` incluidas una foto de 12 MP y una entrada inválida).

### L18 — T8 cerrada: los dos motores conviviendo de verdad (2026-11-09)

Cierra S1 completa: ya hay **dos implementaciones de extracción seleccionables por variable de entorno**, que es la petición original del usuario (L1).

`DeterministicInvoiceExtractorAdapter` implementa el puerto `InvoiceExtractor` y habla HTTP con `apps/extractor`. Registrado con las tres cosas que el compilador exige: el id `deterministic` en `EXTRACTION_ENGINE_IDS`, su fábrica en `REGISTRO_MOTORES`, y sus requisitos de entorno en `REQUISITOS_POR_MOTOR`. Agregar el motor **no tocó `extraction.module.ts` ni el dominio ni el otro motor**, que era justamente la promesa de T3 — y recién ahora queda demostrada en vez de afirmada.

Decisiones:

- **El QR lo lee Node, no el servicio.** El adaptador llama a `decodificarQrDeFactura` y reenvía el payload ya interpretado, con los nombres en español del dominio, para que el servicio no remapee nada. Una sola implementación de lectura de QR en el proyecto (ver L14).
- **Timeout de 30 s**, no los 2 minutos de un proveedor de LLM. La medición de T7 dio 3.8 s para una foto de 12 MP y 4.8 s dentro del contenedor, así que 30 s es margen amplio: un intento que pasa de eso no está lento, está colgado, y la cola lo reintenta mejor que esperarlo.
- **La clasificación de errores no se duplica.** El adaptador solo se asegura de que el código HTTP llegue con la forma que `esErrorTransitorio` sabe leer (un `status` numérico). 422 y 413 quedan permanentes —reintentarlos daría igual—, 500/502/503/504 transitorios, y un fallo de red o un timeout también transitorios por el `code` y el `name` que ya reconocía ese clasificador.
- `EXTRACTOR_URL` **sin default**: el servicio vive en la red interna y su nombre de host depende del despliegue, así que adivinarlo sería arrancar apuntando a un sitio que no existe. En `docker-compose.yml` la fija la topología (`http://extractor:8000`), igual que `DATABASE_URL`; apuntarla no activa nada, elegir el motor sigue siendo `EXTRACTION_ENGINE` en `apps/api/.env`.

**Un agujero de validación encontrado escribiendo el test, y es la misma trampa de siempre en este proyecto.** El test "rechaza una URL inválida" falló: `z.string().url()` **acepta `extractor:8000`**, porque `new URL()` lo parsea feliz con protocolo `extractor:`. Sin eso, una URL sin esquema pasaba la validación de arranque y recién fallaba en la primera factura. Es exactamente el mismo mecanismo que hacía que un QR de campos clave-valor se guardara entero como CUFE (L4). Arreglado con un refinamiento que exige `http:` o `https:`, y el comentario lo liga a ese antecedente.

Anotado y NO tocado: `BETTER_AUTH_URL` y `WEB_ORIGIN` usan el mismo `z.string().url()` y tienen el mismo agujero. Son preexistentes y cambiarlos podría romper una configuración que hoy funciona, así que no entran en T8 — queda dicho acá en vez de arreglado a escondidas.

**Integración real probada**, no solo con dobles: se levantó el servicio Python y se le pegó con el adaptador compilado de Node, sobre el fixture de QR de bajo contraste que se creó en L14.

- `validarExtraccion` OK; NIT `900123456`, total 178500000, subtotal 150000000, los cuatro campos del QR a confianza 1.0; `verificarCuadreMonetario` con diferencia 0.
- Bytes que no son imagen: **422**, y `esErrorTransitorio` lo clasifica **false** — la cola no lo reintenta, que es lo correcto para un error permanente.

Eso encadena todo lo construido en esta sesión: el `normalize()` de L14 hace legible el QR, el adaptador de T8 lo reenvía, el servicio de T6 mapea los campos del anexo DIAN, y el dominio de T1 valida el resultado.

Evidencia: `@cufeo/api` **188/188** (25 suites), `@cufeo/domain` 86/86, typecheck y lint limpios, base de desarrollo intacta.

Riesgo: item 5 (entorno y despliegue) — una variable de entorno nueva y una línea en `docker-compose.yml`. `EXTRACTION_ENGINE` sigue en `llm` por defecto, así que un despliegue existente no cambia de comportamiento al actualizar; elegir el motor nuevo es un acto deliberado y el arranque falla rápido si falta su configuración.

### L19 — T9: el arnés, y cómo la primera medición casi me hizo afirmar una falsedad (2026-11-09)

Cierra S9 en su parte útil hoy: existe el arnés y ya produjo una medición sobre documentos reales. `apps/api/scripts/arnes-extraccion.ts`, corre con `pnpm --filter @cufeo/api arnes:qr`.

No es un test, y por eso vive en `scripts/`: una medición que rompe el build cuando baja un número presiona a maquillar el número. Imprime SOLO agregados en consola; el detalle por documento va a `data/censo-qr.json`, que está en `.gitignore` porque son facturas reales del usuario.

**El censo de QR es la medición decisiva de toda la feature**, y es gratis y local: con QR y campos, el motor determinista resuelve la factura exacta sin modelo; sin QR solo queda OCR, que es donde un modelo de visión todavía tiene ventaja.

**Tres correcciones sucesivas, cada una porque desconfié del número anterior:**

1. **Primera corrida: 579 documentos, 0.7% con QR, 0% con campos del anexo.** Casi lo reporto así. Pero un promedio de 79 KB es muy chico para fotos de celular, y al mirar la distribución la **mediana era 0 KB**: p25, p50 y p75 todos en cero. De 12 imágenes muestreadas, 11 ilegibles.
2. **La causa: 546 de los 579 archivos son de 19 bytes y dicen `contenido de prueba`.** Los escriben los tests e2e (`crearFacturaConArchivo()`) en `data/invoices`, que es el almacenamiento de DESARROLLO, junto a las facturas reales, y nunca los limpian. O sea que mi "medición" era sobre basura que el propio proyecto generó. Si lo hubiera reportado, le habría dicho al usuario que sus facturas no traen QR — exactamente la clase de afirmación que S9 existe para impedir.
3. **Segunda corrida, excluyendo lo que no es un documento: 33 legibles, 12.1% con QR.** Mejor, pero los tamaños se repetían sospechosamente (452 KB tres veces, 221 cuatro, 2728 cuatro). Son el mismo documento guardado varias veces: se guarda uno por captura, y probar la detección de duplicados implica capturar el mismo a propósito. Agregada deduplicación por hash de contenido.

**Medición honesta, sobre documentos DISTINTOS:**

| | valor |
|---|---|
| Archivos en el almacenamiento | 579 |
| Que no son documentos (excluidos) | 546 |
| Archivos legibles | 33 |
| **Documentos distintos** | **15** |
| PDF / imagen | 3 / 12 |
| Con QR legible | 2 (13.3%) |
| Que identifican documento | 1 (6.7%), **solo por URL** |
| Con algún campo del Anexo DIAN | **0 (0.0%)** |

**Qué se puede y qué NO se puede concluir de esto.** 15 documentos es una muestra demasiado chica para afirmar nada sobre el comportamiento del sistema. Lo que sí es un hecho verificado: en los documentos que este usuario tiene capturados hoy, **ningún QR trae los campos clave-valor del anexo** — el único que identifica un documento lo hace por URL. Eso significa que el mapeo de `NumFac`/`ValFac`/`ValTolFac` que construyó T6 no tiene aplicación todavía, aunque el CUFE de una URL sí sirve: alimenta la conciliación DIAN que el proyecto ya tiene. La hipótesis a confirmar a medida que el usuario capture es que son mayoritariamente tiquetes POS y no facturas electrónicas, y un tiquete POS legítimamente no trae QR.

**El defecto arreglado, que es lo más valioso de T9.** `jest.setup.ts` ahora apunta `IMAGE_STORAGE_PATH` a un directorio temporal (`mkdtempSync`), mismo criterio que ya se usaba para `DATABASE_URL`. Verificado: 579 archivos antes de correr los e2e, 579 después. Antes crecía en cada corrida, sin tope, y encima hacía imposible medir.

Los 546 archivos de basura ya acumulados NO se borraron: están en el mismo directorio que las facturas reales del usuario, y el Principio I de la constitución es literalmente sobre la inmutabilidad de esa evidencia. Es decisión del usuario.

El arnés queda sin su modo de comparación entre motores: correr el motor LLM sobre facturas reales las manda a un tercero y cuesta dinero por documento, así que tiene que ser opt-in explícito del usuario, y con 15 documentos distintos el resultado no justificaría el gasto todavía.

Evidencia: 188/188 en la API (25 suites), typecheck limpio.

Riesgo: none. Agrega un script de medición que solo lee, y redirige la escritura de los tests a un temporal — ningún camino de producción cambia.

### L20 — T10 cerrada: el extractor es opcional, y la constitución no subió su tope (2026-11-09)

Cierra S8, pero NO como estaba planteada. S8 decía "enmendar el Principio VII porque el servicio sube el requisito de RAM por encima de los 2 GB". Antes de escribir la enmienda revisé el `docker-compose.yml` y encontré el problema real: **el servicio `extractor` no tenía perfil**, así que `docker compose up` lo levantaba siempre — incluso en un despliegue con `EXTRACTION_ENGINE=llm`, el default, que nunca le manda una petición. O sea que todos pagaban 1.5 GB de RAM por un servicio que podían no usar nunca.

Subir el tope de costo para todos habría sido enmendar el síntoma. La respuesta correcta es hacer opcional lo que es opcional:

- `extractor` quedó detrás del perfil de compose `deterministic`. Verificado: `compose config --services` lista 4 servicios sin el perfil y 5 con él, y `compose config` valida en los dos modos.
- `docker compose up -d` → solo el motor LLM, mismo requisito de recursos que antes de esta feature.
- `docker compose --profile deterministic up -d` → con el extractor.

Queda documentado en el compose el modo de falla de configurarlo mal: si se pone `EXTRACTION_ENGINE=deterministic` sin levantar el perfil, la API apunta a un host que no existe, el error de conexión lo clasifica `esErrorTransitorio` como transitorio, la cola reintenta con backoff y al agotar los intentos la factura queda en `fallida`. Degrada de forma visible y no en silencio, pero es un error de configuración y vale saberlo antes que descubrirlo.

**Constitución a 2.4.0** (MINOR). El tope de "menos de 25 USD/mes" **no se tocó**; ahora dice explícitamente que aplica al despliegue base, y se agregó una regla normativa nueva al Principio VII: un componente que suba el piso de infraestructura MUST ser opcional y quedar detrás de un perfil de compose, declarando su propio costo. El perfil `deterministic` declara los ~1.5 GB con su medición (pico observado 1085 MB con una foto de 12 MP, L17).

La alternativa descartada está escrita en el Sync Impact Report: subir el tope a lo que pida el peor caso habría convertido un costo opcional en un piso obligatorio, y el Principio VII existe justamente para que una persona pueda operar la instancia en un VPS chico.

Considerado y NO agregado a la constitución: una regla sobre que los tests no escriban en el almacenamiento de desarrollo, que es el defecto que encontró T9. Es una lección real, pero el arreglo ya está en el código y una constitución que acumula una regla por cada incidente deja de leerse. Queda en L19.

Evidencia: 188/188 en la API, 86/86 en el dominio, `compose config` válido con y sin el perfil.

Riesgo: item 5 (entorno y despliegue). El cambio REDUCE lo que levanta el despliegue por defecto, así que ninguna instancia existente pierde nada — una que ya estuviera usando el motor determinista sin perfil tendría que agregar `--profile deterministic`, y hoy no existe ninguna porque el motor se registró en el commit anterior.

### L21 — docTR medido contra RapidOCR: no se cambia, y queda el por qué (2026-12-02)

El usuario pidió analizar `unstract.com/blog/best-opensource-ocr-tools/` y medir el candidato que saliera de ahí.

**Sobre la página.** Encuesta cualitativa escrita por el vendedor (autor Nuno Bispo, última actualización 12-jun-2026). Dice haber "instalado, programado y evaluado 12 herramientas", pero **no publica un solo número** de precisión, latencia o memoria, ni nombra un dataset; lo admite: *"this is not intended as a comprehensive benchmark study"*. Sus únicas cifras son estrellas de GitHub y cantidad de idiomas. Incluye su propio producto propietario (LLMWhisperer) dentro de la tabla comparativa, calificado "Superior" en casi todo y "No Hallucination" mientras marca a todos los modelos abiertos con riesgo "High", sin dato detrás. Sus ejemplos usan `gpu=True` y `.to("cuda")`.

Recomienda **PaddleOCR** como opción clásica por defecto — exactamente lo que habríamos elegido antes de medir, y lo que L15 descartó por crecer a 6.4 GB entre inferencias. La página no menciona memoria en ninguna parte, que es justo la dimensión que decidió nuestra elección. No nos habría salvado: nos habría llevado al error.

**Lo rescatable fue un nombre: docTR**, el único candidato con evidencia independiente de ser más preciso y más rápido (CER 0.197 vs 0.205 de PaddleOCR, 109 ms, en el benchmark SROIE de imagetotable.ai citado en L15), y con ruta ONNX vía **OnnxTR** sin PyTorch, misma estrategia que nos funcionó.

**Medición, mismo protocolo que T7**: las MISMAS 9 variantes degradadas generadas con `tests/receipt_builder.py`, los mismos 14 tokens esperados, tiempo y RSS pico por documento, y tres pasadas sucesivas para detectar crecimiento de memoria.

| Motor | Tokens | Tiempo (mediana) | RSS estable | Carga de modelos | Cajas + confianza |
|---|---|---|---|---|---|
| **RapidOCR (el actual)** | **126/126 (100%)** | **1.35 s** | **594 MB** | 0.09 s / 56 MB | sí |
| docTR `fast_base` + `parseq` | 124/126 (98.4%) | 3.34 s | 1520 MB | 8.7 s | sí |
| docTR `fast_small` + `crnn_mobilenet_v3_small` | 120/126 (95.2%) | 1.10 s | 1682 MB | 3.9 s | sí |
| docTR `fast_base` + `crnn_vgg16_bn` (default) | 116/126 (92.1%) | 2.05 s | 1528 MB | 0.65 s | sí |

Se midieron tres configuraciones de docTR y no solo la de fábrica, porque descartar un candidato por su default cuando una opción mejor está a un argumento de distancia no es una medición, es un prejuicio. `parseq` es el reconocedor más fuerte de su zoo.

**RapidOCR gana en los cuatro ejes contra TODAS las configuraciones de docTR**: más preciso que la mejor de ellas, 2.6 a 2.8 veces menos memoria que cualquiera, carga de modelos 7 a 95 veces más rápida, y solo lo supera en velocidad la configuración liviana, que a cambio pierde 6 tokens y usa 2.8 veces más memoria.

Dato que decide por sí solo: **las tres configuraciones de docTR superan o roza el `mem_limit: 1536m` del contenedor.** La liviana, con 1682 MB, haría OOM; `parseq`, con 1520 MB, queda al borde sin margen. Subir ese límite contradice lo que T10 acabó de enmendar en la constitución.

Curiosidad medida y contraintuitiva: la configuración *liviana* de docTR usa MÁS memoria (1682 MB) que las pesadas (1520-1528 MB).

Los tokens que docTR pierde se concentran en las variantes inclinadas y degradadas, donde RapidOCR hace 14/14 — consistente con que el detector de PP-OCR está entrenado sobre texto rotado, que es lo que T7 ya había encontrado.

**Decisión: no se cambia nada.** Dos notas honestas sobre el alcance: 9 tirillas sintéticas en español es un corpus chico, y el benchmark SROIE que favorecía a docTR era sobre recibos en inglés. El resultado vale para nuestros documentos y nuestra restricción de memoria, que es lo que importa. Y la advertencia de L17 sigue en pie: puntuar por tokens esconde el mispairing etiqueta-valor, así que esta medición sirvió para DESCARTAR un motor, no para coronar al actual — al actual lo corona la medición por campos extraídos de T7.

Se evaluaron y descartaron sin medir, con su razón: **Surya** (código GPL-3.0 en versiones viejas, que es copyleft y obligaría a liberar el código de quien lo enlace y distribuya; Surya 2 pasó a Apache 2.0 pero sus pesos quedan bajo una Open RAIL-M modificada, gratis solo bajo 5 M USD — hay que leer el LICENSE real, no un blog); y la familia de **VLM** (DeepSeek-OCR, Dots.OCR, olmOCR, Qwen2.5-VL), que necesitan GPU y a los que la propia página les asigna riesgo de alucinación "High" — descalificante para montos de dinero, que es justamente lo que el motor determinista existe para no alucinar.

Riesgo: none. No se cambió una línea de código; es una medición registrada.

### L22 — El documento se desincronizó del código, y por qué (2026-12-09)

Al revisar el estado para ponerse al día aparecieron tres desvíos entre esta tabla y el repositorio:

- **T6** figuraba "en curso" cuando está hecha desde `bdc6c42` y registrada en L13. Marqué la fila al delegar y nunca la volví a tocar.
- **T10** figuraba "pendiente" cuando está hecha en `61f6b5f`, registrada en L20, y la constitución está en 2.4.0 verificado en el archivo.
- **La fila T11 no existía**, aunque S10 sí se agregó y L16 la referencia.

**Causa, que es lo que importa**: las dos últimas vienen del mismo error mío. Actualicé la tabla con un reemplazo de texto sobre la cadena `"| T10 | S8 | inline | pendiente | La enmienda de la constitución. |"`, y el texto real nunca tuvo ese "La". El reemplazo **no matcheó y no hizo nada, sin avisar** — y como en la misma operación agregaba la fila T11, se perdieron las dos. Después reporté el cambio como hecho sin verificar que hubiera entrado.

El código nunca estuvo mal: los commits existen, la constitución está enmendada, las suites pasan. Lo que falló fue el registro, que es justo el defecto que originó todo este trabajo — `specs/AUDITORIA-DOD.md` encontró 234 tareas marcadas y 13 que no coincidían con el código. Reproducir esa misma clase de error mientras se construye la feature que la corrige es la ironía completa.

Regla que me llevo: un reemplazo de texto sobre un documento de seguimiento **tiene que fallar fuerte si no matchea**. La corrección de hoy se hizo con una guarda que aborta y nombra la cadena que no encontró, en vez de escribir el archivo igual. Verificar que una edición entró cuesta un comando; descubrir meses después que la tabla miente cuesta una auditoría.

Estado real al 2026-12-09: T1 a T10 hechas, T11 pendiente y bloqueada por falta de documentos reales que medir (L19: 15 distintos). La rama `extractor-determinista` tiene 77 commits por delante de `main` y nunca se subió.

### L23 — Review por rutas del dominio del extractor: cuatro defectos de dinero y fechas (2026-12-10)

El servicio de extracción nunca había pasado por una revisión independiente: `bdc6c42` (2870 líneas) excedió el presupuesto del review nativo, y `207e49d` (T7, otras ~2000) nunca se evaluó.

**Se descartó partir el commit.** `bdc6c42` está 9 commits atrás y `207e49d` modificó archivos que ese commit creó, así que rebasarlo significaba replayar 9 commits con conflictos probables, en una rama con 77 commits sin respaldo remoto. Mucho riesgo para habilitar una herramienta. En su lugar se revisó el código **tal como está, por rutas**, empezando por `apps/extractor/src/extractor/domain` — las reglas de dinero y de parseo tributario, que es donde un error no se ve.

Los cuatro hallazgos importantes se **reprodujeron ejecutando el código** antes de aceptarlos:

**1. Un CUFE de 96 partido en tres fragmentos volvía TRUNCADO a 64.** `find_printed_identifier` devolvía en el primer largo que validaba, y 64 también es un largo legal: con fragmentos de 32, al segundo ya tenía 64 y los aceptaba. Verificado: devolvía 64 caracteres que no son el CUFE, y pasaban la validación. Un CUFE equivocado es peor que ninguno — no concilia contra la DIAN y nada aguas abajo lo distingue de uno real. El test existente solo fijaba 48+48. Arreglado evaluando la cadena COMPLETA de vecinos hexadecimales, con los prefijos como respaldo.

**2. Un NIT sin guion producía una base de diez dígitos sin dígito de verificación.** `[\d.\s]*` incluía `\s`, así que `900.123.456 7` se leía como base `9001234567` y estado `absent`. Diez dígitos están dentro del rango legal (`MAX_BASE_DIGITS` es 15), así que nada lo atrapaba y **la guarda de módulo 11 nunca se disparaba**. Y el OCR pierde el guion fino seguido — lo medimos en L15/L17, los dos motores pegan tokens. Arreglado sacando `\s` de la clase de la base y aceptando el espacio como separador del dígito de verificación. Verificado que `890.300.279 4` ahora da `valid` y `890.300.279 7` da `invalid`.

**3. El signo detrás del número se perdía: `8.900-` daba POSITIVO.** Es mi arreglo de L17 quedado a medias: puse el menos solo como prefijo, habiendo considerado y descartado el caso contable por "raro". El aviso es más agudo que mi razonamiento: rompe el invariante que el propio archivo afirma, que la guarda nunca discrepe del parser base. Un reembolso convertido en cargo. Arreglado con `-?` también al final.

Y de paso el defecto latente que el review marcó como nit y resultó real: el parser base decidía el signo con `"-" in kept`, sin mirar dónde. Como el filtrado de letras deja el guion de `SUB-TOTAL` pegado al número, `parse_amount_to_cents("SUB-TOTAL 45.000")` daba **-4500000**. Mi primer arreglo —chequear principio y final de la cadena filtrada— llegaba tarde, porque el filtrado ya había destruido la posición. Correcto: decidir el signo sobre el texto ORIGINAL exigiendo que el menos toque un dígito.

**4. El peor para este producto: la fecha caía en el período tributario equivocado.** La notación ISO ganaba sin condición sobre `dd/mm/yyyy`, y **casi toda factura electrónica colombiana imprime el rango de vigencia de su resolución DIAN**. Verificado: una línea con `RESOLUCION DIAN VIGENTE 2026-01-01 A 2027-01-01 FECHA 07/11/2026` devolvía `2026-01-01`. La factura entra al reporte anual del año equivocado, en silencio, en el único informe que este sistema existe para producir. Y una candidata ISO imposible suprimía la fecha local válida que estaba al lado en vez de caer a ella: `FECHA 07/11/2026 RES 2026-99-99` devolvía `None`.

Arreglado juntando TODAS las candidatas de las dos notaciones, descartando las que no son fechas reales sin que eso tape a las demás, y **rechazando cuando queda más de una fecha distinta**. Es el mismo criterio que ya aplica `amounts.py` a un token con dos números: elegir sería adivinar, y quien llama no puede distinguir una adivinanza de una lectura. Una fecha ausente que el usuario completa es estrictamente mejor que una plausible y equivocada.

Los tres nits restantes quedan sin tocar y anotados: `check_digit_status` reporta `invalid` cuando no se puede calcular el dígito (colapsa "no se puede saber" en "probablemente mal"), y la guarda de desincronización de `response.py` solo compara contra `required`, así que un campo opcional nuevo del contrato nunca se emitiría en silencio.

Evidencia: RED observado en los cuatro grupos antes de arreglar (9 tests fallando por la razón correcta), `pytest` **152 passed** (126 de T6/T7 + 26 nuevos), ruff y mypy estricto limpios en 38 archivos, `@cufeo/api` 188/188, `@cufeo/domain` 86/86. Los 17 casos adversarios míos sobre la guarda de montos siguen en 17/17.

Riesgo: item 6 (ningún test habría atrapado estas regresiones — los cuatro defectos vivían en código con tests que pasaban). Los cuatro quedan fijados ahora.

### L24 — Review por rutas de `sources/`: diez hallazgos, tres arreglados (2026-12-13)

Segunda ruta revisada con el mismo método que L23. Diez hallazgos sobre 748 líneas en `ocr.py`, `pdf_text_layer.py` y `qr_payload.py`.

**La observación transversal es el hallazgo real**: los defectos más graves nacen de **regex y atajos locales que duplican reglas ya resueltas en `domain/`** y que con el tiempo se separaron de ellas. No son errores de descuido, son la consecuencia de haber escrito dos veces la misma regla.

Tres arreglados, los tres de **valor equivocado**, reproducidos ejecutando el código:

**1. El IVA publicaba la BASE GRAVABLE como monto.** `_IVA_LINE` tomaba el primer número tras la tarifa, y muchas facturas imprimen la base antes del valor. Verificado: `"Tarifa IVA 19% Base 1.000.000 Valor IVA 190.000"` devolvía `valorCentavos: 100000000` — cinco veces de más, y de paso el cuadre monetario nunca cerraba, castigando la confianza de todos los campos. Arreglado rechazando la línea cuando tras la tarifa hay más de un monto candidato, mismo criterio que `amounts.py` con un token de dos números y `dates.py` con dos fechas.

**2. El camino PDF nunca validaba el NIT.** No pasaba por `parse_nit`: hacía su propio `re.sub(r"[.\s]", "", ...)`, que pegaba el dígito de verificación separado por espacio a la base, y **no validaba módulo 11 en absoluto**. Verificado: `890.300.279 7` —dígito inválido— se publicaba como `8903002797` sin queja, mientras el camino OCR lo rechazaba. Dos fuentes con dos comportamientos para el mismo hecho. Arreglado delegando a `domain/nit.py`, igual que hace OCR.

**3. El QR publicaba basura como NIT con confianza 1.0.** `_IDENTIFICATION` solo verificaba la forma, y acepta letras, puntos y guiones. Verificado: `-----` y `ABCDEF` llegaban a `comercioNIT` desde la fuente MÁS fuerte, así que por `_merge` **sobrescribían un NIT bien leído por otra fuente**. Arreglado exigiendo que parsee como identificación y que su dígito no contradiga: en un QR el emisor reportó ese número a la DIAN, así que si no cuadra el QR está mal leído o mal emitido, y en los dos casos no es un dato.

**Un fixture que estaba mal, y lo corregí en vez de aflojar el código.** Tres archivos de test usaban `NIT: 900.123.456-7`; el dígito real de `900123456` por módulo 11 es **8**. Era un NIT imposible que pasaba solo porque este camino no validaba nada. Es la segunda vez en esta feature que un NIT inventado en un test resulta inválido — la primera fui yo en el prompt de T7 (L17).

**Siete hallazgos NO arreglados**, anotados para no perderlos:

- `ocr.py:248` y `ocr.py:332` — la confianza del IVA y del CUFE se calcula con el mínimo de los scores de TODA la página, no de las filas que produjeron el valor. Una fila ruidosa ajena baja una línea leída a 0.99 hasta 0.2295. Confianza equivocada, no valor equivocado, pero la confianza es lo que decide si una factura va a revisión manual. Los tests usan scores uniformes, por eso no se ve.
- `pdf_text_layer.py:123` y `ocr.py:245` — filas de IVA repetidas (detalle y resumen) generan líneas duplicadas sin deduplicar por tarifa; `_iva_cents` las suma, el cuadre nunca cierra y se castiga todo.
- `pdf_text_layer.py:204` — el fallback de encabezado solo descarta líneas que coincidan con `ALL_LABELS`, que no incluye el título del documento: `"FACTURA ELECTRONICA DE VENTA"` sale como `comercioNombre`. En OCR, una página cuya primera fila es la etiqueta del CUFE da `comercioNombre = 'CUFE'`.
- `ocr.py:322` — `time_suffix(...) or 'T00:00:00'` inventa medianoche cuando no hay hora impresa, mientras el camino PDF emite la fecha pelada. OCR afirma una hora que no está en el papel.
- `ocr.py:252` — `_printed_rate` retorna en la primera celda con `%`; un porcentaje ajeno antes en la fila (`DESC 10%`) descarta la línea de IVA completa.
- `qr_payload.py:161` — un `ValFac` de 0 satisface `is not None` y bloquea el fallback documentado a `ValTolFac` menos impuestos, perdiendo la línea de IVA.

Evidencia: RED observado en los tres grupos antes de arreglar (6 tests fallando), `pytest` **162 passed** (10 nuevos), ruff y mypy estricto limpios en 39 archivos, `@cufeo/api` 188/188, `@cufeo/domain` 86/86, base de desarrollo intacta.

Nota de entorno: una corrida de la suite de la API dio 5 suites sin arrancar y 154 tests pasando, por Postgres recién levantado que todavía no aceptaba conexiones. Al reintentar, 188/188. No es código.

Queda sin revisar la tercera ruta: `api/` y `preprocessing.py`.

Riesgo: item 6 (ningún test habría atrapado estas regresiones) e item 3 — el camino PDF ahora RECHAZA un NIT con dígito inválido donde antes lo publicaba, que es un cambio de comportamiento deliberado y alineado con lo que ya hacía OCR.

### L25 — Los siete hallazgos restantes de `sources/`, arreglados (2026-12-13)

El usuario objetó, con razón, que L24 dejara siete hallazgos "anotados". Mi criterio de límites de corrección aplica a hallazgos de un escritor delegado, no a defectos propios en código que maneja plata e impuestos — "anotado" es como nace un TODO que nadie toca.

**Confianza calculada sobre la página entera** (`ocr.py`, IVA y CUFE). Se usaba `min(row.score for row in rows)`, el mínimo de TODAS las filas. Una fila ruidosa que no participó del valor aplastaba una lectura nítida: una línea de IVA leída a 0.99 bajaba a 0.2295 por una fila ajena. No es cosmético: la confianza es lo que decide si una factura va a revisión manual, así que aplastarla manda a revisar lo que estaba bien leído. Ahora sale de las filas que APORTARON. Para el CUFE, de las filas cuyo texto aporta un fragmento del identificador encontrado.

**Líneas de IVA duplicadas** (las dos fuentes). El detalle y el resumen imprimen la misma tarifa, `_iva_cents` las sumaba, el cuadre monetario no cerraba y `UNRECONCILED_TOTALS_PENALTY` castigaba TODOS los campos monetarios — un duplicado de presentación degradaba la factura entera. Ahora se deduplica por tarifa en las dos fuentes.

**El título del documento salía como nombre del comercio.** El fallback de encabezado solo descartaba líneas que coincidieran con `ALL_LABELS`, y un título no es una etiqueta: `"FACTURA ELECTRONICA DE VENTA"` se publicaba como `comercioNombre`. Nuevo `DOCUMENT_TITLES` en `domain/labels.py` — en el dominio y no en una de las dos fuentes, porque las dos lo necesitan y dos copias de una regla es exactamente cómo una regla se separa de sí misma, que es la causa de casi todo lo de L24.

**`CUFE` no estaba en `ALL_LABELS`.** Esa era la causa real de que una página cuya primera fila es la etiqueta del CUFE diera `comercioNombre = "CUFE"`: el filtro solo descarta lo que reconoce como etiqueta, y nadie había registrado esa. Agregado `IDENTIFIER_LABEL` (CUFE, CUDE, CUDS) al dominio.

**Medianoche inventada.** `time_suffix(...) or 'T00:00:00'` afirmaba una hora que no está en el papel, y hacía que las dos fuentes reportaran valores distintos del mismo hecho — el camino PDF emite la fecha pelada. Ahora OCR también.

**Un porcentaje ajeno descartaba la línea de IVA.** `_printed_rate` cortaba en la primera celda con `%` y usaba `search`, así que en `DESC 10% IVA 19%` solo veía el 10, que no es una tarifa legal, y perdía la línea entera. Ahora recorre todas las tarifas de la fila con `finditer`, se queda con las legales, y si hay más de una distinta devuelve `None` en vez de elegir.

**Un `ValFac` de cero bloqueaba el respaldo.** `is not None` lo satisfacía, así que no caía a `ValTolFac` menos impuestos y se perdía la línea de IVA. Cero no es una base gravable sobre la que calcular una tarifa.

Evidencia: RED observado en los siete antes de arreglar (12 tests nuevos, 9 fallando por la razón correcta más 3 de control que ya pasaban), `pytest` **174 passed**, ruff y mypy estricto limpios en 40 archivos, `@cufeo/api` 188/188, `@cufeo/domain` 86/86, base de desarrollo intacta.

Dos de mis propios tests estaban mal construidos y los corregí, no el código: pasaba filas armadas a mano a `extract_from_ocr`, que recibe cajas y agrupa él mismo.

Con esto los diez hallazgos de L24 quedan cerrados. Falta la tercera ruta: `api/` y `preprocessing.py`.

Riesgo: item 6 (ningún test habría atrapado estas regresiones) e item 3 — la confianza de los campos de IVA y CUFE ahora puede ser MAYOR que antes para el mismo documento, porque ya no la aplasta una fila ajena. Es la corrección del defecto, no un efecto colateral, pero cambia un valor que el consumidor lee.

### L26 — Tercera ruta revisada: `api/`, `preprocessing.py` y `extraction_service.py` (2026-12-13)

El review delegado se topó con el límite de uso de la herramienta, así que esta ruta la revisé leyendo y probando hipótesis por ejecución — que es lo que venía haciendo igual para verificar cada hallazgo. Dos defectos, los dos reproducidos.

**1. El tope de tamaño se chequeaba DESPUÉS de materializar el documento.** `MAX_DOCUMENT_BYTES` promete en su propio comentario que un documento que se coló por el tope de la API no puede convertir el límite de memoria del contenedor en un ciclo de reinicios. No lo cumplía: `to_document()` decodificaba todo el base64 y recién después se comparaba el largo.

Medido: un documento de 60 MB —el triple del tope— llegaba a **600 MB de pico** antes de responder 413. Con `mem_limit: 1536m`, uno de alrededor de 150 MB mata al contenedor antes de que el chequeo corra. Es exactamente la falla que el tope existe para evitar.

Arreglado en dos capas, porque ninguna alcanza sola:

- Un middleware rechaza por `content-length` **antes de que Starlette lea el cuerpo**. Starlette parsea todo el JSON en memoria antes de que el handler corra, así que un tope dentro del handler es un tope tarde.
- El modelo de la petición compara el **largo del base64** contra el tope escalado 4/3, sin decodificar, porque `content-length` es declarativo: un cliente puede mentirlo u omitirlo.

El tope pasó a `extractor/limits.py`, su propio módulo: la capa HTTP y el modelo de la petición lo necesitan los dos, y dejarlo en uno obligaba al otro a importarlo de una capa de la que no debería depender — o, peor, a guardar su propia copia, que es el patrón que causó casi todo lo de L24.

Tras el arreglo, lo que el servicio suma por un documento de 60 MB bajó de 320 MB a 100 MB, y lo que queda es el cliente de prueba en el mismo proceso, no el servicio. El test que lo fija discrimina el orden: una cadena demasiado larga **y** con base64 inválido debe dar 413, no 422 — si diera 422 significaría que se decodificó primero.

**2. Un PDF con capa de texto PARCIAL se saltaba el OCR entero.** `_from_pixels` cortaba con `if text_layer: return {}`: cualquier campo que la capa de texto produjera cancelaba la lectura de la página. Un PDF con encabezado en texto sobre un cuerpo escaneado —de los más comunes, un PDF que envuelve una foto pero trae su título como texto— entregaba `comercioNombre` y **perdía todas las cifras**.

Verificado: una capa de texto que solo da el nombre del comercio produce exactamente ese campo y nada más, y el OCR nunca corre.

Lo que más molesta del defecto es que `_merge` ya resolvía el caso bien: la capa de texto gana campo por campo y el OCR rellena el resto. El atajo no estaba evitando un conflicto, estaba tirando datos. El objetivo de no pagar una inferencia cuando la capa de texto ya alcanza es razonable; "algún campo" era la prueba equivocada de "alcanza".

Ahora la prueba es el **total**: sin él no hay nada que declarar, por más que se haya leído el nombre del comercio. Fijado con dos tests que espían si el OCR llegó a correr, que es la decisión misma y no su efecto.

Revisado y sin hallazgos: el registro de los tres manejadores de excepción apilados (verificado que los tres quedan registrados, porque si uno se perdiera su error sería 500 en vez de 422 y la cola lo reintentaría para siempre), el orden del `lifespan` (contrato y modelos antes de marcar listo), `_merge_pages` (la primera página que trae un campo gana, como dice su docstring), y el recorte de resolución de `preprocessing.py`.

Evidencia: RED observado en los dos antes de arreglar, `pytest` **179 passed** (5 nuevos), ruff y mypy estricto limpios en 43 archivos, `@cufeo/api` 188/188, `@cufeo/domain` 86/86, base de desarrollo intacta.

**Con esto las tres rutas del servicio quedan revisadas**: `domain/` (L23, 4 defectos), `sources/` (L24 y L25, 10 defectos) y `api/` más el orquestador (2 defectos). Dieciséis en total, todos reproducidos ejecutando el código antes de aceptarlos, y todos en código cuyos tests pasaban.

Riesgo: item 5 (entorno y despliegue) — el middleware nuevo rechaza por una cabecera que un cliente controla, y el tope del cuerpo (`MAX_BASE64_CHARACTERS` más 64 KB de margen) tiene que seguir siendo mayor que lo que el adaptador de Node manda de verdad: el base64 del documento más el payload del QR. Hoy la API corta las subidas en 20 MB, el mismo tope, así que hay margen; si alguien sube ese tope en la API sin tocar este, el servicio empieza a responder 413 a documentos legítimos.

### L27 — T050 (specs/001): documentar la extracción determinista en el README (2026-12-13)

Tarea histórica de `specs/001-captura-facturas/tasks.md`, abierta desde antes de que esta feature existiera ("Documentación de despliegue: README con `docker compose up`, costo operativo esperado de `research.md`"). Se cierra ahora porque el README describía un solo motor de extracción y dos variables (`EXTRACTION_PROVIDER` + su API key) cuando el sistema real tiene dos motores, un perfil de compose opcional y tres variables más.

Agregado, verificado contra el código y no de memoria:

- Nueva sección `## Extracción determinista (sin modelo de lenguaje)`, entre "Captura de facturas electrónicas en PDF" y "Registro y cuentas" — mismo lugar temático que el resto del pipeline de captura/extracción.
- `## Stack`: el bullet de extracción ahora nombra los dos motores y cómo se eligen.
- `## Requisitos`: Python 3.13 + `uv`, marcado explícitamente como condicional ("solo si se va a correr o modificar `apps/extractor` fuera de Docker").
- `## Desarrollo local`: la variable `EXTRACTION_PROVIDER` ahora aclara que es solo del motor `llm`.
- `## Despliegue`: el comando con `--profile deterministic`, y por qué el comando de siempre no cambia si no se activa.
- `## Costo operativo estimado`: el `+~1.5 GB de RAM` del motor determinista, declarado aparte y no sumado al total — es opcional, constitution Principio VII v2.4.0.

Cada número y cada variable se verificó contra el archivo real (`env.schema.ts`, `docker-compose.yml`, `apps/api/package.json`) antes de escribirse, no se repitió de memoria del resto de esta conversación.

No se tocó `specs/007-despliegue-produccion/quickstart.md` ni los demás `README` de `specs/`: esta tarea es del README raíz, que es el único punto de entrada que alguien nuevo lee primero.

Riesgo: none. Cambio puramente documental, verificado por lectura contra el código fuente, no ejecutable.
