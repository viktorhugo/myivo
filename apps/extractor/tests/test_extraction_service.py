"""End-to-end behaviour of the deterministic extraction, below the HTTP layer."""

from typing import Any

import pytest

from extractor.domain.confidence import (
    BASE_CONFIDENCE,
    UNRECONCILED_TOTALS_PENALTY,
)
from extractor.domain.contract import load_contract
from extractor.domain.source import Source
from extractor.extraction_service import Document, DocumentType, extract_invoice
from extractor.sources.pdf_text_layer import UnreadableDocumentError
from extractor.sources.qr_payload import QrPayload
from tests.pdf_builder import pdf_with_text, pdf_without_text_layer

QR_CONFIDENCE = BASE_CONFIDENCE[Source.QR_PAYLOAD]
PDF_CONFIDENCE = BASE_CONFIDENCE[Source.PDF_TEXT_LAYER]

PDF_LINES = [
    "Restaurante La Esquina S.A.S.",
    "NIT: 900.123.456-7",
    "Fecha de emision: 07/11/2026",
    "SUBTOTAL        $ 1.500.000",
    "IVA (19%)       $ 285.000",
    "TOTAL A PAGAR   $ 1.785.000",
]

QR_CAMPOS = {
    "NumFac": "FE-1234",
    "FecFac": "2026-11-07",
    "HorFac": "10:53:10-05:00",
    "NitFac": "900123456",
    "DocAdq": "1020304050",
    "ValFac": "1500000.00",
    "ValIva": "285000.00",
    "ValTolFac": "1785000.00",
}


def pdf_document(lines: list[str] | None = None) -> Document:
    content = pdf_with_text(lines) if lines is not None else pdf_without_text_layer()
    return Document(content=content, type=DocumentType.PDF)


def photo_document() -> Document:
    """A real, readable image with nothing on it.

    A REAL image, since OCR now reads the pixels: bytes that merely start
    like a JPEG are a client error (422) rather than a photo of nothing,
    which is a successful empty result.
    """
    import numpy as np

    from tests.receipt_builder import as_png

    return Document(
        content=as_png(np.full((400, 300), 255, dtype=np.uint8)), type=DocumentType.IMAGE
    )


def no_qr() -> QrPayload:
    return QrPayload(campos={}, urlConsulta=None, cufe=None)


def test_every_response_conforms_to_the_published_contract() -> None:
    # The contract test of the Python side: the response is validated against
    # contracts/extraccion-factura.schema.json itself, never against a list
    # of fields copied into this repository.
    contract = load_contract()
    for document, qr in (
        (pdf_document(PDF_LINES), QrPayload(campos=QR_CAMPOS, urlConsulta=None, cufe="a" * 96)),
        (pdf_document(PDF_LINES), no_qr()),
        (pdf_document(), no_qr()),
        (photo_document(), no_qr()),
        (photo_document(), QrPayload(campos=QR_CAMPOS, urlConsulta=None, cufe=None)),
    ):
        contract.validate(extract_invoice(document, qr))


def test_the_qr_wins_over_the_pdf_text_layer_field_by_field() -> None:
    # Both sources carry the NIT. The QR is what the issuer reported to the
    # DIAN; the text layer is a label this service matched.
    campos = {**QR_CAMPOS, "NitFac": "901999888"}
    result = extract_invoice(
        pdf_document(PDF_LINES), QrPayload(campos=campos, urlConsulta=None, cufe=None)
    )

    assert result["comercioNIT"] == "901999888"
    assert result["confianzaCampos"]["comercioNIT"] == QR_CONFIDENCE
    # Only the text layer carries the merchant's name, so it survives.
    assert result["comercioNombre"] == "Restaurante La Esquina S.A.S."


def test_reads_a_pdf_text_layer_when_there_is_no_qr_at_all() -> None:
    result = extract_invoice(pdf_document(PDF_LINES), no_qr())

    assert result["totalCentavos"] == 178_500_000
    assert result["subtotalCentavos"] == 150_000_000
    assert result["fechaHoraCompra"] == "2026-11-07"
    assert result["confianzaCampos"]["totalCentavos"] == PDF_CONFIDENCE


def test_a_photo_without_a_usable_qr_yields_a_result_with_nothing_in_it() -> None:
    # Correct for this slice, which does no OCR: null fields and no
    # confidence entries, not an error.
    result = extract_invoice(photo_document(), no_qr())

    assert result["totalCentavos"] is None
    assert result["comercioNombre"] is None
    assert result["confianzaCampos"] == {}
    assert result["ivaPorTarifa"] == []
    assert result["items"] == []
    assert result["múltiplesDocumentos"] is False


def test_a_pdf_without_a_text_layer_yields_the_same_empty_result() -> None:
    result = extract_invoice(pdf_document(), no_qr())
    assert result["confianzaCampos"] == {}
    assert result["totalCentavos"] is None


