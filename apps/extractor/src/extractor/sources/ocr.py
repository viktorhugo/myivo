"""OCR over the pixels of the page, as the weakest deterministic source.

Weakest on purpose. The QR is what the issuer reported to the DIAN and the
PDF text layer is exact characters; OCR infers the characters themselves, so
everything read here is worth less than the same value from either of them,
and ``extraction_service._merge`` always receives it as the weaker argument.

**The rule that shapes this module: a monetary value is parsed from the
geometry of its OWN box, never from the concatenated text of a line.** The
engine measurement that preceded this task found both candidate engines
merging a quantity into a price on at least one item line of the same
receipt — RapidOCR produced ``18.900`` where the truth was a quantity of 1
and a price of 8.900, paddlepaddle produced ``3 11.400``. A plausible wrong
amount is this project's worst failure mode, worse than extracting nothing,
because nothing downstream can tell a wrong number from a right one.

So the boxes are kept with their positions and their scores, grouped into
rows and read column by column, and a token holding more than one number is
REFUSED rather than resolved by picking one of them.

The engine is RapidOCR on onnxruntime, which runs the PaddleOCR models
without the paddlepaddle framework. Measured, not preferred: see the task log
and ``pyproject.toml`` for the numbers that chose it.
"""

import re
import threading
from collections.abc import Iterable, Sequence
from functools import lru_cache
from typing import Any, Protocol, cast

from extractor.domain.amounts import parse_single_amount_token
from extractor.domain.confidence import (
    BOX_PAIRING_PENALTY,
    POSITIONAL_HEURISTIC_PENALTY,
    UNVERIFIABLE_CHECK_DIGIT_PENALTY,
    Fields,
    FieldValue,
)
from extractor.domain.dates import calendar_date, time_suffix
from extractor.domain.geometry import Row, TextBox, box_from_polygon, group_into_rows
from extractor.domain.identifiers import find_printed_identifier
from extractor.domain.iva import snap_to_legal_rate
from extractor.domain.labels import (
    ALL_LABELS,
    AMOUNT_LABELS,
    DATE_LABEL,
    DOCUMENT_TITLES,
    IVA_LABEL,
    MERCHANT_LABELS,
    NIT_LABEL,
)
from extractor.domain.nit import CheckDigitStatus, check_digit_status, parse_nit
from extractor.domain.source import Source
from extractor.preprocessing import Image

#: Readings below this are noise. The engine reports a score per box and a
#: box it is this unsure about is more likely a smudge than a character.
MIN_BOX_SCORE = 0.5

#: One inference at a time, whatever the HTTP layer does. FastAPI runs a
#: synchronous endpoint in a thread pool, so without this the container would
#: attempt one inference per concurrent request — and each one peaks around a
#: gigabyte, so two of them on a small VPS is an out-of-memory kill, which
#: drops every request in flight rather than only the ones that caused it.
#:
#: Serialising is the right trade here and not a stopgap: the work is CPU
#: bound and onnxruntime already uses the cores inside one inference, so two
#: concurrent inferences would not finish sooner, they would only need twice
#: the memory. The caller's timeout, not this lock, is what sheds load.
_INFERENCE = threading.Lock()

_LETTERS = re.compile(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]")
_PRINTED_RATE = re.compile(r"(\d{1,2}(?:[.,]\d+)?)\s*%")
_NIT_LABEL_RE = re.compile(NIT_LABEL, re.IGNORECASE)
_IVA_LABEL_RE = re.compile(IVA_LABEL, re.IGNORECASE)
_DATE_LABEL_RE = re.compile(DATE_LABEL, re.IGNORECASE)
_NIT_VALUE = re.compile(r"\d[\d.\s]*\d(?:\s*-\s*\d)?")

#: Letters in a row before it can be a merchant name. Two or fewer is a
#: column header or a stray mark, not a business.
_MIN_NAME_LETTERS = 3


