"""Un PDF con capa de texto PARCIAL no puede saltarse el OCR.

`_from_pixels` cortaba con `if text_layer: return {}` — cualquier campo que
la capa de texto produjera cancelaba el OCR de la página entera. Un PDF con
encabezado en texto y cuerpo escaneado (de los más comunes: un PDF que
envuelve una foto pero trae título y metadatos como texto) entregaba el nombre
del comercio y perdía TODAS las cifras.

`_merge` ya resuelve el caso bien —la capa de texto gana campo por campo y el
OCR rellena el resto—, así que el atajo no estaba evitando un conflicto, solo
tirando datos. El objetivo de no pagar una inferencia cuando la capa de texto
ya alcanza es razonable; "algún campo" era la prueba equivocada de "alcanza".
"""

from unittest.mock import patch

from extractor.extraction_service import Document, DocumentType, extract_invoice
from extractor.sources.qr_payload import QrPayload
from tests.pdf_builder import pdf_with_text

SIN_QR = QrPayload(campos={}, urlConsulta=None, cufe=None)


def _extraer(lineas: list[str]) -> bool:
    """Extrae y devuelve si el OCR llegó a correr."""
    documento = Document(content=pdf_with_text(lineas), type=DocumentType.PDF)
    with patch("extractor.extraction_service.read_boxes", return_value=[]) as espia:
        extract_invoice(documento, SIN_QR)
    return espia.called


def test_sin_total_en_la_capa_de_texto_el_ocr_si_corre() -> None:
    # Un documento sin total no está extraído de forma útil: hay que mirar los
    # píxeles antes de darlo por leído.
    assert _extraer(["RAZON SOCIAL: RESTAURANTE LA ESQUINA SAS"]) is True


def test_con_total_en_la_capa_de_texto_el_ocr_no_corre() -> None:
    # La capa de texto trae caracteres exactos. Volver a leer la misma página
    # por inferencia costaría más de un segundo por documento para obtener una
    # lectura peor de lo mismo.
    assert _extraer(["RAZON SOCIAL: X SAS", "TOTAL A PAGAR 60.243"]) is False
