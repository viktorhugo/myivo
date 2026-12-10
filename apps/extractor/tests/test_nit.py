"""The NIT check digit, validated with the DIAN módulo 11 algorithm.

The weights are NOT invented here: they are the published DIAN sequence, and
the implementation is checked against NITs whose check digit is public, so a
transcription slip in the weight list fails a test instead of silently
rejecting every real NIT it is given.
"""

from extractor.domain.nit import (
    NIT_WEIGHTS,
    CheckDigitStatus,
    check_digit_status,
    compute_check_digit,
    parse_nit,
)

#: NITs whose check digit is published, used as the oracle for the algorithm.
#: Taken from each entity's own public identification, not computed here.
PUBLISHED_NITS = (
    ("800197268", 4),  # DIAN itself, printed in the footer of dian.gov.co
    ("899999068", 1),  # Ecopetrol S.A.
    ("890903938", 8),  # Bancolombia S.A.
    ("890300279", 4),  # Banco de Occidente S.A.
)


def test_uses_the_published_dian_weight_sequence() -> None:
    # Right to left, the DIAN weights. For a nine digit NIT this is the
    # 41, 37, 29, 23, 19, 17, 13, 7, 3 sequence read left to right, which is
    # how most Colombian sources print it.
    assert NIT_WEIGHTS[:9] == (3, 7, 13, 17, 19, 23, 29, 37, 41)


def test_computes_the_check_digit_of_published_nits() -> None:
    for base, expected in PUBLISHED_NITS:
        assert compute_check_digit(base) == expected, base


def test_accepts_a_printed_nit_with_its_grouping_and_check_digit() -> None:
    nit = parse_nit("890.300.279-4")
    assert nit is not None
    assert nit.base == "890300279"
    assert nit.check_digit == 4
    assert nit.normalised == "890300279-4"
    assert check_digit_status(nit) is CheckDigitStatus.VALID


def test_rejects_a_nit_whose_printed_check_digit_does_not_match() -> None:
    # 890.300.279-7 is NOT a valid NIT: módulo 11 over 890300279 gives 4.
    # A wrong check digit is exactly the signal that the number was misread.
    nit = parse_nit("890.300.279-7")
    assert nit is not None
    assert check_digit_status(nit) is CheckDigitStatus.INVALID


def test_reports_an_absent_check_digit_instead_of_guessing_one() -> None:
    # Plenty of receipts print the NIT without its check digit. That is not
    # an invalid NIT, it is an unverifiable one, and the two must not be
    # collapsed: one means "probably misread", the other "cannot tell".
    nit = parse_nit("NIT 890.300.279")
    assert nit is not None
    assert nit.check_digit is None
    assert nit.normalised == "890300279"
    assert check_digit_status(nit) is CheckDigitStatus.ABSENT


def test_maps_a_remainder_of_one_straight_onto_the_check_digit() -> None:
    # The two special remainders of the DIAN rule: 0 and 1 are the check
    # digit itself, every other remainder is subtracted from 11. Ecopetrol
    # exercises the remainder of 1, which a naive `11 - remainder` would
    # turn into 10 and then into an impossible two digit check digit.
    assert compute_check_digit("899999068") == 1


def test_refuses_shapes_that_are_not_a_nit_at_all() -> None:
    assert parse_nit(None) is None
    assert parse_nit("") is None
    assert parse_nit("sin numero") is None
    # Too short to be a Colombian NIT, and too long for the weight sequence.
    assert parse_nit("1234") is None
    assert parse_nit("1" * 16) is None
    assert compute_check_digit("1" * 16) is None


class TestCheckDigitSeparatedByASpace:
    """OCR routinely loses the thin hyphen of ``900.123.456-7``.

    With the space absorbed into the base, the result was a bogus ten-digit
    NIT with NO check digit, so the módulo 11 guard never fired and a misread
    number reached `comercioNIT` looking legitimate. A ten-digit base is
    within the legal range, which is exactly why nothing caught it.
    """

    def test_reads_the_check_digit_after_a_space(self) -> None:
        nit = parse_nit("NIT 900.123.456 7")
        assert nit is not None
        assert nit.base == "900123456"
        assert nit.check_digit == 7

    def test_the_space_separated_form_is_validated_like_the_hyphenated_one(self) -> None:
        # 890300279-4 is the real check digit; -7 must be rejected either way.
        valido = parse_nit("NIT 890.300.279 4")
        invalido = parse_nit("NIT 890.300.279 7")
        assert valido is not None and invalido is not None
        assert check_digit_status(valido) is CheckDigitStatus.VALID
        assert check_digit_status(invalido) is CheckDigitStatus.INVALID

    def test_an_ungrouped_number_keeps_its_last_digit_in_the_base(self) -> None:
        # No separator, so nothing says the last digit is a check digit.
        nit = parse_nit("NIT 900123456")
        assert nit is not None
        assert nit.base == "900123456"
        assert nit.check_digit is None
