"""The request body of the extraction endpoint.

The QR payload keeps the Spanish field names of ``PayloadQrDian``
(``packages/domain/src/tax-rules/qr-dian.ts``) on purpose: the Node adapter
forwards the value its own decoder produced, without reshaping it. One less
place where the two sides can disagree about a name.
"""

import base64
import binascii

from pydantic import BaseModel, ConfigDict, Field

from extractor.extraction_service import Document, DocumentType
from extractor.limits import MAX_BASE64_CHARACTERS, MAX_DOCUMENT_BYTES
from extractor.sources.qr_payload import QrPayload


class InvalidDocumentEncodingError(Exception):
    """``contentBase64`` is not valid base64."""


class DocumentTooLargeError(Exception):
    """``contentBase64`` is longer than the largest document allowed.

    Raised from the string's LENGTH, before decoding it. Checking after the
    decode was checking too late: base64 is 4/3 of the bytes it carries, so a
    document three times the cap reached 600 MB of peak memory (measured)
    before the rejection, and one around 150 MB kills the container's 1536 MB
    limit before the check ever runs — which is the exact failure the cap
    exists to prevent.
    """


class QrPayloadBody(BaseModel):
    """The QR payload the caller already decoded.

    This service never decodes QR codes: the project keeps a single QR reader,
    in Node, and receives its output here.
    """

    model_config = ConfigDict(extra="forbid")

    campos: dict[str, str] = Field(default_factory=dict)
    urlConsulta: str | None = None  # noqa: N815 - mirrors the published Node shape
    cufe: str | None = None

    def to_payload(self) -> QrPayload:
        return QrPayload(campos=self.campos, urlConsulta=self.urlConsulta, cufe=self.cufe)


class DocumentBody(BaseModel):
    """The uploaded file, base64 encoded, with the type its magic bytes gave."""

    model_config = ConfigDict(extra="forbid")

    contentBase64: str  # noqa: N815 - the wire name the Node adapter sends
    type: DocumentType

    def to_document(self) -> Document:
        # Base64 encodes 3 bytes into 4 characters, so the decoded size is at
        # most 3/4 of the string. Comparing the string against the cap scaled
        # by 4/3 rejects without allocating the decoded copy.
        if len(self.contentBase64) > MAX_BASE64_CHARACTERS:
            raise DocumentTooLargeError(f"the document exceeds {MAX_DOCUMENT_BYTES} bytes")

        try:
            content = base64.b64decode(self.contentBase64, validate=True)
        except (binascii.Error, ValueError) as error:
            raise InvalidDocumentEncodingError("contentBase64 is not valid base64") from error
        return Document(content=content, type=self.type)


class ExtractionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    document: DocumentBody
    #: Optional: a POS receipt has no DIAN QR, and an unreadable QR is a
    #: normal outcome rather than a bad request.
    qrPayload: QrPayloadBody = Field(default_factory=QrPayloadBody)  # noqa: N815
