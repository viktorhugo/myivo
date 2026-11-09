"""The geometry of OCR boxes: rows, columns, and what sits beside what.

An OCR engine returns one box per piece of text it found, with its position
and its score. Those boxes are what this service reasons over, and they are
deliberately NOT concatenated into lines first: the measurement that drove
this task found both candidate engines merging a quantity into a price on a
receipt's item lines, which is how a bill of 8.900 becomes one of 18.900.

The boxes stay separate; a row is a GROUP of boxes, and an amount always comes
from one box. ``Row.text`` exists for labels, which are words, and must never
be used to read a figure.

**Tilt is corrected here, in the coordinates, and not in the image.** A
receipt photographed by hand is tilted a few degrees, and across the 600
pixels between a label column and a figure column four degrees moves the
figure by more than a line height — so a naive grouping puts ``SUBTOTAL``
level with the NEXT row's figure and reads somebody else's amount. Measured on
this engine, that produced WRONG values rather than missing ones, which is the
failure this service exists to prevent.

Correcting it costs nothing: the engine already reports each box as a rotated
quadrilateral, so the page's tilt is the median tilt of its boxes, and
de-rotating the coordinates needs no second inference and no resampled pixels.
Straightening the IMAGE was measured instead and did not help the engine read
at all (see ``extractor.preprocessing``); the tilt was never the engine's
problem, it was this module's.
"""

import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace

#: How much of the shorter box's height two boxes must share vertically to
#: count as the same row, once the tilt is corrected.
ROW_OVERLAP = 0.5

#: Boxes narrower than this are ignored when measuring the page's tilt: the
#: tilt of a one-character box is noise, and a receipt's quantity column is
#: full of them.
MIN_TILT_WIDTH = 20.0

#: Below this, correcting the tilt moves no box out of its row, so the median
#: is left alone rather than applied to every coordinate for nothing.
MIN_TILT_DEGREES = 0.5

#: Above this, the measurement is not believable as a page tilt — a receipt
#: held by a person is not rotated by a quarter turn — and acting on it would
#: scatter rows that are currently correct.
MAX_TILT_DEGREES = 20.0

#: Floor for a box's corrected height. Without it, a very wide box on a very
#: tilted page would correct to a height of zero or less, and a box with no
#: height belongs to no row at all.
MIN_TEXT_HEIGHT = 4.0


@dataclass(frozen=True)
class TextBox:
    """One piece of text the engine found, with where it found it.

    Axis aligned: the engine reports a rotated quadrilateral, and the page is
    deskewed before OCR, so the residual rotation is small enough that the
    bounding rectangle answers every question this service asks.
    """

    text: str
    left: float
    top: float
    right: float
    bottom: float
    score: float

    #: Tilt of the box's top edge in degrees, as the engine reported it.
    #: Negative when the text rises to the right, matching the screen
    #: coordinate system OpenCV and every OCR engine use. Zero means the
    #: engine reported no tilt, which is also the right answer for a box
    #: built by hand in a test.
    angle: float = 0.0

    @property
    def height(self) -> float:
        return self.bottom - self.top

    @property
    def center_y(self) -> float:
        return (self.top + self.bottom) / 2

    @property
    def center_x(self) -> float:
        return (self.left + self.right) / 2


@dataclass(frozen=True)
class Row:
    """Boxes that share a baseline, ordered left to right."""

    cells: tuple[TextBox, ...]

    @property
    def text(self) -> str:
        """The row's words, for matching LABELS only.

        Never use this to read an amount. Joining the cells is exactly what
        turns a quantity of 1 and a price of 8.900 into 18.900.
        """
        return " ".join(cell.text for cell in self.cells)

    @property
    def score(self) -> float:
        """The weakest reading in the row, which is what it is worth."""
        return min(cell.score for cell in self.cells)


