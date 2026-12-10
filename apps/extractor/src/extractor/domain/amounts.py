"""Parsing of Colombian monetary strings into integer cents.

Two separator conventions reach this service and they are mirror images of
each other:

* The DIAN QR payload prints machine values with a dot as the DECIMAL
  separator and no grouping at all (``1785000.00``).
* A PDF text layer prints human values with a dot grouping THOUSANDS and a
  comma as the decimal separator (``$ 1.234.567,89``).

Reading one as the other is off by a factor of a hundred thousand, and
nothing downstream could notice. So this module never guesses: every shape it
accepts is decided by an explicit rule, and anything it cannot explain
returns ``None`` — an absent field, which the caller reports as not
extracted, instead of a plausible wrong number.
"""

import re
from decimal import Decimal, InvalidOperation

#: Un menos que toca un dígito: delante de él (``-1.234``) o detrás
#: (``8.900-``, la forma contable). El guion de una palabra como `SUB-TOTAL`
#: no toca ningún dígito y por eso no cuenta como signo.
_SIGNO_PEGADO = re.compile(r"-\s*\d|\d\s*-")

_SEPARATORS = (".", ",")
_SIGNIFICANT = set("0123456789.,-")
_CENTS_PER_PESO = Decimal(100)
_MAX_DECIMAL_DIGITS = 2
_THOUSANDS_GROUP = 3

#: One run of digits with its separators. Separators are kept at the edges so
#: that a shape the parser below refuses — ``,50`` — is still handed to it
#: whole rather than trimmed into something it would accept.
#:
#: The optional leading ``-`` is load-bearing: without it the sign of a credit
#: note or a discount line was trimmed off before the parser ever saw it, so
#: ``-1.234,56`` came back POSITIVE — a wrong amount with the right digits,
#: which is exactly what this module exists to prevent. It only matches when a
#: digit follows, so the hyphen of ``SUB-TOTAL 45.000`` is left alone instead
#: of turning that amount negative.
#: El menos FINAL cuenta igual que el inicial: la contabilidad imprime
#: ``8.900-``, y con el signo solo como prefijo el patrón lo recortaba, así que
#: esta guarda devolvía POSITIVO mientras el parser base devolvía negativo — un
#: reembolso convertido en cargo, y una discrepancia con el parser base que el
#: propio test de acuerdo de signos afirma que no puede existir.
_NUMBER_RUN = re.compile(r"-?[\d.,]*\d[\d.,]*-?")

#: Dropped before counting the numbers in a token, so that ``$ 1.785.000`` and
#: ``COP 8.900`` count as one number and not as a word plus a number. They are
#: replaced by a space rather than removed, because removing the space in
#: ``1 8.900`` is precisely the merge this module exists to prevent.
_CURRENCY_NOISE = re.compile(r"(?:COP|\$)", re.IGNORECASE)

#: A percent sign means the number is a RATE. A lone ``19%`` box holds exactly
#: one number, so without this the only thing separating a 19% IVA rate from
#: 19 pesos would be the caller's good judgement.
_RATE_MARK = "%"


def parse_amount_to_cents(raw: str | None) -> int | None:
    """Return ``raw`` as integer cents, or ``None`` when its shape is unclear."""
    if not isinstance(raw, str):
        return None

    digits, negative = _strip_currency_noise(raw)
    if not digits:
        return None

    pesos = _as_decimal_pesos(digits)
    if pesos is None:
        return None

    cents = int(pesos * _CENTS_PER_PESO)
    return -cents if negative else cents


def _strip_currency_noise(raw: str) -> tuple[str, bool]:
    """Drop currency symbols, spaces and labels, keeping digits and separators.

    The sign is reported separately so the rest of the parser only ever deals
    with digits and separators; a credit note prints its minus in front of
    the symbol as often as behind it.
    """
    # El signo se decide sobre el texto ORIGINAL, exigiendo que el menos toque
    # un dígito. Decidirlo después de filtrar las letras llega tarde: el guion
    # de `SUB-TOTAL 45.000` sobrevive el filtrado y queda pegado al número, así
    # que ese monto volvía NEGATIVO — contra lo que este módulo promete en su
    # propio docstring, que es no adivinar nunca.
    negative = _SIGNO_PEGADO.search(raw) is not None
    kept = "".join(char for char in raw if char in _SIGNIFICANT)
    return kept.replace("-", ""), negative


