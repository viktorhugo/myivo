"""The published JSON Schema is the single source of truth for the response.

These tests fail if the Python side ever drifts from
``contracts/extraccion-factura.schema.json`` — which is generated from the
Zod schema in ``packages/domain``. They are the contract test of this side
(feature spec S5).
"""

import pytest

from extractor.domain.contract import ContractViolationError, load_contract


def test_loads_the_published_contract_from_the_repository() -> None:
    contract = load_contract()
    assert contract.path.name == "extraccion-factura.schema.json"
    assert "múltiplesDocumentos" in contract.required_fields


def test_exposes_the_closed_set_of_fields_that_may_carry_confidence() -> None:
    contract = load_contract()
    # Read from the schema, never retyped here: the only assertion is that
    # the set is closed and holds fields this service can actually fill.
    assert "totalCentavos" in contract.confidence_fields
    assert "cufeImpreso" not in contract.confidence_fields


def test_rejects_a_payload_that_breaks_the_contract() -> None:
    contract = load_contract()
    with pytest.raises(ContractViolationError):
        contract.validate({"moneda": "COP"})
