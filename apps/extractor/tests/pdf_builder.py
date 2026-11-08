"""Builds minimal real PDFs for the tests.

Written by hand instead of pulling in a PDF writer: the service's only PDF
dependency is the reader (``pypdfium2``), and a test-only writer would be a
second, heavier dependency for a handful of fixtures. These bytes are a
complete PDF with a correct cross-reference table, so ``pypdfium2`` parses
them the way it parses an issuer's invoice rather than running its
file-repair path.
"""

LEADING = 14
FIRST_BASELINE = 740


def pdf_with_text(lines: list[str]) -> bytes:
    """A one-page PDF whose text layer holds ``lines``, one per line."""
    drawn = "".join(f"({_escape(line)}) Tj T*\n" for line in lines)
    content = f"BT /F1 10 Tf 40 {FIRST_BASELINE} Td {LEADING} TL\n{drawn}ET\n"
    return _assemble(content)


def pdf_without_text_layer() -> bytes:
    """A one-page PDF that draws a filled rectangle and no text at all.

    This is what a scan or a phone photo wrapped in a PDF looks like to a
    text extractor: a page with marks on it and nothing to read.
    """
    return _assemble("0.5 g 40 400 500 300 re f\n")


def _escape(line: str) -> str:
    for character, replacement in (("\\", r"\\"), ("(", r"\("), (")", r"\)")):
        line = line.replace(character, replacement)
    return line


def _assemble(content: str) -> bytes:
    # WinAnsi, which is the encoding declared on the font below, so accented
    # characters survive the round trip through the text layer.
    stream = content.encode("cp1252")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]

    out = bytearray(b"%PDF-1.7\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"

    xref_at = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode()
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n".encode()
    out += f"startxref\n{xref_at}\n%%EOF\n".encode()
    return bytes(out)
