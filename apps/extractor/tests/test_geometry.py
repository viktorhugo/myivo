"""Row and column grouping of OCR boxes, and the amount guard that needs it.

This is the most consequential rule in the OCR path. Both engines measured
for this feature merged a quantity into a price on at least one item line:
RapidOCR returned ``18.900`` where the truth was quantity 1 and price 8.900,
and paddlepaddle merged ``3 11.400``. A plausible wrong amount is the worst
failure mode in this project — worse than extracting nothing — so a monetary
value is parsed from the geometry of its own box, never from the concatenated
text of a line.
"""

from extractor.domain.amounts import parse_amount_to_cents, parse_single_amount_token
from extractor.domain.geometry import TextBox, box_from_polygon, group_into_rows


def box(text: str, left: float, top: float, right: float, bottom: float) -> TextBox:
    return TextBox(text=text, left=left, top=top, right=right, bottom=bottom, score=0.99, angle=0.0)


def test_refuses_a_token_that_contains_more_than_one_number() -> None:
    # The exact failure both engines produced. `1` and `8.900` are a quantity
    # and a price; `18.900` is a price twice as large as the bill.
    assert parse_single_amount_token("1 8.900") is None
    assert parse_single_amount_token("3 11.400") is None
    # And the concatenated form, which is a legitimate single amount, still
    # parses: the guard is about tokens, not about magnitudes.
    assert parse_single_amount_token("18.900") == 1_890_000


def test_accepts_a_single_amount_with_its_currency_noise() -> None:
    assert parse_single_amount_token("$ 1.785.000") == 178_500_000
    assert parse_single_amount_token("COP 8.900") == 890_000
    assert parse_single_amount_token("1785000.00") == 178_500_000


def test_refuses_a_whole_line_even_when_its_label_is_recognisable() -> None:
    # Reading the amount off `IVA 19% 285.000` means choosing between two
    # numbers, which is exactly the guess this guard forbids.
    assert parse_single_amount_token("IVA 19% 285.000") is None
    assert parse_single_amount_token("2 x 8.900") is None
    assert parse_single_amount_token("1,5 Kg 12.000") is None


def test_refuses_a_percentage_which_is_a_rate_and_not_an_amount() -> None:
    # A lone `19%` box has exactly one number in it, so only the percent sign
    # distinguishes a rate from 19 pesos.
    assert parse_single_amount_token("19%") is None
    assert parse_single_amount_token("19 %") is None


def test_delegates_the_shape_rules_to_the_single_amount_parser() -> None:
    # No second amount parser: the ambiguous shapes the existing one refuses
    # are still refused here, and the ones it accepts give the same cents.
    for raw in ("1.234.56", "1.234,5678", ",50", "1."):
        assert parse_single_amount_token(raw) is None
        assert parse_amount_to_cents(raw) is None
    assert parse_single_amount_token("1.234.567,89") == parse_amount_to_cents("1.234.567,89")


def test_groups_boxes_that_share_a_baseline_into_one_row() -> None:
    boxes = [
        box("TOTAL A PAGAR", 10, 100, 120, 118),
        box("1.785.000", 300, 102, 390, 120),
        box("SUBTOTAL", 10, 60, 100, 78),
        box("1.500.000", 300, 61, 390, 79),
    ]
    rows = group_into_rows(boxes)

    assert [[cell.text for cell in row.cells] for row in rows] == [
        ["SUBTOTAL", "1.500.000"],
        ["TOTAL A PAGAR", "1.785.000"],
    ]


def test_orders_the_cells_of_a_row_left_to_right_whatever_the_input_order() -> None:
    rows = group_into_rows(
        [
            box("8.900", 300, 50, 360, 68),
            box("1", 20, 50, 30, 68),
            box("Empanada", 60, 50, 160, 68),
        ]
    )
    assert [cell.text for cell in rows[0].cells] == ["1", "Empanada", "8.900"]


