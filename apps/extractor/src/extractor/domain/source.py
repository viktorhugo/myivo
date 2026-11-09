"""Where an extracted value came from.

The source is kept with every value instead of being collapsed into a number
at extraction time, because confidence is CALCULATED from it later (together
with cross-checks that need the whole picture), never written down by hand at
the point of reading.
"""

from enum import StrEnum


class Source(StrEnum):
    """A deterministic source of invoice data implemented by this service."""

    #: The DIAN QR payload, already decoded by the caller. Exact data: what
    #: the issuer reported to the tax authority, not a reading of the paper.
    QR_PAYLOAD = "qr_payload"

    #: The text layer a digitally generated PDF carries. Also exact
    #: characters, but their MEANING is inferred from printed labels, which
    #: vary by issuer, so it is worth less than the QR.
    PDF_TEXT_LAYER = "pdf_text_layer"

    #: Characters recognised from the pixels of the page. The weakest source
    #: this service has, because it infers the CHARACTERS as well as their
    #: meaning — everything the PDF text layer is unsure about, plus the
    #: reading itself.
    OCR = "ocr"
