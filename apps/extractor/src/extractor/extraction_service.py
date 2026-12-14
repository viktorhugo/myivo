"""Deterministic invoice extraction: a pure function over its input.

Three sources, in descending order of how much they can be trusted:

1. the DIAN QR payload, already decoded by the caller — exact data, what the
   issuer reported to the tax authority;
2. the text layer a digitally generated PDF carries — exact characters, whose
   meaning comes from printed labels;
3. OCR over the pixels — a reading, which infers the characters as well as
   their meaning, so it is always the weakest argument to :func:`_merge`.

A document none of them can read still produces a successful response whose
fields are null and whose confidence map is empty. That is a result, not a
failure — the caller can tell it apart from "the service broke", because the
second one is an error response.

The service owns no database, no cache and no state. Nothing in this module
may acquire one: the Node API remains the only owner of state and of per-user
isolation (feature spec S2).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from extractor.domain.confidence import Fields, apply_totals_reconciliation
from extractor.domain.contract import load_contract
from extractor.domain.response import build_response
from extractor.preprocessing import decode_image, render_pdf_pages
from extractor.sources.ocr import extract_from_ocr, read_boxes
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
    """Extract what the deterministic sources can prove, in contract shape.

    The nesting is the trust order, written out rather than implied: OCR is
    the innermost and therefore weakest argument, the text layer overrides it,
    and the QR overrides both.
    """
    text_layer = _from_text_layer(document)
    fields = _merge(
        _merge(_from_pixels(document, text_layer), text_layer),
        extract_from_qr_payload(qr_payload),
    )
    return build_response(apply_totals_reconciliation(fields), load_contract())


def _from_text_layer(document: Document) -> Fields:
    if document.type is not DocumentType.PDF:
        return {}
    return extract_from_pdf_text(read_text_layer(document.content))


#: El campo que decide si un documento está extraído de forma útil. Sin el
#: total no hay nada que declarar, por más que se haya leído el nombre del
#: comercio.
_FIELD_THAT_MAKES_A_DOCUMENT_USABLE = "totalCentavos"


def _from_pixels(document: Document, text_layer: Fields) -> Fields:
    """Read the page with OCR — for an image, or for a PDF that is really one.

    A PDF whose text layer already carries the total is NOT read again. Exact
    characters are available, so an inference costing over a second per
    document would buy a worse reading of the same page.

    The test is the TOTAL and not "any field at all". With "any field", a PDF
    carrying a text header over a scanned body — one of the most common real
    documents, a PDF wrapping a photo but with its title as text — yielded the
    merchant name and then skipped the page entirely, losing every figure on
    it. `_merge` already resolves the overlap field by field, with the text
    layer winning, so the shortcut was not avoiding a conflict: it was
    discarding data.

    A PDF whose text layer yielded nothing is a scan or a phone photo wrapped
    in a PDF: marks on the page and nothing to read as text. Rendering it is
    the only way those marks reach a reader at all.
    """
    if document.type is DocumentType.PDF:
        if _FIELD_THAT_MAKES_A_DOCUMENT_USABLE in text_layer:
            return {}
        return _merge_pages(render_pdf_pages(document.content))
    return extract_from_ocr(read_boxes(decode_image(document.content)))


def _merge_pages(pages: Sequence[Any]) -> Fields:
    """Later pages do not overwrite what an earlier page already proved.

    An invoice repeats its totals in a summary; the first page that carries a
    field is the one that printed it as part of the document.
    """
    fields: Fields = {}
    for page in pages:
        fields = _merge(extract_from_ocr(read_boxes(page)), fields)
    return fields


def _merge(weaker: Fields, stronger: Fields) -> Fields:
    """Field by field, the better-evidenced source wins.

    Per field and not per document: a QR carries no merchant name, so the
    text layer's name survives next to the QR's figures instead of the whole
    weaker source being discarded.
    """
    return {**weaker, **stronger}