def test_the_currency_default_carries_no_confidence_entry() -> None:
    # The contract requires a currency, and no deterministic source reports
    # one. COP is this service's default, not something it extracted, so
    # claiming any confidence in it would be inventing evidence.
    result = extract_invoice(photo_document(), no_qr())
    assert result["moneda"] == "COP"
    assert "moneda" not in result["confianzaCampos"]


def test_lowers_every_monetary_confidence_when_the_invoice_does_not_add_up() -> None:
    campos = {**QR_CAMPOS, "ValTolFac": "9999999.00"}
    result = extract_invoice(
        photo_document(), QrPayload(campos=campos, urlConsulta=None, cufe=None)
    )

    confidences = result["confianzaCampos"]
    assert confidences["totalCentavos"] == QR_CONFIDENCE * UNRECONCILED_TOTALS_PENALTY
    assert confidences["subtotalCentavos"] == QR_CONFIDENCE * UNRECONCILED_TOTALS_PENALTY
    # A non-monetary field is untouched: the arithmetic says nothing about it.
    assert confidences["comercioNIT"] == QR_CONFIDENCE


def test_keeps_full_confidence_when_the_invoice_adds_up() -> None:
    result = extract_invoice(
        photo_document(), QrPayload(campos=QR_CAMPOS, urlConsulta=None, cufe=None)
    )
    assert result["confianzaCampos"]["totalCentavos"] == QR_CONFIDENCE


def test_refuses_a_pdf_it_cannot_open() -> None:
    with pytest.raises(UnreadableDocumentError):
        extract_invoice(Document(content=b"not a pdf", type=DocumentType.PDF), no_qr())


def image_document(image: Any) -> Document:
    from tests.receipt_builder import as_png

    return Document(content=as_png(image), type=DocumentType.IMAGE)


def test_extracts_a_photographed_receipt_through_ocr() -> None:
    from tests.receipt_builder import receipt

    result = extract_invoice(image_document(receipt()), QrPayload())

    assert result["totalCentavos"] == 6_024_300
    assert result["subtotalCentavos"] == 4_670_000
    assert result["comercioNIT"] == "890300279-4"
    assert result["ivaPorTarifa"] == [{"tarifa": 19.0, "valorCentavos": 887_300}]
    load_contract().validate(result)


def test_the_qr_payload_still_outranks_what_ocr_read() -> None:
    # OCR is the weakest source: it infers the characters as well as their
    # meaning. Where both have an opinion the QR must win, and the reading
    # must never be able to look as confident.
    from tests.receipt_builder import receipt

    result = extract_invoice(
        image_document(receipt()),
        QrPayload(campos={"ValTolFac": "1785000.00", "NitFac": "900123456"}),
    )

    assert result["totalCentavos"] == 178_500_000
    assert result["comercioNIT"] == "900123456"
    assert result["confianzaCampos"]["comercioNIT"] == QR_CONFIDENCE
    # The fields only OCR could see survive beside the QR's figures.
    assert result["propinaCentavos"] == 467_000
    assert result["confianzaCampos"]["propinaCentavos"] < QR_CONFIDENCE

    # And the cross-check notices that the two sources disagree: this QR's
    # total does not equal the parts OCR read off the paper, so every
    # monetary confidence drops together — including the QR's own, because
    # the service cannot tell which of them is wrong.
    assert result["confianzaCampos"]["totalCentavos"] == pytest.approx(
        QR_CONFIDENCE * UNRECONCILED_TOTALS_PENALTY
    )


def test_falls_back_to_ocr_for_a_pdf_with_no_text_layer() -> None:
    # A scan or a phone photo wrapped in a PDF: marks on the page and nothing
    # to read as text. Before OCR this produced a response of nothing but
    # nulls, which is the most common real document this service sees.
    result = extract_invoice(
        Document(content=pdf_without_text_layer(), type=DocumentType.PDF), QrPayload()
    )
    load_contract().validate(result)
    # The fixture draws a grey rectangle and no characters, so there is
    # genuinely nothing to find — the point is that it neither crashes nor
    # claims anything.
    assert result["totalCentavos"] is None


def test_does_not_run_ocr_on_a_pdf_that_has_a_text_layer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Exact characters are already available, so paying for an inference —
    # over a second per document — would buy a worse reading of the same page.
    from extractor import extraction_service

    def refuse(page: Any) -> Any:
        raise AssertionError("OCR must not run on a PDF with a text layer")

    monkeypatch.setattr(extraction_service, "read_boxes", refuse)
    result = extract_invoice(pdf_document(PDF_LINES), QrPayload())

    assert result["totalCentavos"] == 178_500_000


def test_an_image_that_is_not_an_image_is_a_client_error() -> None:
    from extractor.preprocessing import UnreadableImageError

    with pytest.raises(UnreadableImageError):
        extract_invoice(Document(content=b"not an image", type=DocumentType.IMAGE), QrPayload())
