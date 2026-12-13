"""Los siete hallazgos de la revisión de `sources/` que quedaban sin arreglar.

Cinco producen un valor equivocado y dos una confianza equivocada. La
confianza no es cosmética: es lo que decide si una factura va a revisión
manual, así que una confianza aplastada por una fila ajena manda a revisar lo
que estaba bien leído, y una inflada deja pasar lo que no.
"""

from collections.abc import Mapping

from extractor.domain.geometry import TextBox
from extractor.sources.ocr import extract_from_ocr
from extractor.sources.pdf_text_layer import extract_from_pdf_text
from extractor.sources.qr_payload import QrPayload, extract_from_qr_payload


def valor(campos: Mapping[str, object], nombre: str) -> object:
    encontrado = campos.get(nombre)
    return getattr(encontrado, "value", encontrado)


def confianza(campos: Mapping[str, object], nombre: str) -> float | None:
    encontrado = campos.get(nombre)
    return getattr(encontrado, "confidence", None)


def caja(texto: str, x: int, y: int, score: float = 0.99) -> TextBox:
    """Una caja de texto con ancho proporcional al contenido, como las devuelve el motor."""
    return TextBox(
        text=texto, left=x, top=y, right=x + 14 * max(len(texto), 1), bottom=y + 28, score=score
    )


class TestLaConfianzaNoSaleDeLaPaginaEntera:
    """Se calculaba con `min(row.score for row in rows)`, sobre TODA la página.

    Una fila ruidosa que no participó del valor aplastaba una lectura nítida.
    """

    def test_una_fila_ruidosa_ajena_no_baja_la_confianza_del_iva(self) -> None:
        iva = [caja("IVA 19%", 0, 100), caja("8.873", 600, 100)]
        basura = [caja("~~~~~~", 0, 400, score=0.52)]

        limpio = confianza(extract_from_ocr(iva), "ivaPorTarifa")
        con_basura = confianza(extract_from_ocr([*iva, *basura]), "ivaPorTarifa")

        assert limpio is not None and con_basura is not None
        assert con_basura == limpio

    def test_una_fila_ruidosa_ajena_no_baja_la_confianza_del_cufe(self) -> None:
        cufe = "ab" * 32
        filas = [caja("CUFE", 0, 100), caja(cufe, 200, 100)]
        basura = [caja("~~~~~~", 0, 400, score=0.52)]

        limpio = confianza(extract_from_ocr(filas), "cufeImpreso")
        con_basura = confianza(extract_from_ocr([*filas, *basura]), "cufeImpreso")

        assert limpio is not None and con_basura is not None
        assert con_basura == limpio


class TestLineasDeIvaDuplicadas:
    """Detalle y resumen imprimen la misma tarifa dos veces.

    Sin deduplicar, `_iva_cents` suma las dos, el cuadre monetario no cierra y
    `UNRECONCILED_TOTALS_PENALTY` castiga TODOS los campos monetarios — un
    duplicado de presentación degradaba la factura entera.
    """

    def test_el_pdf_no_duplica_la_misma_tarifa_con_el_mismo_monto(self) -> None:
        texto = "IVA 19% 8.873\nTOTAL IVA 19% 8.873"
        assert valor(extract_from_pdf_text(texto), "ivaPorTarifa") == [
            {"tarifa": 19.0, "valorCentavos": 887300}
        ]

    def test_el_pdf_conserva_dos_tarifas_distintas(self) -> None:
        texto = "IVA 19% 8.873\nIVA 5% 1.000"
        iva = valor(extract_from_pdf_text(texto), "ivaPorTarifa")
        assert isinstance(iva, list) and len(iva) == 2

    def test_ocr_no_duplica_la_misma_tarifa(self) -> None:
        filas = [
            caja("IVA 19%", 0, 100),
            caja("8.873", 600, 100),
            caja("TOTAL IVA 19%", 0, 140),
            caja("8.873", 600, 140),
        ]
        assert valor(extract_from_ocr(filas), "ivaPorTarifa") == [
            {"tarifa": 19.0, "valorCentavos": 887300}
        ]


class TestElTituloDelDocumentoNoEsElNombreDelComercio:
    def test_el_pdf_no_publica_el_titulo_como_comercio(self) -> None:
        texto = "FACTURA ELECTRONICA DE VENTA\nTOTAL A PAGAR 60.243"
        assert valor(extract_from_pdf_text(texto), "comercioNombre") is None

    def test_ocr_no_publica_una_etiqueta_como_comercio(self) -> None:
        filas = [
            caja("CUFE", 0, 20),
            caja("TOTAL A PAGAR", 0, 100),
            caja("60.243", 600, 100),
        ]
        assert valor(extract_from_ocr(filas), "comercioNombre") is None

    def test_sigue_leyendo_un_nombre_de_comercio_de_verdad(self) -> None:
        texto = "RESTAURANTE LA ESQUINA SAS\nTOTAL A PAGAR 60.243"
        assert valor(extract_from_pdf_text(texto), "comercioNombre") == "RESTAURANTE LA ESQUINA SAS"


class TestNoSeInventaLaHora:
    def test_sin_hora_impresa_se_emite_la_fecha_pelada(self) -> None:
        filas = [caja("FECHA 07/11/2026", 0, 100)]
        assert valor(extract_from_ocr(filas), "fechaHoraCompra") == "2026-11-07"

    def test_con_hora_impresa_se_emite_completa(self) -> None:
        filas = [caja("FECHA 07/11/2026 19:42", 0, 100)]
        assert valor(extract_from_ocr(filas), "fechaHoraCompra") == "2026-11-07T19:42:00"


class TestUnPorcentajeAjenoNoDescartaElIva:
    def test_un_descuento_antes_del_iva_no_pierde_la_linea(self) -> None:
        filas = [caja("DESC 10% IVA 19%", 0, 100), caja("8.873", 600, 100)]
        assert valor(extract_from_ocr(filas), "ivaPorTarifa") == [
            {"tarifa": 19.0, "valorCentavos": 887300}
        ]


class TestUnValFacDeCeroNoBloqueaElRespaldo:
    def test_con_valfac_cero_la_base_sale_de_valtolfac(self) -> None:
        payload = QrPayload(
            campos={"ValFac": "0", "ValIva": "190000.00", "ValTolFac": "1190000.00"},
            urlConsulta=None,
            cufe=None,
        )
        iva = valor(extract_from_qr_payload(payload), "ivaPorTarifa")
        assert iva == [{"tarifa": 19.0, "valorCentavos": 19000000}]
