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

import pypdfium2

from extractor.domain.amounts import parse_amount_to_cents
from extractor.domain.confidence import (
    POSITIONAL_HEURISTIC_PENALTY,
    Fields,
    FieldValue,
)
from extractor.domain.dates import calendar_date, time_suffix
from extractor.domain.identifiers import find_printed_identifier
from extractor.domain.labels import (
    ALL_LABELS,
    AMOUNT_LABELS,
    DATE_LABEL,
    DOCUMENT_TITLES,
    MERCHANT_LABELS,
    NIT_LABEL,
)
from extractor.domain.nit import CheckDigitStatus, check_digit_status, parse_nit
from extractor.domain.source import Source

#: Pages read from a PDF. An invoice's figures are on its first pages, and an
#: unbounded loop over a hostile 5000-page upload is a denial of service.
MAX_PAGES = 5

_AMOUNT = r"(-?\s*[\d][\d.,]*)"
_MONEY_PREFIX = r"\s*[:.]?\s*(?:COP|\$)?\s*(?:COP|\$)?\s*"

_NIT = re.compile(NIT_LABEL + r"\s*[:.]?\s*(\d[\d.]{5,}(?:\s*[-\s]\s*\d)?)", re.IGNORECASE)
#: Un monto candidato después de la tarifa. Se usa solo para CONTAR cuántos
#: hay: con más de uno la línea es ambigua y no se lee ninguno.
_AMOUNT_AFTER_RATE = re.compile(r"\d[\d.,]*\d|\d")

_IVA_LINE = re.compile(
    rf"\bIVA\b[^\d%]*(\d{{1,2}}(?:[.,]\d+)?)\s*%[^\d\-]*{_AMOUNT}", re.IGNORECASE
)
_DATE_LABEL_RE = re.compile(DATE_LABEL, re.IGNORECASE)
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

    for name, labels in AMOUNT_LABELS:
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

        # Si tras la tarifa hay MÁS de un monto, se rechaza la línea en vez de
        # quedarse con el primero. Muchas facturas imprimen la base gravable
        # antes del valor —"Tarifa IVA 19% Base 1.000.000 Valor IVA 190.000"—
        # y tomar el primero publicaba la BASE como monto de IVA: cinco veces
        # de más, y de paso el cuadre monetario nunca cerraba, castigando la
        # confianza de todos los campos.
        #
        # Es el mismo criterio que `amounts.py` con un token de dos números y
        # que `dates.py` con dos fechas: elegir sería adivinar, y quien llama
        # no puede distinguir una adivinanza de una lectura.
        if len(_AMOUNT_AFTER_RATE.findall(line[match.end(1) :])) > 1:
            continue

        cents = parse_amount_to_cents(match.group(2).replace(" ", ""))
        if cents is None:
            continue
        rate = float(match.group(1).replace(",", "."))
        # Deduplicado por tarifa: el detalle y el resumen imprimen la misma
        # línea. Sumarlas hacía que el cuadre monetario no cerrara, y eso
        # castiga la confianza de TODOS los campos monetarios — un duplicado
        # de presentación degradaba la factura entera.
        if any(linea["tarifa"] == rate for linea in lines_out):
            continue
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

        # Se delega a `domain/nit.py` en vez de recortar puntos y espacios a
        # mano. El atajo local pegaba el dígito de verificación separado por
        # espacio a la base —el guion fino lo pierde tanto el OCR como algunos
        # PDF— y NO validaba módulo 11, así que un dígito inválido se
        # publicaba sin queja mientras el camino OCR lo rechazaba. Dos
        # fuentes con dos comportamientos para el mismo hecho es cómo una
        # regla se separa de sí misma.
        nit = parse_nit(match.group(1))
        if nit is None:
            continue

        status = check_digit_status(nit)
        if status is CheckDigitStatus.INVALID:
            continue

        fields["comercioNIT"] = FieldValue.reported(nit.normalised, Source.PDF_TEXT_LAYER)
        return


def _put_date(fields: Fields, lines: list[str]) -> None:
    """Read a labelled date, and the time printed beside it when there is one.

    ``dd/mm/yyyy`` is read as day first because that is the Colombian
    notation; a date whose parts do not form a real calendar date is dropped
    rather than coerced, so a ``13/13/2026`` typo never becomes a date.
    """
    for line in lines:
        if not _DATE_LABEL_RE.search(line):
            continue
        day = calendar_date(line)
        if day is None:
            continue
        fields["fechaHoraCompra"] = FieldValue.reported(
            f"{day.isoformat()}{time_suffix(line)}", Source.PDF_TEXT_LAYER
        )
        return


def _put_printed_cufe(fields: Fields, text: str) -> None:
    """Find a CUFE printed as text, including one wrapped across lines.

    The shape itself lives in ``domain/identifiers.py`` because OCR reads the
    same identifier; one definition of which lengths are legitimate is the
    point.
    """
    printed = find_printed_identifier(text)
    if printed is not None:
        fields["cufeImpreso"] = FieldValue.reported(printed, Source.PDF_TEXT_LAYER)


def _put_merchant_name(fields: Fields, lines: list[str]) -> None:
    """Prefer a labelled name; fall back to the heading of a recognised invoice.

    The fallback reads the name from its POSITION rather than from a label,
    so it carries an extra penalty, and it only applies once some other field
    was recognised: on a page this service did not understand at all, the top
    line is just the first thing printed, not a merchant.
    """
    for label in MERCHANT_LABELS:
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
    known_labels = ALL_LABELS
    for line in lines:
        if len(_LETTERS.findall(line)) < 3:
            continue
        if any(re.search(label, line, re.IGNORECASE) for label in known_labels):
            continue
        if DOCUMENT_TITLES.search(line):
            continue
        return line
    return None
