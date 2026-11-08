"""The text layer of a digitally generated PDF as a source.

A Colombian electronic invoice delivered as a PDF carries its figures as real
text. Those characters are exact data, not a reading: no OCR is involved and
no pixel is interpreted. What is NOT exact is their meaning — it comes from
printed labels, and issuers word them differently — so everything read here
is worth less than the same value reported by the QR.

Only labels this module recognises are read. A figure found with no label it
understands is left out: a number of the right magnitude in the wrong field
is the failure mode this whole service is built to avoid.
"""

import re
from datetime import date as date_type

import pypdfium2

from extractor.domain.amounts import parse_amount_to_cents
from extractor.domain.confidence import (
    POSITIONAL_HEURISTIC_PENALTY,
    Fields,
    FieldValue,
)
from extractor.domain.source import Source

#: Pages read from a PDF. An invoice's figures are on its first pages, and an
#: unbounded loop over a hostile 5000-page upload is a denial of service.
MAX_PAGES = 5

_AMOUNT = r"(-?\s*[\d][\d.,]*)"
_MONEY_PREFIX = r"\s*[:.]?\s*(?:COP|\$)?\s*(?:COP|\$)?\s*"

#: Label alternatives per contract field, most specific first. ``TOTAL`` is
#: last so that ``TOTAL A PAGAR`` wins when both appear; word boundaries keep
#: it from matching inside ``SUBTOTAL``.
_AMOUNT_LABELS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "subtotalCentavos",
        (r"\bSUBTOTAL\b", r"\bSUB\s*-?\s*TOTAL\b", r"\bVALOR\s+BRUTO\b", r"\bBASE\s+GRAVABLE\b"),
    ),
    (
        "totalCentavos",
        (r"\bTOTAL\s+A\s+PAGAR\b", r"\bVALOR\s+TOTAL\b", r"\bTOTAL\s+FACTURA\b", r"\bTOTAL\b"),
    ),
    ("propinaCentavos", (r"\bPROPINA\b", r"\bSERVICIO\s+VOLUNTARIO\b")),
    (
        "impuestoConsumoCentavos",
        (r"\bIMPOCONSUMO\b", r"\bIMPUESTO\s+AL\s+CONSUMO\b", r"\bINC\b"),
    ),
)

_MERCHANT_LABELS = (
    r"\bRAZ[OÓ]N\s+SOCIAL\b",
    r"\bNOMBRE\s+O\s+RAZ[OÓ]N\s+SOCIAL\b",
    r"\bNOMBRE\s+COMERCIAL\b",
)

_NIT = re.compile(r"\bNIT\b\s*[:.]?\s*(\d[\d.\s]{5,}(?:\s*-\s*\d)?)", re.IGNORECASE)
_IVA_LINE = re.compile(
    rf"\bIVA\b[^\d%]*(\d{{1,2}}(?:[.,]\d+)?)\s*%[^\d\-]*{_AMOUNT}", re.IGNORECASE
)
_ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_LOCAL_DATE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
_TIME = re.compile(r"\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b")
_DATE_LABEL = re.compile(r"\bFECHA\b", re.IGNORECASE)
#: The DIAN defines the CUFE as SHA-384 (96 hex characters); its own published
#: example shows 64. Both are recognised, matching ``packages/domain``.
_PRINTED_CUFE = re.compile(r"\b([0-9a-f]{96}|[0-9a-f]{64})\b", re.IGNORECASE)
_LETTERS = re.compile(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]")


class UnreadableDocumentError(Exception):
    """The bytes could not be opened as a PDF.

    A client error, not a server one: this service is a pure function and has
    nothing to retry.
    """


def read_text_layer(pdf_bytes: bytes) -> str:
    """Return the text a PDF carries, or an empty string when it carries none.

    An empty result is a legitimate answer, not a failure: a scan or a phone
    photo wrapped in a PDF has marks on the page and nothing to read. This
    slice implements no OCR, so such a document simply yields no fields.
    """
    try:
        document = pypdfium2.PdfDocument(pdf_bytes)
    except Exception as error:  # pypdfium2 raises its own error types
        raise UnreadableDocumentError("the bytes could not be opened as a PDF") from error

    try:
        pages = min(len(document), MAX_PAGES)
        return "\n".join(document[index].get_textpage().get_text_range() for index in range(pages))
    finally:
        document.close()


