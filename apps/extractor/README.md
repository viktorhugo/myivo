# apps/extractor — deterministic invoice extraction

A small internal HTTP service that extracts invoice data **without a language
model**. It is the second implementation behind the domain's
`InvoiceExtractor` port; the LLM-based one stays the default, and
`EXTRACTION_ENGINE` chooses between them (feature spec S1).

It implements three deterministic sources, in descending order of how much
they can be trusted:

1. **The DIAN QR payload.** Per the Anexo Técnico de la Factura Electrónica de
   Venta v1.9 it may carry `NumFac, FecFac, HorFac, NitFac, DocAdq, ValFac,
   ValIva, ValOtroIm, ValTolFac` plus `CUFE` and a lookup URL. It is what the
   issuer reported to the tax authority, so it gets the highest confidence
   this service hands out.
2. **The text layer of a digitally generated PDF.** Real characters, no OCR —
   but their meaning comes from printed labels that differ between issuers, so
   it is trusted less than the QR.
3. **OCR over the pixels.** A reading, not data: it infers the characters
   themselves as well as their meaning, so it is always the weakest argument
   and never overrides either source above.

A document none of them can read still produces a successful response whose
fields are `null` and whose `confianzaCampos` is empty. That is a result, not
a failure.

## OCR

### The engine: ONNX, not paddlepaddle

`rapidocr` on `onnxruntime`, which runs the PaddleOCR models without the
PaddlePaddle framework. Measured on the same synthetic receipt, two
consecutive inferences each:

| | PaddleOCR + paddlepaddle | RapidOCR + onnxruntime |
| --- | --- | --- |
| 1st inference | 21.7 s / 5196 MB | 1.7 s / 398 MB |
| 2nd inference | 28.3 s / **6408 MB** | 0.9 s / 502 MB |
| Installed size | 841 MB | 273 MB |

