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


def apply_totals_reconciliation(fields: Fields) -> Fields:
    """Lower every monetary confidence when the invoice does not add up.

    Only applied when there is actually something to check: a subtotal, a
    total, and at least one tax or tip component. An invoice that reports
    only a total cannot contradict itself, and pretending to have verified it
    would be exactly the invented confidence this module exists to avoid.
    """
    if not _is_checkable(fields):
        return fields
    if _adds_up(fields):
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
