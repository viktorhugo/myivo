"""Colombian monetary parsing.

A silently wrong amount is the worst failure mode of this service: nothing
downstream can tell a correctly read 1.785.000 from a 1785000.00 that was
read as 1.785 and multiplied by nothing. Every rule below is pinned here.
"""

import pytest

from extractor.domain.amounts import parse_amount_to_cents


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
