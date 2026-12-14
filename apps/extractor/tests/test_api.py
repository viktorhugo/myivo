"""The HTTP surface the Node adapter talks to."""

import base64
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from extractor.api.app import create_app
from extractor.limits import MAX_DOCUMENT_BYTES
from tests.pdf_builder import pdf_with_text

PDF_LINES = [
    "Restaurante La Esquina S.A.S.",
    "NIT: 900.123.456-8",
    "TOTAL A PAGAR   $ 1.785.000",
]


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app()) as started:
        yield started


def encoded(content: bytes) -> str:
    return base64.b64encode(content).decode("ascii")


def test_health_reports_ready_only_after_startup_has_finished() -> None:
    app = create_app()

    # Before startup the contract has not been read, so the container must
    # not be sent traffic: the healthcheck answers 503, not "the process is
    # up". Driven through the route itself rather than through state, which
    # is what the container's healthcheck actually calls.
    before = TestClient(app).get("/health")
    assert before.status_code == 503
    assert before.json()["status"] == "starting"

    with TestClient(app) as started:
        after = started.get("/health")
        assert after.status_code == 200
        assert after.json()["status"] == "ok"


def test_extracts_from_a_pdf_text_layer_and_the_qr_payload(client: TestClient) -> None:
    response = client.post(
        "/extract",
        json={
            "document": {"contentBase64": encoded(pdf_with_text(PDF_LINES)), "type": "pdf"},
            "qrPayload": {
                "campos": {"NitFac": "901999888", "ValTolFac": "1785000.00"},
                "urlConsulta": None,
                "cufe": None,
            },
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["comercioNIT"] == "901999888"
    assert body["totalCentavos"] == 178_500_000
    assert body["comercioNombre"] == "Restaurante La Esquina S.A.S."
    assert body["moneda"] == "COP"


def test_accepts_a_document_with_no_qr_payload_at_all(client: TestClient) -> None:
    response = client.post(
        "/extract",
        json={"document": {"contentBase64": encoded(pdf_with_text(PDF_LINES)), "type": "pdf"}},
    )
    assert response.status_code == 200
    assert response.json()["totalCentavos"] == 178_500_000


def test_reports_a_photo_with_nothing_readable_as_a_successful_empty_result(
    client: TestClient,
) -> None:
    import numpy as np

    from tests.receipt_builder import as_png

    blank = as_png(np.full((400, 300), 255, dtype=np.uint8))
    response = client.post(
        "/extract",
        json={"document": {"contentBase64": encoded(blank), "type": "imagen"}},
    )

    assert response.status_code == 200
    assert response.json()["confianzaCampos"] == {}
    assert response.json()["totalCentavos"] is None


def test_rejects_bytes_that_are_not_the_image_they_claim_to_be(client: TestClient) -> None:
    # Permanent, like the PDF case below: bytes that are not an image will
    # never become one, so the extraction queue must not retry them.
    response = client.post(
        "/extract",
        json={"document": {"contentBase64": encoded(b"\xff\xd8\xff\xe0jpeg"), "type": "imagen"}},
    )
    assert response.status_code == 422


def test_rejects_bytes_that_are_not_the_pdf_they_claim_to_be(client: TestClient) -> None:
    response = client.post(
        "/extract",
        json={"document": {"contentBase64": encoded(b"not a pdf"), "type": "pdf"}},
    )
    assert response.status_code == 422


def test_rejects_a_document_that_is_not_valid_base64(client: TestClient) -> None:
    response = client.post(
        "/extract",
        json={"document": {"contentBase64": "not base64 !!", "type": "pdf"}},
    )
    assert response.status_code == 422


def test_rejects_a_document_larger_than_the_service_will_hold_in_memory(
    client: TestClient,
) -> None:
    response = client.post(
        "/extract",
        json={
            "document": {
                "contentBase64": encoded(b"\x00" * (MAX_DOCUMENT_BYTES + 1)),
                "type": "pdf",
            }
        },
    )
    assert response.status_code == 413


def test_rejects_an_unknown_document_type(client: TestClient) -> None:
    response = client.post(
        "/extract",
        json={"document": {"contentBase64": encoded(b"%PDF-1.7"), "type": "docx"}},
    )
    assert response.status_code == 422
