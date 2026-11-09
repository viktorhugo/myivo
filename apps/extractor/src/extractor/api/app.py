"""HTTP surface of the deterministic extraction service.

Stateless by construction: no database client, no cache, no background work.
Every request is answered from its own body alone, which is what lets this
service die and restart without ever taking the Node API down with it
(feature spec S7).
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, Response, status
from fastapi.responses import JSONResponse

from extractor.api.schemas import ExtractionRequest, InvalidDocumentEncodingError
from extractor.domain.contract import (
    ContractUnavailableError,
    ContractViolationError,
    load_contract,
)
from extractor.extraction_service import extract_invoice
from extractor.preprocessing import UnreadableImageError
from extractor.sources.ocr import load_engine
from extractor.sources.pdf_text_layer import UnreadableDocumentError

#: Largest document this service will hold in memory. The API already caps
#: uploads well below this; the limit is here so a request that got past it
#: cannot turn the container's memory limit into a restart loop.
MAX_DOCUMENT_BYTES = 20 * 1024 * 1024

#: Marks the app as able to serve. Set at the end of startup, so the
#: healthcheck reports ready only after everything a request needs is loaded.
_READY = "ready"

logger = logging.getLogger(__name__)


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Load everything a request needs before the app is marked ready.

    The contract is read here rather than on the first request: a missing or
    malformed contract must stop the container from ever reporting ready,
    instead of being discovered by a user's invoice (constitution
    Principle VII — fail fast).

    The OCR models are loaded here for the same reason and one more: the
    healthcheck must report ready only AFTER they are in memory (feature spec
    S7). A container that answered healthy and then spent its first request
    loading models would be given work it could not do in time.
    """
    load_contract()
    load_engine()
    setattr(app.state, _READY, True)
    try:
        yield
    finally:
        setattr(app.state, _READY, False)


def create_app() -> FastAPI:
    app = FastAPI(
        title="Cufeo deterministic invoice extractor",
        version="0.1.0",
        lifespan=_lifespan,
    )
    setattr(app.state, _READY, False)

    @app.get("/health")
    def health(request: Request, response: Response) -> dict[str, Any]:
        """Report ready only when the app can actually answer an extraction.

        Used as the container healthcheck, so "the process is up" is not an
        acceptable answer: it must mean the contract is loaded and the PDF
        reader is importable.
        """
        if not getattr(request.app.state, _READY, False):
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
            return {"status": "starting"}
        return {"status": "ok", "contract": load_contract().path.name}

    @app.post("/extract")
    def extract(body: ExtractionRequest) -> JSONResponse:
        document = body.document.to_document()
        if len(document.content) > MAX_DOCUMENT_BYTES:
            return _problem(
                status.HTTP_413_CONTENT_TOO_LARGE,
                f"the document exceeds {MAX_DOCUMENT_BYTES} bytes",
            )

        result = extract_invoice(document, body.qrPayload.to_payload())
        # Validated before answering, not only in the tests: a response that
        # does not conform is a defect of this service, and the Node side
        # rejecting it later would look like an extraction failure.
        load_contract().validate(result)
        return JSONResponse(content=result)

    _register_error_handlers(app)
    return app


def _register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(InvalidDocumentEncodingError)
    @app.exception_handler(UnreadableDocumentError)
    @app.exception_handler(UnreadableImageError)
    def unprocessable(_: Request, error: Exception) -> JSONResponse:
        """Client errors: the body was not what it claimed to be.

        Deliberately 422 and not 5xx, so the Node side classifies it as a
        permanent failure and the extraction queue does not retry a document
        that will never parse (``esErrorTransitorio``).
        """
        return _problem(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error))

    @app.exception_handler(ContractViolationError)
    @app.exception_handler(ContractUnavailableError)
    def contract_failure(_: Request, error: Exception) -> JSONResponse:
        """A defect of this service, so a 5xx the queue may retry."""
        logger.error("response did not conform to the published contract: %s", error)
        return _problem(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "the extraction did not conform to the published contract",
        )


def _problem(code: int, detail: str) -> JSONResponse:
    return JSONResponse(status_code=code, content={"detail": detail})


#: Entry point for ``uvicorn extractor.api.app:app``.
app = create_app()
