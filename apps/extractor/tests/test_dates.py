"""La fecha decide en qué período tributario cae la factura.

Una fecha silenciosamente equivocada no se ve en la salida y corrompe el
reporte anual, que es la razón de existir de este sistema. Por eso estas
reglas se fijan por separado del resto.
"""

from datetime import date

from extractor.domain.dates import calendar_date, time_suffix


class TestUnaSolaFechaEnLaLinea:
    def test_lee_la_notacion_colombiana_dia_primero(self) -> None:
        assert calendar_date("FECHA 07/11/2026 19:42") == date(2026, 11, 7)

    def test_lee_la_notacion_iso(self) -> None:
        assert calendar_date("Fecha de emision 2026-11-07") == date(2026, 11, 7)

    def test_descarta_una_fecha_que_no_existe_en_el_calendario(self) -> None:
        assert calendar_date("FECHA 31/02/2026") is None

    def test_sin_fecha_devuelve_none(self) -> None:
        assert calendar_date("GRACIAS POR SU COMPRA") is None


class TestVariasFechasEnLaLinea:
    """Con más de una fecha distinta se RECHAZA, no se elige.

    Antes la ISO ganaba sin condición, así que el rango de vigencia de la
    resolución DIAN —que está impreso en casi toda factura electrónica— le
    ganaba a la fecha real de compra y la factura caía en otro año.

    Es el mismo criterio que ya aplica `amounts.py` con un token que tiene dos
    números: elegir uno sería adivinar, y quien llama no puede distinguir una
    adivinanza de una lectura.
    """

    def test_rechaza_cuando_el_rango_de_la_resolucion_acompana_a_la_fecha(self) -> None:
        linea = "RESOLUCION DIAN VIGENTE 2026-01-01 A 2027-01-01  FECHA 07/11/2026"
        assert calendar_date(linea) is None

    def test_rechaza_dos_fechas_locales_distintas(self) -> None:
        assert calendar_date("DEL 01/11/2026 AL 30/11/2026") is None

    def test_acepta_la_misma_fecha_repetida_en_las_dos_notaciones(self) -> None:
        # No hay ambigüedad: las dos dicen lo mismo.
        assert calendar_date("2026-11-07  (07/11/2026)") == date(2026, 11, 7)


class TestUnaCandidataInvalidaNoTapaALaValida:
    def test_una_iso_imposible_no_suprime_la_fecha_local(self) -> None:
        # Antes la ISO inválida hacía fallar el parseo entero y se perdía la
        # fecha real que estaba al lado.
        assert calendar_date("FECHA 07/11/2026  RES 2026-99-99") == date(2026, 11, 7)


class TestHora:
    def test_lee_la_primera_hora_real(self) -> None:
        assert time_suffix("FECHA 07/11/2026 19:42") == "T19:42:00"

    def test_ignora_una_hora_imposible(self) -> None:
        assert time_suffix("NIT 99:99 HORA 08:05:03") == "T08:05:03"

    def test_sin_hora_devuelve_cadena_vacia(self) -> None:
        assert time_suffix("FECHA 07/11/2026") == ""
