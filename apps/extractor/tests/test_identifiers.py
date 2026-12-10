"""CUFE/CUDE recognition, shared by every source that can read one.

The two accepted lengths mirror ``packages/domain/src/tax-rules/qr-dian.ts``:
the DIAN annex defines the CUFE as SHA-384 (96 hexadecimal characters) but its
own published example shows 64. Recognising only one of them would throw away
real identifiers, so both are accepted on purpose.
"""

from extractor.domain.identifiers import find_printed_identifier, is_invoice_identifier

CUFE_96 = "a" * 96
CUFE_64 = "0123456789abcdef" * 4


def test_accepts_both_published_lengths() -> None:
    assert is_invoice_identifier(CUFE_96)
    assert is_invoice_identifier(CUFE_64)


def test_is_case_insensitive_hexadecimal() -> None:
    assert is_invoice_identifier(CUFE_64.upper())


def test_refuses_anything_that_is_not_one_of_the_two_shapes() -> None:
    assert not is_invoice_identifier(None)
    assert not is_invoice_identifier("")
    assert not is_invoice_identifier("a" * 95)
    assert not is_invoice_identifier("a" * 97)
    assert not is_invoice_identifier("a" * 63)
    # Not hexadecimal: 'g' is outside the alphabet.
    assert not is_invoice_identifier("g" * 64)
    # Anchored: a valid identifier with anything attached is not one.
    assert not is_invoice_identifier(f"CUFE:{CUFE_64}")


def test_finds_an_identifier_printed_across_several_lines() -> None:
    # A PDF column or an OCR row breaks a 96 character identifier wherever
    # the layout ends, so whitespace is removed before matching. The shape is
    # distinctive enough that joining the page cannot invent one.
    wrapped = f"CUFE\n{CUFE_96[:48]}\n{CUFE_96[48:]}\nCliente"
    assert find_printed_identifier(wrapped) == CUFE_96


def test_finds_nothing_when_the_page_carries_no_identifier() -> None:
    assert find_printed_identifier("Restaurante La Esquina\nTOTAL 1.785.000") is None


def test_joins_a_96_char_identifier_split_into_three_fragments() -> None:
    """64 is also a legal length, so stopping at the first length that
    validates truncates a 96-character identifier broken into 32-char
    fragments — and the truncation passes validation, which is worse than
    failing: a wrong CUFE cannot be reconciled against the DIAN and nothing
    downstream can tell it apart from a real one."""
    cufe = "ab" * 48
    assert len(cufe) == 96
    wrapped = f"CUFE {cufe[:32]}\n{cufe[32:64]}\n{cufe[64:]}\nCliente"

    assert find_printed_identifier(wrapped) == cufe


def test_still_joins_two_fragments() -> None:
    cufe = "cd" * 48
    assert find_printed_identifier(f"CUFE {cufe[:48]}\n{cufe[48:]}\nfin") == cufe


def test_a_lone_64_char_identifier_is_not_extended_by_a_neighbour() -> None:
    # A real 64-char CUFE followed by unrelated hex must come back whole.
    cufe = "ef" * 32
    assert find_printed_identifier(f"CUFE {cufe} Cliente") == cufe