def box_from_polygon(text: str, polygon: Sequence[Sequence[float]], score: float) -> TextBox:
    """Read an engine's four corner points into an axis aligned box plus a tilt.

    The bounding rectangle answers every question this service asks, but the
    polygon's TOP EDGE carries the page's tilt, and throwing it away is what
    would force a second, worse estimate from the pixels.
    """
    xs = [float(point[0]) for point in polygon]
    ys = [float(point[1]) for point in polygon]
    return TextBox(
        text=text,
        left=min(xs),
        top=min(ys),
        right=max(xs),
        bottom=max(ys),
        score=float(score),
        angle=_top_edge_angle(polygon),
    )


def _top_edge_angle(polygon: Sequence[Sequence[float]]) -> float:
    if len(polygon) < 2:
        return 0.0
    (start_x, start_y), (end_x, end_y) = polygon[0], polygon[1]
    run = float(end_x) - float(start_x)
    if abs(run) < 1.0:
        return 0.0
    return math.degrees(math.atan2(float(end_y) - float(start_y), run))


def page_tilt(boxes: Sequence[TextBox]) -> float:
    """The page's tilt in degrees: the median tilt of its wide enough boxes.

    Median and not mean: one box the detector fitted badly must not drag the
    whole page, and on a receipt there are always a few.
    """
    angles = sorted(box.angle for box in boxes if box.right - box.left >= MIN_TILT_WIDTH)
    if not angles:
        return 0.0
    tilt = angles[len(angles) // 2]
    if abs(tilt) < MIN_TILT_DEGREES or abs(tilt) > MAX_TILT_DEGREES:
        return 0.0
    return tilt


def level_boxes(boxes: Sequence[TextBox]) -> tuple[TextBox, ...]:
    """Return the boxes with the page's tilt taken out of their coordinates.

    Only the vertical coordinate is corrected, because only the vertical
    coordinate decides which row a box belongs to. The horizontal order of a
    row is unaffected by a few degrees of tilt, and leaving ``left`` alone
    keeps the column reasoning reading the positions the engine reported.

    The height is corrected too, and it has to be: the axis aligned rectangle
    around a TILTED line of text is taller than the text by exactly its width
    times the tangent of the tilt. On a wide heading that inflation reaches
    tens of pixels, so two consecutive printed lines overlap and merge into
    one row — which is how the merchant's name ends up with the NIT line
    stuck to it. Taking the inflation back out leaves the text's own height.
    """
    tilt = page_tilt(boxes)
    if tilt == 0.0:
        return tuple(boxes)

    slope = math.tan(math.radians(tilt))
    return tuple(_levelled(box, slope) for box in boxes)


def _levelled(box: TextBox, slope: float) -> TextBox:
    center_y = box.center_y - box.center_x * slope
    inflation = (box.right - box.left) * abs(slope)
    half = max(box.height - inflation, MIN_TEXT_HEIGHT) / 2
    return replace(box, top=center_y - half, bottom=center_y + half)


def group_into_rows(boxes: Iterable[TextBox]) -> list[Row]:
    """Group boxes into rows by vertical overlap, top row first.

    The page's tilt is taken out of the coordinates first, so that a label in
    the left column and its figure in the right column of the SAME printed
    line stay together — see this module's docstring for why that is the
    difference between a missing value and a wrong one.

    Overlap rather than a fixed pixel tolerance, because the tolerance that
    works on a 600 pixel receipt photo is wrong on a 2400 pixel scan of the
    same receipt.
    """
    ordered = sorted(level_boxes(list(boxes)), key=lambda item: (item.top, item.left))
    rows: list[list[TextBox]] = []
    for item in ordered:
        if rows and _shares_a_baseline(rows[-1][0], item):
            rows[-1].append(item)
        else:
            rows.append([item])

    return [Row(cells=tuple(sorted(row, key=lambda item: item.left))) for row in rows]


def _shares_a_baseline(first: TextBox, other: TextBox) -> bool:
    overlap = min(first.bottom, other.bottom) - max(first.top, other.top)
    shortest = min(first.height, other.height)
    if shortest <= 0:
        return False
    return overlap / shortest > ROW_OVERLAP
