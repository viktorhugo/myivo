"""OCR as a source, and the Colombian tax rules it needs (feature spec S6).

The requirement that shapes this whole module: **every monetary value is
parsed from the geometry of its own box, never from the concatenated text of
a line.** Both engines measured for this feature merged a quantity into a
price on at least one item line — RapidOCR produced ``18.900`` where the
truth was a quantity of 1 and a price of 8.900, paddlepaddle produced
``3 11.400`` — and a plausible wrong amount is the worst failure mode of this
project, worse than extracting nothing at all.
"""

import numpy as np
import pytest

from extractor.domain.confidence import (
    BASE_CONFIDENCE,
    BOX_PAIRING_PENALTY,
    POSITIONAL_HEURISTIC_PENALTY,
    UNVERIFIABLE_CHECK_DIGIT_PENALTY,
)
from extractor.domain.geometry import TextBox
from extractor.domain.source import Source
from extractor.sources.ocr import extract_from_ocr, read_boxes
from tests.receipt_builder import RECEIPT_LINES, faded, noisy, receipt, shadowed, skewed

OCR_CONFIDENCE = BASE_CONFIDENCE[Source.OCR]
PDF_CONFIDENCE = BASE_CONFIDENCE[Source.PDF_TEXT_LAYER]

#: A perfect reading, so that the tests below measure the RULES and not the
#: engine's score for a particular fixture.
CERTAIN = 1.0


def box(
    text: str, left: float, top: float, *, width: float = 90, score: float = CERTAIN
) -> TextBox:
    return TextBox(text=text, left=left, top=top, right=left + width, bottom=top + 18, score=score)


@pytest.fixture(scope="module")
def clean_boxes() -> tuple[TextBox, ...]:
    """The synthetic receipt, read by the real engine. Loaded once."""
    return read_boxes(receipt())


# --------------------------------------------------------------------------
# The rule that matters most: amounts come from boxes, never from lines.
# --------------------------------------------------------------------------


def test_the_engine_keeps_a_quantity_and_a_price_in_separate_boxes(
    clean_boxes: tuple[TextBox, ...],
) -> None:
    texts = [item.text for item in clean_boxes]
    assert "1" in texts
    assert "8.900" in texts
    # The exact merge that was measured. If this ever appears, the reading of
    # the bill is twice the bill.
    assert "18.900" not in texts


def test_never_reads_an_amount_out_of_a_merged_token() -> None:
    # A row the engine merged anyway: quantity and price in ONE box. The
    # amount must be refused, leaving the field absent, rather than resolved
    # by picking one of the two numbers.
    merged = [box("TOTAL A PAGAR", 10, 100), box("1 8.900", 300, 100)]
    assert "totalCentavos" not in extract_from_ocr(merged)


def test_never_reads_an_amount_from_the_text_of_a_whole_row() -> None:
    # `IVA 19% 8.873` as three boxes on one row: joining the row gives two
    # numbers, so the amount can only come from its own box.
    row = [box("IVA", 10, 100, width=30), box("19%", 50, 100, width=40), box("8.873", 300, 100)]
    fields = extract_from_ocr(row)
    assert fields["ivaPorTarifa"].value == [{"tarifa": 19.0, "valorCentavos": 887_300}]


# --------------------------------------------------------------------------
# Reading a whole receipt
# --------------------------------------------------------------------------


def test_reads_the_figures_of_a_synthetic_receipt(clean_boxes: tuple[TextBox, ...]) -> None:
    fields = extract_from_ocr(clean_boxes)

    assert fields["subtotalCentavos"].value == 4_670_000
    assert fields["totalCentavos"].value == 6_024_300
    assert fields["propinaCentavos"].value == 467_000
    assert fields["ivaPorTarifa"].value == [{"tarifa": 19.0, "valorCentavos": 887_300}]
    assert fields["comercioNIT"].value == "890300279-4"
    assert fields["fechaHoraCompra"].value == "2026-11-07T19:42:00"
    assert fields["comercioNombre"].value == "RESTAURANTE LA ESQUINA SAS"
    assert all(field.source is Source.OCR for field in fields.values())


