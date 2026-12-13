"""Defectos de VALOR EQUIVOCADO en las fuentes, no de valor ausente.

Los cuatro salieron de la revisión por rutas de `sources/`, y los cuatro
comparten la causa: una regex o un atajo local que duplica una regla que el
paquete `domain/` ya resuelve, y que con el tiempo se separó de ella.

Un valor ausente lo completa el usuario. Un valor equivocado y plausible
pasa a su declaración de renta.
"""

from collections.abc import Mapping

import pytest

from extractor.sources.pdf_text_layer import extract_from_pdf_text
from extractor.sources.qr_payload import QrPayload, extract_from_qr_payload


def valor(campos: Mapping[str, object], nombre: str) -> object:
    encontrado = campos.get(nombre)
    return getattr(encontrado, "value", encontrado)


class TestIvaNoPuedeTomarLaBaseGravable:
    """La línea imprime la base ANTES del valor en muchas facturas.

    Tomando el primer número tras la tarifa se publicaba la base como monto
    de IVA: con base 1.000.000 y IVA 190.000 reportaba 1.000.000, cinco veces
    de más, y de paso rompía el cuadre monetario castigando todos los campos.
    """

    def test_lee_el_iva_cuando_la_linea_solo_trae_un_monto(self) -> None:
        iva = valor(extract_from_pdf_text("IVA 19% 190.000"), "ivaPorTarifa")
        assert iva == [{"tarifa": 19.0, "valorCentavos": 19000000}]

    def test_rechaza_la_linea_cuando_trae_la_base_y_el_valor(self) -> None:
        # Mismo criterio que `amounts.py` con un token de dos números y que
        # `dates.py` con dos fechas: elegir sería adivinar.
        campos = extract_from_pdf_text("Tarifa IVA 19% Base 1.000.000 Valor IVA 190.000")
        assert "ivaPorTarifa" not in campos or valor(campos, "ivaPorTarifa") == []


class TestNitDelPdfSeValidaIgualQueElDeOcr:
    """El camino PDF nunca pasaba por `parse_nit` ni validaba módulo 11.

    Hacía su propio recorte de puntos y espacios, así que pegaba el dígito de
    verificación a la base y publicaba un NIT con dígito INVÁLIDO sin queja,
    mientras el camino OCR lo rechazaba. Dos fuentes, dos comportamientos
    para el mismo hecho.
    """

    def test_conserva_el_digito_separado_por_guion(self) -> None:
        assert valor(extract_from_pdf_text("NIT: 890.300.279-4"), "comercioNIT") == "890300279-4"

    def test_conserva_el_digito_separado_por_espacio(self) -> None:
        assert valor(extract_from_pdf_text("NIT: 890.300.279 4"), "comercioNIT") == "890300279-4"

    def test_rechaza_un_digito_de_verificacion_invalido(self) -> None:
        # 890300279 tiene dígito 4; el 7 es un misread y no debe publicarse.
        campos = extract_from_pdf_text("NIT: 890.300.279 7")
        assert valor(campos, "comercioNIT") is None


class TestNitFacDelQrSeValida:
    """El QR es la fuente MÁS fuerte, así que lo que publica sobrescribe por
    `_merge` cualquier NIT bien leído. Un `NitFac` sin un solo dígito llegaba
    a `comercioNIT` con confianza 1.0."""

    def test_acepta_un_nit_real(self) -> None:
        payload = QrPayload(campos={"NitFac": "890300279-4"}, urlConsulta=None, cufe=None)
        assert valor(extract_from_qr_payload(payload), "comercioNIT") == "890300279-4"

    @pytest.mark.parametrize("basura", ["-----", "ABCDEF", "N/A", "....."])
    def test_rechaza_lo_que_no_es_un_nit(self, basura: str) -> None:
        payload = QrPayload(campos={"NitFac": basura}, urlConsulta=None, cufe=None)
        assert valor(extract_from_qr_payload(payload), "comercioNIT") is None