def test_keeps_a_quantity_and_a_price_in_separate_cells() -> None:
    # The whole point: the row's cells stay separate, so the quantity never
    # becomes part of the price.
    rows = group_into_rows(
        [box("1", 20, 50, 30, 68), box("Empanada", 60, 50, 160, 68), box("8.900", 300, 50, 360, 68)]
    )
    amounts = [parse_single_amount_token(cell.text) for cell in rows[0].cells]
    assert amounts == [100, None, 890_000]


def test_splits_lines_that_do_not_share_a_baseline() -> None:
    rows = group_into_rows([box("SUBTOTAL", 10, 10, 100, 28), box("TOTAL", 10, 200, 100, 218)])
    assert len(rows) == 2


def test_reads_a_rapidocr_polygon_into_an_axis_aligned_box() -> None:
    # RapidOCR returns four corner points, slightly rotated on a real photo.
    polygon = [[10.0, 50.0], [120.0, 48.0], [121.0, 70.0], [11.0, 72.0]]
    read = box_from_polygon("SUBTOTAL", polygon, 0.97)
    assert (read.left, read.top, read.right, read.bottom) == (10.0, 48.0, 121.0, 72.0)
    assert read.score == 0.97
    assert read.center_y == 60.0


def tilted_row(
    texts: tuple[tuple[str, float], ...], baseline: float, degrees: float
) -> list[TextBox]:
    """Boxes laid along one baseline of a page tilted by ``degrees``.

    A tilted row is what a photographed receipt actually produces, and it is
    what breaks naive row grouping: across 600 pixels, four degrees moves the
    right-hand column more than a line height, so the label of one row ends
    up level with the figure of its neighbour.
    """
    import math

    slope = math.tan(math.radians(degrees))
    boxes = []
    for text, left in texts:
        top = baseline + left * slope
        boxes.append(
            TextBox(
                text=text,
                left=left,
                top=top,
                right=left + 90,
                bottom=top + 18,
                score=0.99,
                angle=degrees,
            )
        )
    return boxes


def test_reads_the_tilt_of_a_polygon_into_the_box() -> None:
    # The engine's own polygon carries the page's tilt: its top edge rises or
    # falls with the text. That is measured here rather than in the image,
    # because the engine already reports it for free.
    upright = box_from_polygon(
        "SUBTOTAL", [[0.0, 0.0], [100.0, 0.0], [100.0, 20.0], [0.0, 20.0]], 1.0
    )
    assert upright.angle == 0.0

    rising = box_from_polygon(
        "SUBTOTAL", [[0.0, 10.0], [100.0, 0.0], [100.0, 20.0], [0.0, 30.0]], 1.0
    )
    assert rising.angle < -5.0


def test_keeps_a_tilted_label_with_its_own_amount() -> None:
    boxes = [
        *tilted_row((("SUBTOTAL", 10.0), ("46.700", 600.0)), baseline=100.0, degrees=4.0),
        *tilted_row((("PROPINA", 10.0), ("4.670", 600.0)), baseline=140.0, degrees=4.0),
    ]
    rows = group_into_rows(boxes)

    assert [[cell.text for cell in row.cells] for row in rows] == [
        ["SUBTOTAL", "46.700"],
        ["PROPINA", "4.670"],
    ]


def test_without_the_tilt_correction_those_rows_would_cross() -> None:
    # Proves the test above is testing something. At four degrees across the
    # 590 pixels between the label column and the figure column, a row's own
    # figure sits 41 pixels below its label while the NEXT row's label sits
    # only 34 pixels below it. So the raw vertical positions group each label
    # with the next label instead of with its own amount, and whichever
    # figure then lands in the group is somebody else's.
    rows = [
        tilted_row((("SUBTOTAL", 10.0), ("46.700", 600.0)), baseline=100.0, degrees=4.0),
        tilted_row((("PROPINA", 10.0), ("4.670", 600.0)), baseline=134.0, degrees=4.0),
    ]
    own_label, own_amount = rows[0]
    next_label = rows[1][0]

    assert abs(own_label.center_y - next_label.center_y) < abs(
        own_label.center_y - own_amount.center_y
    )