def test_the_receipt_it_reads_actually_balances(clean_boxes: tuple[TextBox, ...]) -> None:
    # 46.700 + 8.873 + 4.670 = 60.243. The cross-check has to find this, or
    # the confidences below would all be carrying the unreconciled penalty.
    from extractor.domain.confidence import monetary_balance

    assert monetary_balance(extract_from_ocr(clean_boxes)) is True


def test_reads_a_degraded_receipt_without_any_preprocessing() -> None:
    # The regression guard for the preprocessing decision: deskewing and
    # binarising were measured against this engine and were worse than or
    # equal to doing nothing on every variant, so nothing is "fixed" before
    # OCR. This is the evidence that the raw page is enough.
    degraded = noisy(shadowed(skewed(faded(receipt()), 4.0)))
    fields = extract_from_ocr(read_boxes(degraded))
    assert fields["totalCentavos"].value == 6_024_300
    assert fields["subtotalCentavos"].value == 4_670_000


def test_yields_nothing_from_a_blank_page() -> None:
    blank = np.full((400, 400), 255, dtype=np.uint8)
    assert extract_from_ocr(read_boxes(blank)) == {}


# --------------------------------------------------------------------------
# NIT: the DIAN módulo 11 check digit, used rather than stripped
# --------------------------------------------------------------------------


def test_reads_a_nit_whose_check_digit_validates() -> None:
    fields = extract_from_ocr([box("NIT 890300279-4", 10, 10, width=200)])
    assert fields["comercioNIT"].value == "890300279-4"
    assert fields["comercioNIT"].confidence == OCR_CONFIDENCE


def test_refuses_a_nit_whose_check_digit_does_not_validate() -> None:
    # 890.300.279-7 is not a valid NIT: módulo 11 over 890300279 gives 4. For
    # a reading — as opposed to exact data — a failing check digit is evidence
    # that a digit was misread, and a NIT that is one digit off belongs to
    # somebody else.
    assert "comercioNIT" not in extract_from_ocr([box("NIT 890300279-7", 10, 10, width=200)])


def test_lowers_confidence_for_a_nit_printed_without_its_check_digit() -> None:
    # Unverifiable, not invalid: plenty of receipts print the NIT bare. The
    # value is kept and the confidence says it could not be checked.
    fields = extract_from_ocr([box("NIT 890.300.279", 10, 10, width=200)])
    assert fields["comercioNIT"].value == "890300279"
    assert fields["comercioNIT"].confidence == pytest.approx(
        OCR_CONFIDENCE * UNVERIFIABLE_CHECK_DIGIT_PENALTY
    )


def test_pairs_a_nit_label_with_the_value_box_beside_it() -> None:
    fields = extract_from_ocr([box("NIT", 10, 10, width=30), box("890300279-4", 60, 10)])
    assert fields["comercioNIT"].value == "890300279-4"
    assert fields["comercioNIT"].confidence == pytest.approx(OCR_CONFIDENCE * BOX_PAIRING_PENALTY)


# --------------------------------------------------------------------------
# IVA rates
# --------------------------------------------------------------------------


def test_reads_each_legal_colombian_rate() -> None:
    for rate in (19, 5, 0):
        fields = extract_from_ocr([box(f"IVA {rate}%", 10, 10), box("8.873", 300, 10)])
        assert fields["ivaPorTarifa"].value == [
            {"tarifa": float(rate), "valorCentavos": 887_300}
        ], rate


def test_refuses_a_rate_that_does_not_exist_in_colombia() -> None:
    # A printed `13%` on a Colombian invoice is a misread, not a declaration.
    # Emitting it would put a rate in the output that no law allows.
    assert "ivaPorTarifa" not in extract_from_ocr([box("IVA 13%", 10, 10), box("8.873", 300, 10)])


