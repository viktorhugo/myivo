"""Deterministic invoice extraction: a pure function over its input.

This slice implements two sources, both of them exact data rather than a
reading of the page:

1. the DIAN QR payload, already decoded by the caller, and
2. the text layer a digitally generated PDF carries.

There is no OCR here, so a photograph with no usable QR produces a result
whose fields are null and whose confidence map is empty. That is the correct
answer for this slice, not a failure — the caller can tell the difference
between "nothing was extractable" and "the service broke", because the second
one is an error response.

The service owns no database, no cache and no state. Nothing in this module
may acquire one: the Node API remains the only owner of state and of per-user
isolation (feature spec S2).
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from extractor.domain.confidence import Fields, apply_totals_reconciliation
from extractor.domain.contract import load_contract
from extractor.domain.response import build_response
from extractor.sources.pdf_text_layer import extract_from_pdf_text, read_text_layer
from extractor.sources.qr_payload import QrPayload, extract_from_qr_payload


class DocumentType(StrEnum):
    """Mirrors ``TipoDocumentoFactura`` in ``packages/domain``.

    The caller detects it from the file's magic bytes, never from its
    extension or from a browser-supplied content type.
    """

    PDF = "pdf"
    IMAGE = "imagen"


@dataclass(frozen=True)
class Document:
    """The uploaded document, exactly as the user sent it.

    Not rasterised and not recompressed: rasterising a PDF destroys the text
    layer, which is the whole reason this engine receives the original.
    """

    content: bytes
    type: DocumentType


def extract_invoice(document: Document, qr_payload: QrPayload) -> dict[str, Any]:
    """Extract what the deterministic sources can prove, in contract shape."""
    fields = _merge(
        _from_document(document),
        extract_from_qr_payload(qr_payload),
    )
    return build_response(apply_totals_reconciliation(fields), load_contract())


def _from_document(document: Document) -> Fields:
    if document.type is not DocumentType.PDF:
        # An image has no text layer, and this slice reads no pixels. The QR
        # payload is all the deterministic evidence a photo carries.
        return {}
    return extract_from_pdf_text(read_text_layer(document.content))


def _merge(weaker: Fields, stronger: Fields) -> Fields:
    """Field by field, the better-evidenced source wins.

    Per field and not per document: a QR carries no merchant name, so the
    text layer's name survives next to the QR's figures instead of the whole
    weaker source being discarded.
    """
    return {**weaker, **stronger}