class OcrEngine(Protocol):
    """What this module needs from an OCR engine.

    Narrow on purpose: the engine was already replaced once during this
    feature (paddlepaddle out, onnxruntime in), and the next replacement
    should not reach past this call.
    """

    def __call__(self, page: Any) -> Any: ...


@lru_cache(maxsize=1)
def load_engine() -> OcrEngine:
    """Build the engine once per process.

    Imported inside the function, not at module import time, so that reading
    this module costs nothing until an actual image arrives — and so that the
    API's startup decides WHEN the models load, which is what lets the
    healthcheck report ready only afterwards (feature spec S7).

    The models ship inside the ``rapidocr`` wheel, so this loads from disk and
    never from the network: a container that fetched weights on first boot
    would report healthy and then fail the first real invoice.
    """
    from rapidocr import RapidOCR

    # Cast rather than annotate: ``rapidocr`` ships no type information, so
    # its class cannot be checked against the protocol above — which is the
    # protocol's job, not a reason to widen the rest of this module.
    return cast(OcrEngine, RapidOCR())


def read_boxes(page: Image) -> tuple[TextBox, ...]:
    """Run OCR over a decoded page and return its boxes.

    One box per piece of text, with its position and the engine's own score.
    Nothing is concatenated: concatenation is precisely how a quantity ends
    up inside a price.
    """
    engine = load_engine()
    with _INFERENCE:
        result = engine(page)
    polygons = getattr(result, "boxes", None)
    texts = getattr(result, "txts", None)
    scores = getattr(result, "scores", None)
    if polygons is None or texts is None or scores is None:
        # A page the detector found no text on. A legitimate answer: a blank
        # sheet, or the back of a receipt.
        return ()

    boxes = [
        box_from_polygon(text.strip(), polygon, score)
        for polygon, text, score in zip(polygons, texts, scores, strict=False)
        if text.strip() and score >= MIN_BOX_SCORE
    ]
    return tuple(boxes)


def extract_from_ocr(boxes: Iterable[TextBox]) -> Fields:
    """Map the read boxes onto contract fields."""
    rows = group_into_rows(boxes)
    fields: Fields = {}

    for name, labels in AMOUNT_LABELS:
        _put_labelled_amount(fields, rows, name=name, labels=labels)
    _put_iva(fields, rows)
    _put_nit(fields, rows)
    _put_date(fields, rows)
    _put_cufe(fields, rows)
    _put_merchant_name(fields, rows)
    return fields


def _read(value: Any, *, score: float, penalty: float = 1.0) -> FieldValue:
    """A value read by OCR, with its confidence CALCULATED.

    Two independent doubts, multiplied, and neither of them written down by
    hand: the engine's own score answers "were these characters read right",
    while the source weight and the penalty answer "does this value belong in
    this field". Collapsing them into one hand-picked number is exactly what
    this service refuses to do.
    """
    return FieldValue.reported(value, Source.OCR, penalty=penalty * score)


def _put_labelled_amount(
    fields: Fields, rows: Sequence[Row], *, name: str, labels: tuple[str, ...]
) -> None:
    """Find the row a label names and take the amount from a box in it.

    The amount is read from the RIGHTMOST box of the row that holds exactly
    one number, because that is where a receipt prints its figures — and from
    that box alone, never from the row's joined text.
    """
    for label in labels:
        pattern = re.compile(label, re.IGNORECASE)
        for row in rows:
            label_cell = next((cell for cell in row.cells if pattern.search(cell.text)), None)
            if label_cell is None:
                continue

            found = _amount_in_row(row, label_cell)
            if found is None:
                continue
            cents, cell, paired = found
            fields[name] = _read(
                cents,
                score=cell.score,
                penalty=BOX_PAIRING_PENALTY if paired else 1.0,
            )
            return


