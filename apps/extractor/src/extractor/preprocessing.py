"""Getting pixels ready for OCR: decode, cap the resolution, render a PDF.

Deskewing and binarising a page before OCR is the standard recipe, so both
were implemented and then MEASURED against the engine this service uses
(RapidOCR's PP-OCRv6 detector and recogniser on onnxruntime), on the
synthetic Colombian receipt of ``tests/receipt_builder.py`` and degraded
variants of it. **Neither ships.** The numbers, counting how many of the
receipt's 14 expected tokens came back verbatim as their own box:

====================  ====  ======  ========  ====  =====  =========  =====
variant               raw   deskew  adaptive  otsu  clahe  normalise  up x2
====================  ====  ======  ========  ====  =====  =========  =====
clean                 14    14      14        14    14     14         14
skew 14 degrees       14    14      14        14    14     14         14
heavy noise           14    14       0        14    14     14         14
very faded            14    14       1        14    14     14         14
hard shadow + faded   14    14       4         0    14     14         14
faded + noise + skew  14    14       0         0    11     14         13
faded + heavy noise    9     9       0         0     5      9          0
====================  ====  ======  ========  ====  =====  =========  =====

Two assumptions behind that recipe are not true of this engine. Its detector
is trained on rotated text, so straightening the page gains it nothing even
at 14 degrees; and its recogniser works on grey levels, so replacing them
with two tones throws away the gradient it reads — on a noisy page, adaptive
thresholding turned a perfect reading into nothing at all.

**The tilt still had to be corrected, just not here.** Scoring the FIELDS
instead of the tokens — which is the metric that matters — exposed something
the table above cannot show: on a tilted page the engine read every figure
correctly and this service then attached figures to the WRONG labels, because
four degrees across the 600 pixels between a receipt's label column and its
figure column moves the figure further than a line height. That produced
wrong amounts, not missing ones. The fix belongs to the coordinates and costs
no inference and no resampled pixel, so it lives in
``extractor.domain.geometry``; with it, field extraction is 7/7 at every
tilt measured, while straightening the IMAGE still changed nothing.

What does ship here is the resolution cap below, because it is the one step
with a measured gain: it bounds what a request can cost in memory without
losing a single field.
"""

import cv2
import numpy as np
import pypdfium2
from numpy.typing import NDArray

Image = NDArray[np.uint8]

#: Pages of a scanned PDF handed to OCR. An invoice's figures are on its first
#: page, a second covers one whose totals wrapped, and an unbounded loop over a
#: hostile 5000 page upload is a denial of service — at over a second of
#: inference per page, a far cheaper one than parsing text.
MAX_RENDERED_PAGES = 2

#: Longest side, in pixels, of a page handed to OCR. This is what makes the
#: container's memory limit a function of a constant instead of a function of
#: whatever resolution a phone happens to produce. Measured over one
#: inference: peak RSS fell from 1271 MB on a 6000x8000 page to 1085 MB, and
#: every expected field was still read at every size tried, so the cap costs
#: nothing that was measurable. 2000 keeps a full A4 page at roughly 170 dots
#: per inch, well above what the recogniser needs.
MAX_OCR_PIXELS = 2000

#: Rendering scale. A PDF page is described in points; an OCR engine reads
#: pixels, and a receipt's figures are small. 2.5 puts a letter page at roughly
#: 180 dots per inch, which reads reliably without quadrupling the inference.
RENDER_SCALE = 2.5


class UnreadableImageError(Exception):
    """The bytes could not be decoded as an image.

    A client error, not a server one: this service is a pure function and has
    nothing to retry, so the caller must classify it as permanent rather than
    queue the same document again (``esErrorTransitorio``).
    """


def decode_image(content: bytes) -> Image:
    """Decode uploaded bytes into a single channel page.

    Decoded here, rather than handed to the engine as bytes, so that "this is
    not an image" is answered by this service with a 422 instead of surfacing
    as an engine crash and a 500 the queue would retry forever.
    """
    if not content:
        raise UnreadableImageError("the document carried no bytes")

    buffer = np.frombuffer(content, dtype=np.uint8)
    decoded = cv2.imdecode(buffer, cv2.IMREAD_GRAYSCALE)
    if decoded is None:
        raise UnreadableImageError("the bytes could not be decoded as an image")
    return _capped(np.asarray(decoded, dtype=np.uint8))


def _capped(page: Image) -> Image:
    """Scale the page down to :data:`MAX_OCR_PIXELS` on its longest side.

    The aspect ratio is preserved: squashing a page is how a receipt's figures
    stop being legible. ``INTER_AREA`` because it is the interpolation meant
    for shrinking, and a resampling artefact on a digit is a misread digit.
    """
    longest = max(page.shape[:2])
    if longest <= MAX_OCR_PIXELS:
        return page

    factor = MAX_OCR_PIXELS / longest
    height, width = page.shape[:2]
    scaled: Image = np.asarray(
        cv2.resize(
            page,
            (max(round(width * factor), 1), max(round(height * factor), 1)),
            interpolation=cv2.INTER_AREA,
        ),
        dtype=np.uint8,
    )
    return scaled


def preprocess(content: bytes) -> Image:
    """The page as the OCR engine should see it.

    Deliberately just the decode: see this module's docstring for the
    measurement that removed everything else from this function.
    """
    return decode_image(content)


def render_pdf_pages(pdf_bytes: bytes) -> tuple[Image, ...]:
    """Render the first pages of a PDF for OCR.

    Needed for the most common real document this service sees: a scan or a
    phone photo wrapped in a PDF, which has marks on the page and no text to
    read. Rendering it is the only way those marks reach a reader at all.
    """
    from extractor.sources.pdf_text_layer import UnreadableDocumentError

    try:
        document = pypdfium2.PdfDocument(pdf_bytes)
    except Exception as error:  # pypdfium2 raises its own error types
        raise UnreadableDocumentError("the bytes could not be opened as a PDF") from error

    try:
        count = min(len(document), MAX_RENDERED_PAGES)
        return tuple(_capped(_rendered(document[index])) for index in range(count))
    finally:
        document.close()


def _rendered(page: object) -> Image:
    rendered = page.render(scale=RENDER_SCALE).to_numpy()  # type: ignore[attr-defined]
    if rendered.ndim == 2:
        grey: Image = np.asarray(rendered, dtype=np.uint8)
        return grey
    channels = rendered.shape[2]
    conversion = cv2.COLOR_RGBA2GRAY if channels == 4 else cv2.COLOR_RGB2GRAY
    converted: Image = np.asarray(cv2.cvtColor(rendered, conversion), dtype=np.uint8)
    return converted
