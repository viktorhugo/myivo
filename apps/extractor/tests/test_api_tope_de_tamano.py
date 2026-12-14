"""El tope de tamaño tiene que rechazar ANTES de materializar el documento.

El comentario de `MAX_DOCUMENT_BYTES` promete que un documento que se coló
por el tope de la API no puede convertir el límite de memoria del contenedor
en un ciclo de reinicios. Se chequeaba después de decodificar el base64, así
que no lo cumplía: medido, un documento de 60 MB —el triple del tope— llegaba
a 600 MB de pico antes del 413, y con `mem_limit: 1536m` uno de ~150 MB mata
al contenedor antes de que el chequeo corra.
"""

import base64

from fastapi.testclient import TestClient

from extractor.api.app import app
from extractor.limits import MAX_DOCUMENT_BYTES


def test_rechaza_por_content_length_sin_leer_el_cuerpo() -> None:
    """Con `content-length` declarado por encima del tope, 413 sin parsear nada."""
    with TestClient(app) as cliente:
        respuesta = cliente.post(
            "/extract",
            content=b"x" * 16,
            headers={
                "content-type": "application/json",
                "content-length": str(MAX_DOCUMENT_BYTES * 4),
            },
        )
    assert respuesta.status_code == 413


def test_rechaza_un_base64_mas_largo_que_el_tope_sin_decodificarlo() -> None:
    """413 y no 422, que es lo que discrimina el orden.

    La cadena es demasiado larga Y no es base64 válido. Si el largo se mira
    primero, responde 413. Si se decodifica primero, el decodificador falla
    antes y responde 422 — y entonces el documento ya se materializó, que es
    justo lo que el tope existe para evitar.
    """
    excedido = "!" * (MAX_DOCUMENT_BYTES * 2)
    with TestClient(app) as cliente:
        respuesta = cliente.post(
            "/extract", json={"document": {"contentBase64": excedido, "type": "imagen"}}
        )
    assert respuesta.status_code == 413


def test_un_documento_dentro_del_tope_sigue_pasando() -> None:
    from tests.receipt_builder import as_png, receipt

    contenido = base64.b64encode(as_png(receipt())).decode()
    with TestClient(app) as cliente:
        respuesta = cliente.post(
            "/extract", json={"document": {"contentBase64": contenido, "type": "imagen"}}
        )
    assert respuesta.status_code == 200