Memory *grows* between inferences with paddlepaddle
(PaddlePaddle/PaddleOCR#17955). The models are kept — RapidOCR runs
PP-OCRv6, newer than the v5 the other path uses — and the framework is what
was discarded. The models ship **inside the wheel**
(`site-packages/rapidocr/models/`), and the Dockerfile asserts they are there
at build time, so nothing is downloaded at run time.

Measured on this service, per document: **1.3 s** for a 760×584 receipt and
**4.8 s** for a 12 MP phone photo, with a peak of **605 MB inside the
container**. `MAX_OCR_PIXELS` caps the longest side at 2000 px so that the
cost of a request is bounded by a constant rather than by whatever resolution
a phone produces, and `sources/ocr.py` serialises inferences with a lock so
concurrent requests queue instead of multiplying that peak.

### Amounts come from box geometry, never from a line

This is the single most important rule in the OCR path. Both engines measured
for this feature merged a quantity into a price on at least one item line of
the same receipt: RapidOCR returned `18.900` where the truth was a quantity of
1 and a price of 8.900, paddlepaddle returned `3 11.400`. **A plausible wrong
amount is this service's worst failure mode — worse than extracting nothing**,
because nothing downstream can tell a wrong number from a right one.

So each box keeps its text, its position and the engine's score; boxes are
grouped into rows and read column by column; a label and its value in separate
boxes are paired by position; and
`domain/amounts.py::parse_single_amount_token` **refuses** any token holding
more than one number instead of choosing between them.

### Tilt is corrected in the coordinates, not in the image

Deskewing and binarising the page before OCR were implemented and measured
against this engine on nine variants of the receipt. Neither helped the engine
read: its detector is trained on rotated text, and its recogniser works on
grey levels, so replacing them with two tones destroyed readings that had been
perfect. The measurement table is in the docstring of
`src/extractor/preprocessing.py`.

What the tilt *did* break was this service's own row grouping: four degrees
across the 600 px between a receipt's label column and its figure column moves
the figure further than a line height, so `SUBTOTAL` ended up level with the
next row's figure and the service read **wrong** amounts, not missing ones.
The engine already reports each box as a rotated quadrilateral, so the page's
tilt is the median tilt of its boxes and the correction is free:
`domain/geometry.py` takes it out of the coordinates. With it, field
extraction is 7/7 at every tilt measured.

### A scanned PDF is rendered and read

A PDF whose text layer yields nothing is a scan or a phone photo wrapped in a
PDF — the most common real document this service sees. Its first pages are
rendered and handed to OCR. A PDF that *does* have a text layer is never read
by OCR: exact characters are already available, so an inference would buy a
worse reading of the same page at over a second per document.

## Colombian tax rules

Each rule has its own unit test (feature spec S6):

- **`domain/nit.py` — the NIT check digit**, validated with the DIAN módulo 11
  algorithm. The weight sequence is the published one and the implementation
  is checked against NITs whose check digit is public (the DIAN's own
  `800197268-4`, Ecopetrol `899999068-1`, Bancolombia `890903938-8`, Banco de
  Occidente `890300279-4`), so a transcription slip in the weights fails a
  test instead of quietly rejecting every real NIT. Three outcomes, not two: a
  check digit that *matches* is the strongest evidence a reading was correct;
  one that *contradicts* means a digit was misread, so a reading source drops
  the value rather than publishing it with a low confidence; one that is
  *absent* is unverifiable, which is a different answer again, and keeps the
  value with a penalty.
- **`domain/identifiers.py` — CUFE/CUDE**, hexadecimal, 64 **or** 96
  characters. The DIAN annex defines SHA-384 (96) while its own published
  example shows 64, so both are recognised, matching
  `packages/domain/src/tax-rules/qr-dian.ts`.
- **`domain/iva.py` — IVA rates 19 / 5 / 0.** A computed ratio is only
  presented as a rate when it lands on a legal one; a *printed* rate that is
  not legal in Colombia is refused rather than snapped onto one, because on a
  reading it is a misread and not a declaration.
- **`domain/confidence.py::monetary_balance` — `subtotal + taxes + tip =
  total`.** Three answers: it holds, it does not, or there is nothing to check
  — and "nothing to check" must not be reported as verified.

## Why Python, and why a separate service

Recorded in `odd/tasks/extractor-determinista.md` (spec S2), in short:

- **Python**, because the PaddleOCR models have a Latin-alphabet recogniser
  and lead the traditional engines on receipt benchmarks, while
  `tesseract.js` — the only reasonable Node route — trails them. That argument
  survived the engine change: what was discarded was the PaddlePaddle
  framework, not the models, and `onnxruntime` is a Python runtime for the
  same weights.
- **A separate service**, because of memory isolation. The reason is now
  measured rather than quoted from an issue report: one inference of this
  service peaks around 600 MB inside its container and the memory limit is
  1.5 GB. Inside the Nest process that budget would be shared with
  authentication, and an out-of-memory kill would take both down.

## It holds no state

No database, no cache, no queue, no disk writes. Every response is computed
from that request's body alone, and the service must never connect to
Postgres: the Node API remains the only owner of state and of per-user
isolation. That is also what lets this container die and restart without
affecting the API (spec S7).

## The data contract

`contracts/extraccion-factura.schema.json` at the repository root is the
single source of truth for the response shape. It is generated from the Zod
schema in `packages/domain` by `pnpm --filter @cufeo/domain contrato:generar`
and is never hand-edited.

This service **reads** that file rather than retyping its fields, validates
every response against it before answering, and refuses to start if it is
missing. `EXTRACTOR_CONTRACT_PATH` overrides the lookup (the container image
sets it).

## HTTP interface

### `POST /extract`

```json
{
  "document": {
    "contentBase64": "<the uploaded file, base64>",
    "type": "pdf"
  },
  "qrPayload": {
    "campos": { "NitFac": "900123456", "ValTolFac": "1785000.00" },
    "urlConsulta": null,
    "cufe": null
  }
}
```

- `document.type` is `"pdf"` or `"imagen"`, mirroring `TipoDocumentoFactura`;
  the caller detects it from the file's magic bytes.
- `qrPayload` is optional and its field names are deliberately the Spanish
  ones of `PayloadQrDian`, so the Node adapter forwards its own decoder's
  output unchanged. **This service never decodes QR codes**: the project keeps
  one QR reader, in Node.

The response body is exactly a contract document — the same shape
`extractedInvoiceDataSchema` validates — so the caller can parse it with the
domain schema directly.

| Status | Meaning |
| --- | --- |
| `200` | Extracted. Possibly with every field `null`, which is a result, not an error. |
| `413` | The document is larger than this service will hold in memory. |
| `422` | The body was not what it claimed to be (not base64, or not a PDF). Permanent: not worth retrying. |
| `500` | A defect of this service. Transient: worth retrying. |

### `GET /health`

`200 {"status": "ok", ...}` only once startup finished and the contract is
loaded; `503 {"status": "starting"}` before that. "The process is up" is not
an acceptable answer — it is the container's healthcheck.

## Confidence is calculated, never invented

`confianzaCampos` only carries entries for fields that were actually
extracted, and each value is computed from the field's source and from
cross-checks — see `src/extractor/domain/confidence.py` for the single place
every factor is defined:

- the QR is worth more than the PDF text layer, which is worth more than OCR
  (1.0, 0.75 and 0.45): OCR carries everything the text layer is unsure about,
  since the meaning comes from the same printed labels, plus a second
  independent doubt about the characters themselves;
- an OCR value is additionally multiplied by the engine's own score for that
  box, which is a separate question from the source's weight — "did I read
  these characters right" against "does this value belong in this field";
- a value *derived* rather than reported loses more (the QR reports an IVA
  amount but never its rate);
- a value mapped onto a narrower contract field loses more (`ValOtroIm`, "other
  taxes", onto `impuestoConsumoCentavos`);
- a merchant name read from its position on the page loses more than one read
  from a label naming it;
- and when `subtotal + taxes + tip` does not equal `total`, every monetary
  field loses trust together, because the service cannot tell which one is
  wrong.

`moneda` defaults to `COP` and gets **no** confidence entry: no deterministic
source reports a currency, so it is a declared default, not evidence.

## Amounts

Monetary values in the contract are integer cents. Two separator conventions
arrive here and they are mirror images of each other — the QR prints
`1785000.00` (dot as decimal), a PDF prints `$ 1.234.567,89` (dot as
thousands). Reading one as the other is off by five orders of magnitude and
nothing downstream could notice, so `src/extractor/domain/amounts.py` accepts
only shapes it can explain by an explicit rule and returns "absent" for
everything else.

## Line items are not extracted

`items` is always `[]` and `medioPago` always `null`, including on the OCR
path. The geometry needed to read an item table is in place, but which fields
a line item should carry is spec S10, which is deliberately still open: no
field enters the contract without evidence it appears in real invoices, a
concrete consumer, and its own confidence rule.

## Development

```sh
make install     # uv venv + dependencies
make check       # lint + typecheck + tests
make dev         # uvicorn with reload on :8000
```

Requires `uv` and Python 3.13.