def _amount_in_row(row: Row, label_cell: TextBox) -> tuple[int, TextBox, bool] | None:
    """The row's amount: from a box beside the label, or from the label's own.

    Returns the cents, the box they came from, and whether the value had to
    be paired with its label by POSITION rather than read out of the same box.
    """
    for cell in reversed(row.cells):
        if cell is label_cell:
            continue
        cents = parse_single_amount_token(cell.text)
        if cents is not None and cell.left >= label_cell.left:
            return cents, cell, True

    own = parse_single_amount_token(_without_label(label_cell.text))
    if own is not None:
        return own, label_cell, False
    return None


def _without_label(text: str) -> str:
    """Drop the label words, keeping the figure the same box may also hold."""
    return re.sub(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]+", " ", text)


def _put_iva(fields: Fields, rows: Sequence[Row]) -> None:
    """Read one tax line per printed ``IVA <rate>%`` row.

    Both halves come from their own boxes: the rate from the box that carries
    the percent sign, the amount from a different box. A rate that is not
    legal in Colombia is REFUSED rather than snapped onto one — on a reading,
    a printed ``13%`` is a misread, and emitting it would put a rate in the
    output that no law allows. A rate that is not printed at all is refused
    too: computing it would need a base this same source only read, so the
    result would be a guess built on a guess.
    """
    lines: list[dict[str, float | int]] = []
    aportaron: list[Row] = []
    for row in rows:
        label_cell = next((cell for cell in row.cells if _IVA_LABEL_RE.search(cell.text)), None)
        if label_cell is None:
            continue

        rate = _printed_rate(row)
        if rate is None:
            continue

        found = _amount_in_row(row, label_cell)
        if found is None:
            continue
        # Deduplicado por tarifa: el detalle y el resumen imprimen la misma
        # línea, y sumarlas hacía que el cuadre monetario nunca cerrara, lo
        # que castiga la confianza de TODOS los campos monetarios. Un
        # duplicado de presentación degradaba la factura entera.
        if any(linea["tarifa"] == rate for linea in lines):
            continue
        lines.append({"tarifa": rate, "valorCentavos": found[0]})
        aportaron.append(row)

    if lines:
        # La confianza sale de las filas que APORTARON, no de toda la página:
        # con el mínimo global, una fila ruidosa que no participó del valor
        # aplastaba una lectura nítida. Y la confianza decide si la factura va
        # a revisión manual, así que aplastarla manda a revisar lo que estaba
        # bien leído.
        fields["ivaPorTarifa"] = _read(lines, score=min(row.score for row in aportaron))


def _printed_rate(row: Row) -> float | None:
    """La tarifa impresa de la línea de IVA.

    Se busca en TODAS las celdas y se devuelve la primera que de verdad trae
    una tarifa, en vez de cortar en la primera celda que tenga un `%`: un
    `DESC 10%` antes en la fila descartaba la línea de IVA completa, porque la
    celda del descuento ganaba y su tarifa no era legal.

    Si hay más de una tarifa distinta en la fila se devuelve `None`: elegir
    sería adivinar cuál pertenece al IVA.
    """
    tarifas = [
        snap_to_legal_rate(float(match.group(1).replace(",", ".")))
        for cell in row.cells
        for match in _PRINTED_RATE.finditer(cell.text)
    ]
    legales = {t for t in tarifas if t is not None}
    return legales.pop() if len(legales) == 1 else None


def _put_nit(fields: Fields, rows: Sequence[Row]) -> None:
    """Read the NIT and USE its check digit.

    Three outcomes, which is the point of validating at all. A check digit
    that matches the DIAN módulo 11 computation is the strongest evidence this
    source can offer that a number was read correctly. One that contradicts it
    means a digit was misread, and a NIT one digit off belongs to somebody
    else — so the value is dropped rather than published with a low
    confidence, because a confidence of 0.3 still reads as a NIT downstream.
    One that is simply absent is unverifiable, which is a different answer
    again: the value is kept and says so.
    """
    for row in rows:
        label_cell = next((cell for cell in row.cells if _NIT_LABEL_RE.search(cell.text)), None)
        if label_cell is None:
            continue

        for cell, paired in _nit_candidates(row, label_cell):
            match = _NIT_VALUE.search(cell.text)
            if match is None:
                continue
            nit = parse_nit(match.group(0))
            if nit is None:
                continue

            status = check_digit_status(nit)
            if status is CheckDigitStatus.INVALID:
                continue

            penalty = 1.0 if status is CheckDigitStatus.VALID else UNVERIFIABLE_CHECK_DIGIT_PENALTY
            if paired:
                penalty *= BOX_PAIRING_PENALTY
            fields["comercioNIT"] = _read(nit.normalised, score=cell.score, penalty=penalty)
            return