def _as_decimal_pesos(digits: str) -> Decimal | None:
    if not any(char.isdigit() for char in digits):
        return None

    present = [separator for separator in _SEPARATORS if separator in digits]
    if not present:
        return _to_decimal(digits, "")

    if len(present) == 2:
        return _as_mixed_separators(digits)
    return _as_single_separator(digits, present[0])


def _as_mixed_separators(digits: str) -> Decimal | None:
    """Both separators present, so the last one is the decimal separator.

    This is what makes a US-grouped ``1,234,567.89`` and a Colombian
    ``1.234.567,89`` both read as the same amount instead of one of them
    collapsing to roughly one peso.
    """
    cut = max(digits.rfind(separator) for separator in _SEPARATORS)
    decimal_separator = digits[cut]
    thousands_separator = "," if decimal_separator == "." else "."

    integer_part = digits[:cut]
    decimal_part = digits[cut + 1 :]
    if decimal_separator in integer_part:
        return None
    if not 1 <= len(decimal_part) <= _MAX_DECIMAL_DIGITS:
        return None
    if not _is_grouped_by_thousands(integer_part, thousands_separator):
        return None
    return _to_decimal(integer_part.replace(thousands_separator, ""), decimal_part)


def _as_single_separator(digits: str, separator: str) -> Decimal | None:
    """One separator character, which may be decimal or thousands.

    A single occurrence followed by one or two digits is a decimal part: no
    Colombian thousands group has fewer than three digits. Everything else
    must be valid thousands grouping, which is why ``1.500`` is 1500 pesos
    and ``1785000.000`` is refused rather than read as 1 785 000 000.
    """
    tail = digits.rsplit(separator, 1)[1]
    if digits.count(separator) == 1 and 1 <= len(tail) <= _MAX_DECIMAL_DIGITS:
        return _to_decimal(digits[: digits.rfind(separator)], tail)

    if not _is_grouped_by_thousands(digits, separator):
        return None
    return _to_decimal(digits.replace(separator, ""), "")


def _is_grouped_by_thousands(integer_part: str, separator: str) -> bool:
    groups = integer_part.split(separator)
    if not all(group.isdigit() for group in groups):
        return False
    if not 1 <= len(groups[0]) <= _THOUSANDS_GROUP:
        return False
    return all(len(group) == _THOUSANDS_GROUP for group in groups[1:])


def _to_decimal(integer_part: str, decimal_part: str) -> Decimal | None:
    if not integer_part.isdigit():
        return None
    if decimal_part and not decimal_part.isdigit():
        return None
    try:
        return Decimal(f"{integer_part}.{decimal_part or '0'}")
    except InvalidOperation:  # pragma: no cover - guarded by the checks above
        return None


def parse_single_amount_token(raw: str | None) -> int | None:
    """Return ``raw`` as cents only when it holds exactly ONE number.

    This is the guard the OCR path needs and the PDF text layer does not. Both
    OCR engines measured for this feature merged a quantity into a price on at
    least one item line — RapidOCR produced ``18.900`` where the truth was a
    quantity of 1 and a price of 8.900, paddlepaddle produced ``3 11.400`` —
    and a plausible wrong amount is the worst failure mode of this project,
    worse than extracting nothing at all.

    So a token holding two numbers is REFUSED rather than resolved by picking
    one of them. Choosing between them would be a guess, and the caller cannot
    distinguish a guess from a reading once it is a number.

    The shape rules are not reimplemented here: whatever survives the count is
    handed to :func:`parse_amount_to_cents`, which is the project's only
    monetary parser.
    """
    if not isinstance(raw, str) or _RATE_MARK in raw:
        return None

    runs = _NUMBER_RUN.findall(_CURRENCY_NOISE.sub(" ", raw))
    if len(runs) != 1:
        return None
    return parse_amount_to_cents(runs[0])
