"""The DIAN QR payload as a source of exact invoice data.

This service does NOT decode QR codes: the Node side already owns one tested
decoder (``packages/domain``'s ``parsearPayloadQrDian`` plus the jsQR reader)
and sends the decoded payload along with the document. Keeping a single QR
reader in the project is why this module takes key/value pairs rather than
pixels.

Per the DIAN Anexo Técnico de la Factura Electrónica de Venta v1.9 the
payload may carry ``NumFac, FecFac, HorFac, NitFac, DocAdq, ValFac, ValIva,
ValOtroIm, ValTolFac`` plus ``CUFE`` and a lookup URL. Only some of those have
a place in the published contract; the rest are intentionally dropped here
rather than smuggled into a field that means something else.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from dataclasses import field as dataclass_field

from extractor.domain.amounts import parse_amount_to_cents
from extractor.domain.confidence import (
    DERIVED_RATE_PENALTY,
    SEMANTIC_ASSUMPTION_PENALTY,
    Fields,
    FieldValue,
)
from extractor.domain.source import Source

#: Legal Colombian IVA rates. The QR reports the IVA amount but never the
#: rate, so a computed ratio is only presented as a rate when it lands on one
#: of these.
LEGAL_IVA_RATES = (19.0, 5.0, 0.0)

#: How far a computed ratio may sit from a legal rate and still be treated as
#: that rate. Rounding of the reported amounts moves the ratio by fractions
#: of a point, not by half a point.
IVA_RATE_TOLERANCE = 0.5

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIME = re.compile(r"^\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2}|Z)?$")
_IDENTIFICATION = re.compile(r"^[\dA-Za-z.\-]{5,30}$")


@dataclass(frozen=True)
class QrPayload:
    """The decoded QR payload, in the shape ``packages/domain`` produces.

    The field names are deliberately the Spanish ones of ``PayloadQrDian`` so
    the Node adapter can forward its own value without reshaping it, which is
    one less place for the two sides to disagree.
    """

    campos: Mapping[str, str] = dataclass_field(default_factory=dict)
    urlConsulta: str | None = None  # noqa: N815 - mirrors the published Node shape
    cufe: str | None = None


def extract_from_qr_payload(payload: QrPayload) -> Fields:
    """Map the QR payload onto contract fields.

    Note what is NOT here: ``payload.cufe`` never becomes ``cufeImpreso``.
    The contract defines that field as the CUFE printed as text, the fallback
    used precisely when the QR could not be read, and the Node side resolves
    the QR identifier on its own. Filling it from the QR would erase the
    distinction.
    """
    reported = _case_insensitive(payload.campos)
    fields: Fields = {}

    _put_date(fields, reported)
    _put_identification(fields, reported, key="nitfac", name="comercioNIT")
    _put_identification(fields, reported, key="docadq", name="adquirienteIdentificacion")
    _put_amount(fields, reported, key="valfac", name="subtotalCentavos")
    _put_amount(fields, reported, key="valtolfac", name="totalCentavos")
    _put_amount(
        fields,
        reported,
        key="valotroim",
        name="impuestoConsumoCentavos",
        penalty=SEMANTIC_ASSUMPTION_PENALTY,
    )
    _put_iva(fields, reported)
    return fields


def _case_insensitive(campos: Mapping[str, str]) -> dict[str, str]:
    """Index the reported keys by lower-case name.

    ``packages/domain`` keeps the keys exactly as the issuer printed them, on
    purpose, so that an audit can see the variation between technology
    providers. Tolerating that variation is this service's job.
    """
    return {key.strip().lower(): value.strip() for key, value in campos.items() if value}


def _put_date(fields: Fields, reported: Mapping[str, str]) -> None:
    """Combine ``FecFac`` and ``HorFac`` into one ISO 8601 instant.

    A date without a time is still a valid ISO 8601 value and still useful,
    so a QR that omits ``HorFac`` is not a failure. A date in any other
    notation is refused: the contract promises ISO 8601, and reformatting a
    shape we did not recognise is how 07/11 becomes the 11th of July.
    """
    date = reported.get("fecfac", "")
    if not _DATE.match(date):
        return

    time = reported.get("horfac", "")
    value = f"{date}T{time}" if _TIME.match(time) else date
    fields["fechaHoraCompra"] = FieldValue.reported(value, Source.QR_PAYLOAD)


def _put_identification(
    fields: Fields, reported: Mapping[str, str], *, key: str, name: str
) -> None:
    raw = reported.get(key, "")
    if _IDENTIFICATION.match(raw):
        fields[name] = FieldValue.reported(raw, Source.QR_PAYLOAD)


def _put_amount(
    fields: Fields,
    reported: Mapping[str, str],
    *,
    key: str,
    name: str,
    penalty: float = 1.0,
) -> None:
    cents = parse_amount_to_cents(reported.get(key))
    if cents is not None:
        fields[name] = FieldValue.reported(cents, Source.QR_PAYLOAD, penalty=penalty)


def _put_iva(fields: Fields, reported: Mapping[str, str]) -> None:
    """Turn the reported IVA amount into the contract's per-rate tax lines.

    The amount is exact; the rate is not reported at all and has to be
    computed against the taxable base, so it carries the derivation penalty
    whenever the result is not a legal rate.
    """
    cents = parse_amount_to_cents(reported.get("valiva"))
    if cents is None:
        return

    if cents == 0:
        # An explicit zero is information, not an absence: the issuer
        # declared no IVA. No tax lines expresses that exactly.
        fields["ivaPorTarifa"] = FieldValue.reported([], Source.QR_PAYLOAD)
        return

    base = _taxable_base(reported, iva_cents=cents)
    if base is None or base <= 0:
        # IVA reported without any base to compute its rate against. Emitting
        # a tax line would mean inventing the rate, which is the one thing
        # confidence cannot express.
        return

    rate = round(cents / base * 100, 2)
    legal = _snap_to_legal_rate(rate)
    fields["ivaPorTarifa"] = FieldValue.reported(
        [{"tarifa": legal if legal is not None else rate, "valorCentavos": cents}],
        Source.QR_PAYLOAD,
        penalty=1.0 if legal is not None else DERIVED_RATE_PENALTY,
    )


def _taxable_base(reported: Mapping[str, str], *, iva_cents: int) -> int | None:
    """``ValFac`` is the taxable base; fall back to ``ValTolFac`` minus taxes."""
    subtotal = parse_amount_to_cents(reported.get("valfac"))
    if subtotal is not None:
        return subtotal

    total = parse_amount_to_cents(reported.get("valtolfac"))
    if total is None:
        return None
    other = parse_amount_to_cents(reported.get("valotroim")) or 0
    return total - iva_cents - other


def _snap_to_legal_rate(rate: float) -> float | None:
    for legal in LEGAL_IVA_RATES:
        if abs(rate - legal) <= IVA_RATE_TOLERANCE:
            return legal
    return None
