"""Mapping of the already-decoded DIAN QR payload onto contract fields.

The QR is the only EXACT data a Colombian invoice carries: it is not a
reading, it is what the issuer reported to the DIAN. So these fields get the
maximum confidence this service hands out, and anything derived from them
rather than reported by them gets less.
"""

from extractor.domain.confidence import BASE_CONFIDENCE, DERIVED_RATE_PENALTY
from extractor.domain.source import Source
from extractor.sources.qr_payload import QrPayload, extract_from_qr_payload

QR_CONFIDENCE = BASE_CONFIDENCE[Source.QR_PAYLOAD]


def payload(**campos: str) -> QrPayload:
    return QrPayload(campos=campos, urlConsulta=None, cufe=campos.get("CUFE"))


def test_maps_every_anexo_tecnico_field_this_contract_has_a_place_for() -> None:
    fields = extract_from_qr_payload(
        payload(
            NumFac="FE-1234",
            FecFac="2026-11-07",
            HorFac="10:53:10-05:00",
            NitFac="900123456",
            DocAdq="1020304050",
            ValFac="1500000.00",
            ValIva="285000.00",
            ValOtroIm="0.00",
            ValTolFac="1785000.00",
        )
    )

    assert fields["fechaHoraCompra"].value == "2026-11-07T10:53:10-05:00"
    assert fields["comercioNIT"].value == "900123456"
    assert fields["adquirienteIdentificacion"].value == "1020304050"
    assert fields["subtotalCentavos"].value == 150_000_000
    assert fields["totalCentavos"].value == 178_500_000
    assert fields["ivaPorTarifa"].value == [{"tarifa": 19.0, "valorCentavos": 28_500_000}]
    assert fields["impuestoConsumoCentavos"].value == 0
    assert all(field.source is Source.QR_PAYLOAD for field in fields.values())


def test_gives_reported_fields_the_maximum_confidence() -> None:
    fields = extract_from_qr_payload(payload(ValTolFac="1785000.00"))
    assert fields["totalCentavos"].confidence == QR_CONFIDENCE


def test_lowers_confidence_when_the_iva_rate_had_to_be_derived() -> None:
    # The QR reports the IVA amount but never its rate, so the rate is
    # computed. 19% snaps to a legal Colombian rate; 13% does not exist and
    # must not be presented as if the issuer had declared it.
    legal = extract_from_qr_payload(payload(ValFac="1500000.00", ValIva="285000.00"))
    assert legal["ivaPorTarifa"].confidence == QR_CONFIDENCE

    odd = extract_from_qr_payload(payload(ValFac="1500000.00", ValIva="195000.00"))
    assert odd["ivaPorTarifa"].value == [{"tarifa": 13.0, "valorCentavos": 19_500_000}]
    assert odd["ivaPorTarifa"].confidence == QR_CONFIDENCE * DERIVED_RATE_PENALTY


def test_reports_an_explicit_zero_iva_as_no_tax_lines() -> None:
    fields = extract_from_qr_payload(payload(ValFac="1500000.00", ValIva="0.00"))
    assert fields["ivaPorTarifa"].value == []
    assert fields["ivaPorTarifa"].confidence == QR_CONFIDENCE


def test_matches_field_names_regardless_of_the_providers_casing() -> None:
    # packages/domain deliberately does not normalise the QR keys, because
    # technology providers differ in casing. Normalising belongs here.
    fields = extract_from_qr_payload(payload(valtolfac="1785000.00", NITFAC="900123456"))
    assert fields["totalCentavos"].value == 178_500_000
    assert fields["comercioNIT"].value == "900123456"


def test_never_fills_cufe_impreso_from_the_qr() -> None:
    # The contract defines cufeImpreso as the CUFE printed as TEXT, used only
    # when the QR could not be read. Filling it from the QR would destroy the
    # distinction the domain port relies on.
    fields = extract_from_qr_payload(payload(CUFE="a" * 96, ValTolFac="1785000.00"))
    assert "cufeImpreso" not in fields


def test_ignores_unreadable_values_instead_of_guessing() -> None:
    fields = extract_from_qr_payload(payload(ValTolFac="N/A", FecFac="07/11/2026"))
    assert "totalCentavos" not in fields
    assert "fechaHoraCompra" not in fields


def test_yields_nothing_for_a_qr_that_carried_only_a_lookup_url() -> None:
    assert extract_from_qr_payload(QrPayload(campos={}, urlConsulta="https://x", cufe=None)) == {}