def extract_from_pdf_text(text: str) -> Fields:
    """Map the labelled figures of a text layer onto contract fields."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    fields: Fields = {}

    for name, labels in _AMOUNT_LABELS:
        _put_labelled_amount(fields, lines, name=name, labels=labels)
    _put_iva(fields, lines)
    _put_nit(fields, lines)
    _put_date(fields, lines)
    _put_printed_cufe(fields, text)
    _put_merchant_name(fields, lines)
    return fields


def _put_labelled_amount(
    fields: Fields, lines: list[str], *, name: str, labels: tuple[str, ...]
) -> None:
    for label in labels:
        pattern = re.compile(label + _MONEY_PREFIX + _AMOUNT, re.IGNORECASE)
        for line in lines:
            match = pattern.search(line)
            if match is None:
                continue
            cents = parse_amount_to_cents(match.group(1).replace(" ", ""))
            if cents is not None:
                fields[name] = FieldValue.reported(cents, Source.PDF_TEXT_LAYER)
                return


def _put_iva(fields: Fields, lines: list[str]) -> None:
    """Read one tax line per printed ``IVA <rate>%`` row.

    Only rated rows are read. A printed IVA amount with no rate beside it
    would force this module to compute the rate from a base it also guessed;
    the QR reports that amount exactly, and OCR-era parsing is a later task.
    """
    lines_out: list[dict[str, float | int]] = []
    for line in lines:
        match = _IVA_LINE.search(line)
        if match is None:
            continue
        cents = parse_amount_to_cents(match.group(2).replace(" ", ""))
        if cents is None:
            continue
        rate = float(match.group(1).replace(",", "."))
        lines_out.append({"tarifa": rate, "valorCentavos": cents})

    if lines_out:
        fields["ivaPorTarifa"] = FieldValue.reported(lines_out, Source.PDF_TEXT_LAYER)


def _put_nit(fields: Fields, lines: list[str]) -> None:
    """Normalise the printed NIT's grouping, keeping its check digit.

    Only the grouping dots and spaces are dropped. The check digit is kept as
    printed: validating it (módulo 11) belongs to the tax-rule task, and
    discarding it here would throw away data this service was given.
    """
    for line in lines:
        match = _NIT.search(line)
        if match is None:
            continue
        normalised = re.sub(r"[.\s]", "", match.group(1))
        if normalised:
            fields["comercioNIT"] = FieldValue.reported(normalised, Source.PDF_TEXT_LAYER)
            return


def _put_date(fields: Fields, lines: list[str]) -> None:
    """Read a labelled date, and the time printed beside it when there is one.

    ``dd/mm/yyyy`` is read as day first because that is the Colombian
    notation; a date whose parts do not form a real calendar date is dropped
    rather than coerced, so a ``13/13/2026`` typo never becomes a date.
    """
    for line in lines:
        if not _DATE_LABEL.search(line):
            continue
        day = _calendar_date(line)
        if day is None:
            continue
        fields["fechaHoraCompra"] = FieldValue.reported(
            f"{day.isoformat()}{_time_suffix(line)}", Source.PDF_TEXT_LAYER
        )
        return


def _calendar_date(line: str) -> date_type | None:
    iso = _ISO_DATE.search(line)
    local = _LOCAL_DATE.search(line)
    parts = (
        (int(iso.group(1)), int(iso.group(2)), int(iso.group(3)))
        if iso
        else (int(local.group(3)), int(local.group(2)), int(local.group(1)))
        if local
        else None
    )
    if parts is None:
        return None
    try:
        return date_type(*parts)
    except ValueError:
        return None


def _time_suffix(line: str) -> str:
    for match in _TIME.finditer(line):
        hour, minute, second = int(match.group(1)), int(match.group(2)), int(match.group(3) or 0)
        if hour < 24 and minute < 60 and second < 60:
            return f"T{hour:02d}:{minute:02d}:{second:02d}"
    return ""


def _put_printed_cufe(fields: Fields, text: str) -> None:
    """Find a CUFE printed as text, including one wrapped across lines.

    Whitespace is removed before matching because PDF layout breaks a 96
    character identifier wherever the column ends. The shape itself is
    distinctive enough that joining the page's characters cannot invent one.
    """
    match = _PRINTED_CUFE.search(re.sub(r"\s+", "", text))
    if match is not None:
        fields["cufeImpreso"] = FieldValue.reported(match.group(1), Source.PDF_TEXT_LAYER)


def _put_merchant_name(fields: Fields, lines: list[str]) -> None:
    """Prefer a labelled name; fall back to the heading of a recognised invoice.

    The fallback reads the name from its POSITION rather than from a label,
    so it carries an extra penalty, and it only applies once some other field
    was recognised: on a page this service did not understand at all, the top
    line is just the first thing printed, not a merchant.
    """
    for label in _MERCHANT_LABELS:
        pattern = re.compile(label + r"\s*[:.]?\s*(.+)", re.IGNORECASE)
        for line in lines:
            match = pattern.search(line)
            if match is not None and match.group(1).strip():
                fields["comercioNombre"] = FieldValue.reported(
                    match.group(1).strip(), Source.PDF_TEXT_LAYER
                )
                return

    if not fields:
        return
    heading = _heading_line(lines)
    if heading is not None:
        fields["comercioNombre"] = FieldValue.reported(
            heading, Source.PDF_TEXT_LAYER, penalty=POSITIONAL_HEURISTIC_PENALTY
        )


def _heading_line(lines: list[str]) -> str | None:
    known_labels = [label for _, labels in _AMOUNT_LABELS for label in labels]
    known_labels += [*_MERCHANT_LABELS, r"\bNIT\b", r"\bIVA\b", r"\bFECHA\b"]
    for line in lines:
        if len(_LETTERS.findall(line)) < 3:
            continue
        if any(re.search(label, line, re.IGNORECASE) for label in known_labels):
            continue
        return line
    return None
