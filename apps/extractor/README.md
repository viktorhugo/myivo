# apps/extractor — deterministic invoice extraction

A small internal HTTP service that extracts invoice data **without a language
model**. It is the second implementation behind the domain's
`InvoiceExtractor` port; the LLM-based one stays the default, and
`EXTRACTION_ENGINE` chooses between them (feature spec S1).

This slice implements two deterministic sources. Both are exact data rather
than a reading of the page:

1. **The DIAN QR payload.** Per the Anexo Técnico de la Factura Electrónica de
   Venta v1.9 it may carry `NumFac, FecFac, HorFac, NitFac, DocAdq, ValFac,
   ValIva, ValOtroIm, ValTolFac` plus `CUFE` and a lookup URL. It is what the
   issuer reported to the tax authority, so it gets the highest confidence
   this service hands out.
2. **The text layer of a digitally generated PDF.** Real characters, no OCR —
   but their meaning comes from printed labels that differ between issuers, so
   it is trusted less than the QR.

**There is no OCR in this slice.** A photograph with no usable QR, or a scan
wrapped in a PDF, produces a successful response whose fields are `null` and
whose `confianzaCampos` is empty. That is the correct answer here, not a
failure. The OCR path is a later task.

## Why Python, and why a separate service

Recorded in `odd/tasks/extractor-determinista.md` (spec S2), in short:

- **Python**, because PaddleOCR PP-OCRv5 has a Latin-alphabet model and leads
  the traditional engines on receipt benchmarks, while `tesseract.js` — the
  only reasonable Node route — trails them.
- **A separate service**, because of memory isolation: PP-OCR 3.x has been
  reported consuming tens of gigabytes of RSS on CPU. Inside the Nest process
  that would take authentication down with the extraction.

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

- the QR is worth more than the PDF text layer;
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

## Development

```sh
make install     # uv venv + dependencies
make check       # lint + typecheck + tests
make dev         # uvicorn with reload on :8000
```

Requires `uv` and Python 3.13.
