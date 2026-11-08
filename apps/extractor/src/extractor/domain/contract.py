"""Access to the published data contract.

``contracts/extraccion-factura.schema.json`` is generated from the Zod schema
in ``packages/domain`` by ``pnpm --filter @cufeo/domain contrato:generar``. It
is never hand-edited and never retyped here: this module reads it, so a field
added or renamed on the Node side makes this service fail loudly instead of
quietly answering with a shape nobody accepts any more (feature spec S5).
"""

import json
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema import ValidationError as JsonSchemaValidationError

#: Repository-relative location of the published contract.
CONTRACT_RELATIVE_PATH = Path("contracts/extraccion-factura.schema.json")

#: Overrides the lookup. Set in the container image, where the repository
#: layout above the application directory does not exist.
CONTRACT_PATH_ENV = "EXTRACTOR_CONTRACT_PATH"


class ContractViolationError(Exception):
    """A payload does not conform to the published contract."""


class ContractUnavailableError(Exception):
    """The published contract could not be found or read.

    Fatal on purpose: a service that cannot read its own contract would
    answer with an unvalidated shape, which is worse than not answering.
    """


@dataclass(frozen=True)
class InvoiceContract:
    """The published schema, plus the parts of it this service reads."""

    path: Path
    schema: dict[str, Any]

    @property
    def required_fields(self) -> frozenset[str]:
        return frozenset(self.schema.get("required", ()))

    @property
    def confidence_fields(self) -> frozenset[str]:
        """The closed set of fields ``confianzaCampos`` may name."""
        names = self.schema["properties"]["confianzaCampos"]["propertyNames"]
        return frozenset(names["enum"])

    def validate(self, payload: Any) -> None:
        try:
            Draft202012Validator(self.schema).validate(payload)
        except JsonSchemaValidationError as error:
            location = "/".join(str(part) for part in error.absolute_path) or "<root>"
            raise ContractViolationError(f"{location}: {error.message}") from error


@lru_cache(maxsize=1)
def load_contract() -> InvoiceContract:
    """Read the contract once per process.

    Cached because it is immutable for the life of the process and is read on
    every request to validate the response.
    """
    path = _resolve_contract_path()
    try:
        schema = json.loads(path.read_text(encoding="utf-8"))
    except OSError as error:
        raise ContractUnavailableError(f"could not read the contract at {path}") from error
    except json.JSONDecodeError as error:
        raise ContractUnavailableError(f"the contract at {path} is not valid JSON") from error

    if not isinstance(schema, dict) or "properties" not in schema:
        raise ContractUnavailableError(f"the contract at {path} is not a JSON Schema object")
    return InvoiceContract(path=path, schema=schema)


def _resolve_contract_path() -> Path:
    override = os.environ.get(CONTRACT_PATH_ENV)
    if override:
        return Path(override)

    # Walk up from this file rather than from the working directory: tests,
    # uvicorn and the container all start from different places.
    for ancestor in Path(__file__).resolve().parents:
        candidate = ancestor / CONTRACT_RELATIVE_PATH
        if candidate.is_file():
            return candidate
    raise ContractUnavailableError(
        f"no {CONTRACT_RELATIVE_PATH} found above {__file__}; set {CONTRACT_PATH_ENV}"
    )
