"""Decoding a page for OCR.

There is deliberately nothing else to test here: deskewing and binarising
were implemented, measured against this engine on nine variants of the
synthetic receipt, found to be worse than or equal to doing nothing on every
one of them, and removed. The measurement table is in the docstring of
``extractor.preprocessing``, and
``tests/test_ocr_source.py::test_reads_a_degraded_receipt_without_any_preprocessing``
is the regression guard for that decision.
"""

import numpy as np
import pytest

from extractor.preprocessing import UnreadableImageError, decode_image, preprocess
from tests.receipt_builder import as_png, receipt


def test_decodes_a_real_image() -> None:
    decoded = decode_image(as_png(receipt()))
    assert decoded.shape == receipt().shape
    assert decoded.dtype == np.uint8


def test_refuses_bytes_that_are_not_an_image() -> None:
    # 422 and not 500: a document that is not an image will never become one,
    # so the queue must not retry it.
    with pytest.raises(UnreadableImageError):
        decode_image(b"this is not an image")
    with pytest.raises(UnreadableImageError):
        decode_image(b"")


def test_preprocess_is_the_decode_and_nothing_more() -> None:
    png = as_png(receipt())
    assert np.array_equal(preprocess(png), decode_image(png))


def test_renders_the_pages_of_a_pdf_for_ocr() -> None:
    from extractor.preprocessing import MAX_RENDERED_PAGES, render_pdf_pages
    from tests.pdf_builder import pdf_with_text

    pages = render_pdf_pages(pdf_with_text(["SUBTOTAL 1.500.000"]))
    assert len(pages) == 1
    assert pages[0].ndim == 2
    # Rendered above the PDF's own point size, because a receipt's figures are
    # small and an OCR engine reads pixels, not points.
    assert pages[0].shape[0] > 800
    assert len(render_pdf_pages(pdf_with_text(["x"]))) <= MAX_RENDERED_PAGES


def test_refuses_bytes_that_are_not_a_pdf() -> None:
    from extractor.preprocessing import render_pdf_pages
    from extractor.sources.pdf_text_layer import UnreadableDocumentError

    with pytest.raises(UnreadableDocumentError):
        render_pdf_pages(b"not a pdf at all")


def test_caps_the_resolution_handed_to_ocr() -> None:
    # Bounds the memory a request can cost, which is what makes the
    # container's `mem_limit` a function of this constant instead of a
    # function of whatever resolution a phone happens to produce. Measured:
    # peak RSS over one inference fell from 1271 MB on a 6000x8000 page to
    # 1085 MB, with every expected field still read.
    import numpy as np

    from extractor.preprocessing import MAX_OCR_PIXELS, decode_image
    from tests.receipt_builder import as_png

    huge = np.full((MAX_OCR_PIXELS * 2, MAX_OCR_PIXELS, 3), 255, dtype=np.uint8)
    capped = decode_image(as_png(huge))
    assert max(capped.shape[:2]) == MAX_OCR_PIXELS
    # Aspect ratio preserved: squashing a page is how a receipt's figures
    # stop being legible.
    assert capped.shape[0] == MAX_OCR_PIXELS and capped.shape[1] == MAX_OCR_PIXELS // 2


def test_leaves_a_page_below_the_cap_at_its_own_resolution() -> None:
    from extractor.preprocessing import decode_image
    from tests.receipt_builder import as_png

    original = receipt()
    assert decode_image(as_png(original)).shape == original.shape