def _nit_candidates(row: Row, label_cell: TextBox) -> list[tuple[TextBox, bool]]:
    """The label's own box first, then the boxes to its right."""
    beside = [
        (cell, True)
        for cell in row.cells
        if cell is not label_cell and cell.left >= label_cell.left
    ]
    return [(label_cell, False), *beside]


def _put_date(fields: Fields, rows: Sequence[Row]) -> None:
    """Read a labelled date, and the time printed beside it when there is one.

    The row's joined text is used here, and only here among the readers, on
    purpose: a date is not a monetary value, so joining ``FECHA``,
    ``07/11/2026`` and ``19:42`` into one string cannot produce a plausible
    wrong amount — and a receipt routinely splits those three into separate
    boxes.
    """
    for row in rows:
        if not _DATE_LABEL_RE.search(row.text):
            continue
        day = calendar_date(row.text)
        if day is None:
            continue
        # Sin hora impresa se emite la fecha pelada, igual que el camino PDF.
        # Rellenar con medianoche afirmaba una hora que no está en el papel, y
        # hacía que las dos fuentes reportaran valores distintos del mismo
        # hecho.
        fields["fechaHoraCompra"] = _read(
            f"{day.isoformat()}{time_suffix(row.text)}", score=row.score
        )
        return


def _put_cufe(fields: Fields, rows: Sequence[Row]) -> None:
    """Find a CUFE printed on the page, including one wrapped across rows."""
    printed = find_printed_identifier("\n".join(row.text for row in rows))
    if printed is None:
        return

    # Mismo criterio que el IVA: solo las filas cuyo texto aporta un fragmento
    # del identificador encontrado. El mínimo de toda la página dejaba que una
    # fila ajena y borrosa bajara un CUFE leído con nitidez.
    aportaron = [
        row for row in rows if any(parte and parte in printed for parte in row.text.split())
    ]
    fields["cufeImpreso"] = _read(printed, score=min(row.score for row in (aportaron or rows)))


def _put_merchant_name(fields: Fields, rows: Sequence[Row]) -> None:
    """Prefer a labelled name; fall back to the heading of a recognised page.

    The fallback reads the name from its POSITION rather than from a label,
    so it carries an extra penalty, and it only applies once some other field
    was recognised: on a page this service did not understand at all, the top
    line is just the first thing printed, not a merchant.
    """
    for label in MERCHANT_LABELS:
        pattern = re.compile(label + r"\s*[:.]?\s*(.+)", re.IGNORECASE)
        for row in rows:
            match = pattern.search(row.text)
            if match is not None and match.group(1).strip():
                fields["comercioNombre"] = _read(match.group(1).strip(), score=row.score)
                return

    if not fields:
        return
    heading = _heading_row(rows)
    if heading is not None:
        fields["comercioNombre"] = _read(
            heading.text, score=heading.score, penalty=POSITIONAL_HEURISTIC_PENALTY
        )


def _heading_row(rows: Sequence[Row]) -> Row | None:
    for row in rows:
        if len(_LETTERS.findall(row.text)) < _MIN_NAME_LETTERS:
            continue
        if any(re.search(label, row.text, re.IGNORECASE) for label in ALL_LABELS):
            continue
        if DOCUMENT_TITLES.search(row.text):
            continue
        return row
    return None
