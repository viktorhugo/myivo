"""The PDF text layer as a source.

A digitally generated Colombian invoice carries its figures as real text.
Those characters are exact — but their meaning comes from printed labels that
differ between issuers, so they are worth less than the QR and are read only
through labels this service recognises.
"""

import pytest

from extractor.domain.confidence import (
    BASE_CONFIDENCE,
    POSITIONAL_HEURISTIC_PENALTY,
)
from extractor.domain.source import Source
from extractor.sources.pdf_text_layer import (
    UnreadableDocumentError,
    extract_from_pdf_text,
    read_text_layer,
)
from tests.pdf_builder import pdf_with_text, pdf_without_text_layer

PDF_CONFIDENCE = BASE_CONFIDENCE[Source.PDF_TEXT_LAYER]

INVOICE_LINES = [
    "Restaurante La Esquina S.A.S.",
    "NIT: 900.123.456-8",
    "Factura electronica de venta FE-1234",
    "Fecha de emision: 07/11/2026  Hora: 10:53:10",
    "SUBTOTAL            $ 1.500.000",
    "IVA (19%)           $ 285.000",
    "IMPOCONSUMO         $ 0",
    "PROPINA             $ 0",
    "TOTAL A PAGAR       $ 1.785.000",
]


def test_reads_the_text_layer_of_a_digitally_generated_pdf() -> None:
    text = read_text_layer(pdf_with_text(INVOICE_LINES))
    assert "TOTAL A PAGAR" in text
    assert "1.785.000" in text


def test_reports_an_empty_text_layer_for_a_pdf_that_only_holds_marks() -> None:
    # A scan or a photo wrapped in a PDF. Empty is the correct answer for
    # this slice, which does no OCR.
    assert read_text_layer(pdf_without_text_layer()).strip() == ""


def test_refuses_bytes_that_are_not_a_pdf() -> None:
    with pytest.raises(UnreadableDocumentError):
        read_text_layer(b"this is not a pdf at all")


def test_maps_labelled_figures_onto_contract_fields() -> None:
    fields = extract_from_pdf_text("\n".join(INVOICE_LINES))

    assert fields["comercioNombre"].value == "Restaurante La Esquina S.A.S."
    # -8 es el dígito de verificación real de 900123456 por módulo 11.
    # El fixture decía -7, que es un NIT imposible: antes pasaba porque este
    # camino no validaba nada.
    assert fields["comercioNIT"].value == "900123456-8"
    assert fields["fechaHoraCompra"].value == "2026-11-07T10:53:10"
    assert fields["subtotalCentavos"].value == 150_000_000
    assert fields["totalCentavos"].value == 178_500_000
    assert fields["ivaPorTarifa"].value == [{"tarifa": 19.0, "valorCentavos": 28_500_000}]
    assert fields["impuestoConsumoCentavos"].value == 0
    assert fields["propinaCentavos"].value == 0
    assert all(field.source is Source.PDF_TEXT_LAYER for field in fields.values())


def test_does_not_read_a_subtotal_as_a_total() -> None:
    fields = extract_from_pdf_text("SUBTOTAL $ 1.500.000")
    assert "totalCentavos" not in fields
    assert fields["subtotalCentavos"].value == 150_000_000


def test_trusts_a_labelled_merchant_name_more_than_the_top_line() -> None:
    labelled = extract_from_pdf_text("ACME\nRazon social: Comercializadora Andina Ltda.")
    assert labelled["comercioNombre"].value == "Comercializadora Andina Ltda."
    assert labelled["comercioNombre"].confidence == PDF_CONFIDENCE

    positional = extract_from_pdf_text("Comercializadora Andina Ltda.\nTOTAL $ 1.000")
    assert positional["comercioNombre"].value == "Comercializadora Andina Ltda."
    assert positional["comercioNombre"].confidence == (
        PDF_CONFIDENCE * POSITIONAL_HEURISTIC_PENALTY
    )


def test_reads_several_iva_rates_as_several_tax_lines() -> None:
    fields = extract_from_pdf_text("IVA 19% $ 190.000\nIVA (5%) $ 25.000")
    assert fields["ivaPorTarifa"].value == [
        {"tarifa": 19.0, "valorCentavos": 19_000_000},
        {"tarifa": 5.0, "valorCentavos": 2_500_000},
    ]


def test_reads_a_cufe_printed_as_text_even_when_it_wraps_across_lines() -> None:
    cufe = "9f" * 48
    fields = extract_from_pdf_text(f"CUFE:\n{cufe[:60]}\n{cufe[60:]}")
    assert fields["cufeImpreso"].value == cufe


def test_yields_nothing_from_a_page_with_no_recognisable_labels() -> None:
    assert extract_from_pdf_text("gracias por su compra\nvuelva pronto") == {}
