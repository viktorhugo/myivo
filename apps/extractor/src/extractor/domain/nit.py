"""The Colombian NIT and its DIAN módulo 11 check digit.

A NIT read by OCR is one digit away from being somebody else's NIT, and
nothing downstream could tell. The check digit is the only self-contained
evidence the number was read correctly, so this module exists to USE it
rather than to strip it off.

The weight sequence is the published DIAN one and is not derived from
anything; ``tests/test_nit.py`` checks the implementation against NITs whose
check digit is public (the DIAN's own, Ecopetrol's, Bancolombia's, Banco de
Occidente's), so a transcription slip here fails a test instead of quietly
rejecting every real NIT.
"""

import re
from dataclasses import dataclass
from enum import StrEnum

#: The DIAN weights, applied to the base digits from RIGHT to left. For a nine
#: digit NIT this is the 41, 37, 29, 23, 19, 17, 13, 7, 3 sequence read left to
#: right, which is how most Colombian sources print it. The longer tail covers
#: the few identifications that carry more digits.
NIT_WEIGHTS = (3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71)

#: Shortest and longest base this module accepts. A Colombian NIT is nine
#: digits; natural persons' identifications printed in the same field can be
#: shorter. Anything outside the range is not a NIT, and anything longer than
#: the weight sequence cannot be checked at all.
MIN_BASE_DIGITS = 5
MAX_BASE_DIGITS = len(NIT_WEIGHTS)

_MODULUS = 11
#: Remainders that ARE the check digit. Every other remainder is subtracted
#: from 11; applying that to a remainder of 1 would yield an impossible 10.
_DIRECT_REMAINDERS = (0, 1)

#: A printed NIT: grouped digits, then optionally the check digit after a
#: SEPARATOR. Some separator is required so that the last digit of an
#: ungrouped number is never mistaken for a check digit.
#:
#: El espacio cuenta como separador, y NO forma parte de los dígitos de la
#: base: con `\s` dentro de la clase de la base, `900.123.456 7` se leía como
#: la base de diez dígitos `9001234567` SIN dígito de verificación. Diez
#: dígitos están dentro del rango legal, así que nada lo atrapaba y la guarda
#: de módulo 11 nunca se disparaba — justo lo que pasa cuando el OCR pierde
#: el guion fino, que es seguido.
_PRINTED = re.compile(r"(\d[\d.]*\d|\d)\s*(?:[-\s]\s*(\d))?\s*$")


class CheckDigitStatus(StrEnum):
    """What the check digit says about the number it belongs to."""

    #: Printed and it matches the computation. Strong evidence of a good read.
    VALID = "valid"

    #: Printed and it does NOT match. Strong evidence of a misread, which is
    #: why a caller refuses the value instead of lowering its confidence.
    INVALID = "invalid"

    #: Not printed, so nothing can be concluded. Distinct from INVALID on
    #: purpose: "cannot tell" and "probably wrong" are different answers.
    ABSENT = "absent"


@dataclass(frozen=True)
class Nit:
    """A NIT split into the digits the algorithm reads and its check digit."""

    base: str
    check_digit: int | None

    @property
    def normalised(self) -> str:
        """The NIT without grouping, keeping the check digit when printed.

        The check digit is kept rather than dropped: the service was given
        that data and the contract field holds the NIT as the invoice shows
        it, which is what an auditor would compare against.
        """
        if self.check_digit is None:
            return self.base
        return f"{self.base}-{self.check_digit}"


def parse_nit(raw: str | None) -> Nit | None:
    """Split a printed NIT, or return ``None`` when it is not one."""
    if not isinstance(raw, str):
        return None

    match = _PRINTED.search(raw)
    if match is None:
        return None

    base = re.sub(r"[.\s]", "", match.group(1))
    if not MIN_BASE_DIGITS <= len(base) <= MAX_BASE_DIGITS:
        return None

    printed = match.group(2)
    return Nit(base=base, check_digit=int(printed) if printed is not None else None)


def compute_check_digit(base: str) -> int | None:
    """Return the módulo 11 check digit of ``base``, or ``None`` if it has none.

    ``None`` means the input cannot have a check digit computed for it at all
    — it is not digits, or it is longer than the published weight sequence.
    That is deliberately not the same as a check digit of zero.
    """
    if not base.isdigit() or not 1 <= len(base) <= MAX_BASE_DIGITS:
        return None

    total = sum(int(digit) * NIT_WEIGHTS[index] for index, digit in enumerate(reversed(base)))
    remainder = total % _MODULUS
    if remainder in _DIRECT_REMAINDERS:
        return remainder
    return _MODULUS - remainder


def check_digit_status(nit: Nit) -> CheckDigitStatus:
    """Compare the printed check digit against the computed one."""
    if nit.check_digit is None:
        return CheckDigitStatus.ABSENT

    computed = compute_check_digit(nit.base)
    if computed is not None and computed == nit.check_digit:
        return CheckDigitStatus.VALID
    return CheckDigitStatus.INVALID