def test_refuses_an_iva_amount_with_no_rate_beside_it() -> None:
    # Computing the rate would need a base this source also only read, so the
    # result would be a guess built on a guess.
    assert "ivaPorTarifa" not in extract_from_ocr([box("IVA", 10, 10), box("8.873", 300, 10)])


# --------------------------------------------------------------------------
# Confidence: calculated, and below every exact source
# --------------------------------------------------------------------------


def test_ocr_is_worth_less_than_the_pdf_text_layer() -> None:
    # OCR infers the CHARACTERS as well as their meaning; the text layer only
    # infers the meaning. Anything else would let a reading outrank exact data.
    assert OCR_CONFIDENCE < PDF_CONFIDENCE


def test_multiplies_the_confidence_by_the_engines_own_reading_score() -> None:
    # Two questions, not one (the lesson recorded from Veryfi's API): "did I
    # read these characters right" is the engine's score, "does this value
    # belong in this field" is the source and its penalties. Both are
    # calculated, neither is written down by hand.
    unsure = [box("TOTAL A PAGAR", 10, 100, score=0.6), box("60.243", 300, 100, score=0.6)]
    fields = extract_from_ocr(unsure)
    assert fields["totalCentavos"].confidence == pytest.approx(
        OCR_CONFIDENCE * BOX_PAIRING_PENALTY * 0.6
    )


def test_a_merchant_name_read_from_its_position_loses_more() -> None:
    fields = extract_from_ocr(
        [box("PANADERIA EL TRIGAL", 10, 10, width=300), box("TOTAL 1.500", 10, 60, width=200)]
    )
    assert fields["comercioNombre"].value == "PANADERIA EL TRIGAL"
    assert fields["comercioNombre"].confidence == pytest.approx(
        OCR_CONFIDENCE * POSITIONAL_HEURISTIC_PENALTY
    )


# --------------------------------------------------------------------------
# CUFE
# --------------------------------------------------------------------------


def test_reads_a_cufe_printed_across_two_rows() -> None:
    cufe = "9f" * 48
    fields = extract_from_ocr(
        [
            box("CUFE", 10, 10, width=40),
            box(cufe[:48], 10, 40, width=400),
            box(cufe[48:], 10, 70, width=400),
        ]
    )
    assert fields["cufeImpreso"].value == cufe


def test_the_fixture_receipt_is_laid_out_in_columns() -> None:
    # Guards the fixture itself: a receipt rendered as one flat line per row
    # would make every test above pass for the wrong reason.
    quantities = [line[0] for line in RECEIPT_LINES if line[0] and line[0] != "CANT"]
    assert quantities == ["1", "3", "1"]


def test_runs_one_inference_at_a_time() -> None:
    """Concurrency is bounded here, not by the container's memory limit.

    FastAPI runs a synchronous endpoint in a thread pool, so without this the
    container would attempt one inference per concurrent request. Each one
    peaks around a gigabyte, so two of them on a small VPS is an out-of-memory
    kill — and an out-of-memory kill drops every request in flight, not just
    the ones that caused it.
    """
    import threading

    import numpy as np

    from extractor.sources import ocr

    running = 0
    highest = 0
    guard = threading.Lock()

    class Probe:
        def __call__(self, page: object) -> object:
            nonlocal running, highest
            with guard:
                running += 1
                highest = max(highest, running)
            try:
                threading.Event().wait(0.05)
                return None
            finally:
                with guard:
                    running -= 1

    original = ocr.load_engine
    ocr.load_engine = lambda: Probe()  # type: ignore[assignment]
    try:
        threads = [
            threading.Thread(target=lambda: ocr.read_boxes(np.zeros((4, 4), dtype=np.uint8)))
            for _ in range(4)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    finally:
        ocr.load_engine = original

    assert highest == 1
