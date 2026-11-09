"""Legal Colombian IVA rates and the monetary balance of an invoice.

Both rules live in the domain because every source needs them: the QR reports
an IVA amount and no rate, a PDF text layer prints the rate beside the amount,
and OCR reads whichever of the two the paper shows.
"""

from extractor.domain.confidence import (
    BASE_CONFIDENCE,
    UNRECONCILED_TOTALS_PENALTY,
    FieldValue,
    apply_totals_reconciliation,
    monetary_balance,
)
from extractor.domain.iva import LEGAL_IVA_RATES, snap_to_legal_rate
from extractor.domain.source import Source

PDF = Source.PDF_TEXT_LAYER


def test_the_legal_rates_are_the_three_colombian_ones() -> None:
    assert sorted(LEGAL_IVA_RATES) == [0.0, 5.0, 19.0]


def test_snaps_a_computed_ratio_onto_a_legal_rate() -> None:
    assert snap_to_legal_rate(19.0) == 19.0
    assert snap_to_legal_rate(18.98) == 19.0
    assert snap_to_legal_rate(5.02) == 5.0
    assert snap_to_legal_rate(0.0) == 0.0


def test_refuses_to_present_a_rate_that_does_not_exist_in_colombia() -> None:
    # 13% was a real rate in other countries and is not one here. Snapping it
    # to 19 would invent a declaration the issuer never made.
    assert snap_to_legal_rate(13.0) is None
    assert snap_to_legal_rate(16.0) is None
    assert snap_to_legal_rate(10.0) is None


def test_the_balance_holds_when_subtotal_plus_taxes_plus_tip_is_the_total() -> None:
    fields = {
        "subtotalCentavos": FieldValue.reported(1_500_000, PDF),
        "ivaPorTarifa": FieldValue.reported([{"tarifa": 19.0, "valorCentavos": 285_000}], PDF),
        "propinaCentavos": FieldValue.reported(150_000, PDF),
        "totalCentavos": FieldValue.reported(1_935_000, PDF),
    }
    assert monetary_balance(fields) is True


def test_the_balance_fails_when_the_parts_do_not_make_the_total() -> None:
    fields = {
        "subtotalCentavos": FieldValue.reported(1_500_000, PDF),
        "ivaPorTarifa": FieldValue.reported([{"tarifa": 19.0, "valorCentavos": 285_000}], PDF),
        "totalCentavos": FieldValue.reported(1_800_000, PDF),
    }
    assert monetary_balance(fields) is False


def test_the_balance_is_unknown_when_there_is_nothing_to_check() -> None:
    # An invoice that reports only a total cannot contradict itself, and
    # answering "it balances" would be the invented confidence this module
    # exists to avoid. `None` is "no evidence either way".
    only_total = {"totalCentavos": FieldValue.reported(1_785_000, PDF)}
    assert monetary_balance(only_total) is None

    no_components = {
        "subtotalCentavos": FieldValue.reported(1_500_000, PDF),
        "totalCentavos": FieldValue.reported(1_785_000, PDF),
    }
    assert monetary_balance(no_components) is None


def test_an_unknown_balance_leaves_every_confidence_alone() -> None:
    fields = {"totalCentavos": FieldValue.reported(1_785_000, PDF)}
    assert apply_totals_reconciliation(fields) == fields


def test_a_failed_balance_lowers_every_monetary_confidence_together() -> None:
    fields = {
        "subtotalCentavos": FieldValue.reported(1_500_000, PDF),
        "ivaPorTarifa": FieldValue.reported([{"tarifa": 19.0, "valorCentavos": 285_000}], PDF),
        "totalCentavos": FieldValue.reported(1_800_000, PDF),
    }
    adjusted = apply_totals_reconciliation(fields)
    expected = BASE_CONFIDENCE[PDF] * UNRECONCILED_TOTALS_PENALTY
    assert adjusted["subtotalCentavos"].confidence == expected
    assert adjusted["totalCentavos"].confidence == expected
