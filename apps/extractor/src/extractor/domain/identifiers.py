"""Recognition of a DIAN invoice identifier (CUFE/CUDE/CUDS).

Lives in the domain rather than in one source because more than one source
reads it: the text layer of a PDF and, now, OCR. Two implementations of the
same shape would eventually disagree about which lengths are legitimate, and
that disagreement would look like an extraction failure.

Both 64 and 96 hexadecimal characters are accepted, matching
``packages/domain/src/tax-rules/qr-dian.ts``: the Anexo Técnico defines the
CUFE as SHA-384 (96) while its own published example shows 64. Recognising
only one of them would discard real identifiers.
"""

import re

#: Anchored on purpose: an identifier with a label or a stray character stuck
#: to it is not an identifier, it is a line that contains one, and the caller
#: is expected to isolate it first.
_IDENTIFIER = re.compile(r"^(?:[0-9a-f]{64}|[0-9a-f]{96})$", re.IGNORECASE)

#: Punctuation an issuer prints around the value, which is not part of it.
_TRIM = ":;,.|()[]<>\"'"

_HEX_TOKEN = re.compile(r"^[0-9a-f]+$", re.IGNORECASE)

#: Fallback over the whole page with its whitespace collapsed. Kept because it
#: recognises an identifier delimited by punctuation rather than by spaces,
#: which the token scan above cannot see.
_COLLAPSED = re.compile(r"\b([0-9a-f]{96}|[0-9a-f]{64})\b", re.IGNORECASE)
_WHITESPACE = re.compile(r"\s+")


def is_invoice_identifier(value: str | None) -> bool:
    """Whether ``value`` is exactly a CUFE/CUDE/CUDS."""
    return isinstance(value, str) and _IDENTIFIER.match(value) is not None


def find_printed_identifier(text: str) -> str | None:
    """Find an identifier printed in ``text``, including one wrapped in two.

    Layout breaks a 96 character identifier wherever the PDF column or the
    OCR row ends, so fragments have to be joined. They are joined only with
    their CONSECUTIVE NEIGHBOURS THAT ARE THEMSELVES PURE HEXADECIMAL, never
    with the whole page: collapsing every whitespace glues the surrounding
    labels onto the value, and ``CUFE`` and ``Cliente`` both begin with
    characters that are legal hexadecimal, so the joined blob then has the
    wrong length and a real identifier is lost.
    """
    # Se evalúa la cadena COMPLETA de vecinos hexadecimales, no el primer
    # largo que valide: 64 también es un largo legal, así que un identificador
    # de 96 partido en fragmentos de 32 daba 64 al segundo fragmento, pasaba
    # la validación y volvía TRUNCADO. Un CUFE equivocado es peor que ninguno
    # — no concilia contra la DIAN y nada aguas abajo lo distingue de uno real.
    chain: list[str] = []
    cadenas: list[list[str]] = []
    for raw in text.split():
        token = raw.strip(_TRIM)
        if is_invoice_identifier(token):
            return token

        if _HEX_TOKEN.match(token):
            chain.append(token)
        else:
            if chain:
                cadenas.append(chain)
            chain = []
    if chain:
        cadenas.append(chain)

    for fragmentos in cadenas:
        completa = "".join(fragmentos)
        if is_invoice_identifier(completa):
            return completa
        # Si la cadena completa no tiene un largo legal, se prueban sus
        # prefijos: puede haber hexadecimal ajeno pegado detrás.
        acumulado = ""
        for fragmento in fragmentos:
            acumulado += fragmento
            if is_invoice_identifier(acumulado):
                return acumulado

    collapsed = _COLLAPSED.search(_WHITESPACE.sub("", text))
    return collapsed.group(1) if collapsed is not None else None
