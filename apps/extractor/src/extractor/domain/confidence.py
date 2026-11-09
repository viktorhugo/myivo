"""Per-field confidence, computed from the source and from cross-checks.

The feature spec is explicit that confidence is a CALCULATED value, never an
invented one (S6): a field taken from the QR is maximally trustworthy, one
read through a printed label on a PDF text layer less so, and one that was
derived rather than reported is worth less still. Nothing here looks at how
"sure" any code felt.
"""

from collections.abc import Mapping
from dataclasses import dataclass, replace
from typing import Any

from extractor.domain.source import Source

#: Trust in the source itself, before any cross-check.
BASE_CONFIDENCE: Mapping[Source, float] = {
    # Reported by the issuer to the DIAN. There is no better evidence that a
    # value is what the invoice says, short of querying the DIAN catalogue.
    Source.QR_PAYLOAD: 1.0,
    # Exact characters, but matched to a meaning through printed labels whose
    # wording differs between issuers.
    Source.PDF_TEXT_LAYER: 0.75,
    # The weakest source, and deliberately well below the text layer. OCR
    # carries everything the text layer is unsure about — the meaning comes
    # from the same printed labels — and adds a second, independent doubt on
    # top: whether the characters themselves were read correctly. One source
    # of doubt times another is how 0.45 is reached: it is the text layer's
    # 0.75 discounted by the same 0.6 this module already applies when a
    # value's association had to be inferred rather than read.
    #
    # It also has to stay clear of 0.75 for a structural reason, not only a
    # moral one: `_merge` resolves field by field and OCR is always the
    # weakest argument, so a reading must never be able to look as good as
    # exact data to anything downstream that ranks by confidence.
    Source.OCR: 0.45,
}

#: The QR reports IVA as an amount and never as a rate, so the rate is
#: computed. When it does not land on a legal Colombian rate the computation
#: is reported, but it must not be presented as a declared value.
DERIVED_RATE_PENALTY = 0.5

#: Applied when a value is mapped onto a contract field that is narrower than
#: the source field — ``ValOtroIm`` ("other taxes") onto
#: ``impuestoConsumoCentavos``. The amount is exact; the classification is an
#: assumption of this service.
SEMANTIC_ASSUMPTION_PENALTY = 0.7

#: Applied when a merchant name is taken from its POSITION on the page rather
#: than from a label that names it.
POSITIONAL_HEURISTIC_PENALTY = 0.6

#: Applied when a label and its value were read as SEPARATE boxes and paired
#: by position. The label itself was read, so this is much lighter than the
#: positional heuristic above: only the association is geometric, and on a
#: receipt the value is reliably the figure to the right of its label.
BOX_PAIRING_PENALTY = 0.85

#: Applied to a NIT printed without its check digit. Unverifiable, which is
#: not the same as invalid: a NIT whose printed check digit CONTRADICTS the
#: módulo 11 computation is refused outright by the reading sources, because
#: for a reading that contradiction is evidence of a misread digit and a NIT
#: one digit off belongs to somebody else.
UNVERIFIABLE_CHECK_DIGIT_PENALTY = 0.7

#: Applied to every monetary field when ``subtotal + taxes + tip`` does not
#: equal ``total``. One of them is wrong and this service cannot tell which,
#: so all of them lose trust together.
UNRECONCILED_TOTALS_PENALTY = 0.6

#: Monetary fields that take part in the arithmetic cross-check.
_MONETARY_FIELDS = (
    "subtotalCentavos",
    "ivaPorTarifa",
    "impuestoConsumoCentavos",
    "propinaCentavos",
    "totalCentavos",
)


@dataclass(frozen=True)
class FieldValue:
    """One extracted value, its source, and the confidence computed for it."""

    value: Any
    source: Source
    confidence: float

    @classmethod
    def reported(cls, value: Any, source: Source, *, penalty: float = 1.0) -> "FieldValue":
        return cls(value=value, source=source, confidence=BASE_CONFIDENCE[source] * penalty)


Fields = dict[str, FieldValue]


def monetary_balance(fields: Fields) -> bool | None:
    """Whether ``subtotal + taxes + tip == total``, or ``None`` if unknowable.

    Three answers and not two, on purpose. ``None`` means the invoice carries
    nothing to check — no subtotal, no total, or no tax and no tip component —
    and an invoice that cannot contradict itself must not be reported as
    verified. That would be exactly the invented confidence this module
    exists to avoid.
    """
    if not _is_checkable(fields):
        return None
    return _adds_up(fields)


def apply_totals_reconciliation(fields: Fields) -> Fields:
    """Lower every monetary confidence when the invoice does not add up."""
    if monetary_balance(fields) is not False:
        return fields

    adjusted = dict(fields)
    for name in _MONETARY_FIELDS:
        field = adjusted.get(name)
        if field is not None:
            adjusted[name] = replace(
                field, confidence=field.confidence * UNRECONCILED_TOTALS_PENALTY
            )
    return adjusted


def _is_checkable(fields: Fields) -> bool:
    if "subtotalCentavos" not in fields or "totalCentavos" not in fields:
        return False
    return any(
        name in fields for name in ("ivaPorTarifa", "impuestoConsumoCentavos", "propinaCentavos")
    )


def _adds_up(fields: Fields) -> bool:
    parts = _cents(fields, "subtotalCentavos") + _iva_cents(fields)
    parts += _cents(fields, "impuestoConsumoCentavos") + _cents(fields, "propinaCentavos")
    return parts == _cents(fields, "totalCentavos")


def _cents(fields: Fields, name: str) -> int:
    field = fields.get(name)
    return int(field.value) if field is not None and isinstance(field.value, int) else 0


def _iva_cents(fields: Fields) -> int:
    field = fields.get("ivaPorTarifa")
    if field is None or not isinstance(field.value, list):
        return 0
    return sum(int(line["valorCentavos"]) for line in field.value)
