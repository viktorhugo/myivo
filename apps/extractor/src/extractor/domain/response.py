"""Assembly of the contract-shaped response.

The field list is NOT retyped here. The defaults below are checked against
the published schema's own ``required`` list on every build, so a field added
or renamed in ``packages/domain`` makes this service fail loudly instead of
answering with a shape the Node side stopped accepting (feature spec S5).
"""

from typing import Any

from extractor.domain.confidence import Fields
from extractor.domain.contract import ContractViolationError, InvoiceContract

#: Colombian pesos. No deterministic source reports a currency, and the
#: contract requires one, so this is a declared default rather than an
#: extracted value — which is why it gets no confidence entry.
DEFAULT_CURRENCY = "COP"

#: Decimals kept in a confidence value. Enough to tell the penalties apart,
#: short enough that nobody reads float noise as precision.
CONFIDENCE_DECIMALS = 4

_DEFAULTS: dict[str, Any] = {
    "comercioNombre": None,
    "comercioNIT": None,
    "fechaHoraCompra": None,
    "moneda": DEFAULT_CURRENCY,
    "subtotalCentavos": None,
    "ivaPorTarifa": [],
    "impuestoConsumoCentavos": None,
    "propinaCentavos": None,
    "totalCentavos": None,
    "medioPago": None,
    "adquirienteNombre": None,
    "adquirienteIdentificacion": None,
    "cufeImpreso": None,
    # No deterministic source can tell one photographed receipt from two, so
    # this slice never claims it found several documents. The vision-based
    # engine still reports it (FR-028).
    "múltiplesDocumentos": False,
    # Line items need the table layout of the page, which is the OCR task.
    "items": [],
    "confianzaCampos": {},
}


def build_response(fields: Fields, contract: InvoiceContract) -> dict[str, Any]:
    """Fill the contract's fields from ``fields``, defaulting the rest."""
    _assert_no_contract_drift(contract)

    response = dict(_DEFAULTS)
    for name, field in fields.items():
        if name in response:
            response[name] = field.value

    response["confianzaCampos"] = {
        name: _rounded(field.confidence)
        for name, field in fields.items()
        if name in contract.confidence_fields
    }
    return response


def _assert_no_contract_drift(contract: InvoiceContract) -> None:
    missing = contract.required_fields - _DEFAULTS.keys()
    if missing:
        raise ContractViolationError(
            "the published contract requires fields this service does not build: "
            + ", ".join(sorted(missing))
        )


def _rounded(confidence: float) -> float:
    return round(min(max(confidence, 0.0), 1.0), CONFIDENCE_DECIMALS)
