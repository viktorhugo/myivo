"""Colombian monetary parsing.

A silently wrong amount is the worst failure mode of this service: nothing
downstream can tell a correctly read 1.785.000 from a 1785000.00 that was
read as 1.785 and multiplied by nothing. Every rule below is pinned here.
"""

import pytest

from extractor.domain.amounts import parse_amount_to_cents, parse_single_amount_token


@pytest.mark.parametrize(
    ("raw", "expected_cents"),
    [
        # DIAN QR values: dot as the decimal separator, always two decimals.
        ("1785000.00", 178_500_000),
        ("0.00", 0),
        ("1785000.5", 178_500_050),
        # Colombian printed format: dot groups thousands, comma is decimal.
        ("1.785.000", 178_500_000),
        ("$ 1.785.000", 178_500_000),
        ("$1.234.567,89", 123_456_789),
        ("1.234.567,89 COP", 123_456_789),
        ("123", 12_300),
        ("123,45", 12_345),
        # Wrong separator for Colombia (US grouping). The LAST separator is
        # the decimal one, so this must not be read as 1.23 pesos.
        ("1,234,567.89", 123_456_789),
        ("1,234,567", 123_456_700),
        # Negatives (credit notes).
        ("-1.785.000", -178_500_000),
        # Non-breaking space from a PDF text layer. The ambiguous-character
        # warning is suppressed because that exact character IS the case
        # under test: PDF viewers print it and parsers trip over it.
        ("$ 1.785.000", 178_500_000),  # noqa: RUF001
        # A three-digit tail is a thousands group, not a decimal part:
        # Colombian pesos have no sub-cent unit, so "1.500" is 1500 pesos.
        ("1.500", 150_000),
    ],
)
def test_parses_known_amount_shapes(raw: str, expected_cents: int) -> None:
    assert parse_amount_to_cents(raw) == expected_cents


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "N/A",
        "COP",
        # Inconsistent thousands grouping: neither a valid group of three nor
        # a plausible decimal part. Guessing here is how amounts go wrong.
        "1785000.000",
        "1.23.456",
        # More than two decimals: Colombian pesos have no sub-cent unit, so
        # this is a separator we failed to understand, not a precise amount.
        "1.234,5678",
        "12,34,56",
    ],
)
def test_returns_none_when_the_shape_is_not_understood(raw: str) -> None:
    assert parse_amount_to_cents(raw) is None


def test_rejects_none_and_non_string_input() -> None:
    assert parse_amount_to_cents(None) is None


class TestSignOnASingleAmountToken:
    """A credit note and a discount line print a minus, and losing it turns a
    refund into a charge of the same magnitude — a wrong amount with the right
    digits, which is this service's worst failure mode.

    The base parser reads the sign correctly; the single-token guard was
    extracting the digits with a pattern that did not include it, so the sign
    never reached the parser.
    """

    def test_reads_a_leading_minus(self) -> None:
        assert parse_single_amount_token("-1.234,56") == -123456

    def test_reads_a_discount_line_as_negative(self) -> None:
        assert parse_single_amount_token("DESCUENTO -2.000") == -200000

    def test_a_hyphen_inside_a_label_is_not_a_minus(self) -> None:
        # `SUB-TOTAL` must not make the amount negative: the hyphen is part of
        # a word, not attached to the digits.
        assert parse_single_amount_token("SUB-TOTAL 45.000") == 4500000

    def test_still_refuses_two_numbers_when_one_carries_a_sign(self) -> None:
        assert parse_single_amount_token("1 -8.900") is None

    def test_agrees_with_the_base_parser_on_the_sign(self) -> None:
        # The guard must never disagree with the only monetary parser about a
        # value it accepts; it may only refuse more.
        for raw in ("-1.234,56", "1.234,56", "-45.000", "45.000", "0,01", "-0,01"):
            assert parse_single_amount_token(raw) == parse_amount_to_cents(raw), raw


class TestTrailingSign:
    """Contabilidad imprime el signo detrás del número: ``8.900-``.

    El patrón solo aceptaba el menos como prefijo, así que lo recortaba y la
    guarda devolvía POSITIVO mientras el parser base devolvía negativo — un
    reembolso convertido en cargo, y una violación del invariante que este
    mismo archivo afirma: que la guarda nunca discrepe del parser base.
    """

    def test_reads_a_trailing_minus(self) -> None:
        assert parse_single_amount_token("8.900-") == -890000

    def test_agrees_with_the_base_parser_on_a_trailing_sign(self) -> None:
        for raw in ("8.900-", "45.000-", "-8.900", "0,01-"):
            assert parse_single_amount_token(raw) == parse_amount_to_cents(raw), raw

    def test_a_range_with_two_amounts_is_still_refused(self) -> None:
        assert parse_single_amount_token("45.000-46.000") is None

    def test_the_base_parser_does_not_read_a_hyphen_inside_a_word_as_a_sign(self) -> None:
        # `SUB-TOTAL 45.000`: el guion es parte de una palabra. El parser base
        # miraba si había un `-` en cualquier parte, sin importar dónde.
        assert parse_amount_to_cents("SUB-TOTAL 45.000") == 4500000
