"""The printed Colombian labels this service recognises.

In the domain because two sources read the same paper: the text layer of a
PDF and OCR over its pixels. Issuers word these labels differently, and that
variation is the only thing standing between a figure and its meaning — so
there is ONE list of wordings, and a wording learned from a real invoice
benefits both sources at once.

A figure found with no label this module knows is left out. A number of the
right magnitude in the wrong field is the failure mode the whole service is
built to avoid.
"""

import re

#: Label alternatives per contract field, most specific first. ``TOTAL`` is
#: last so that ``TOTAL A PAGAR`` wins when both appear; the word boundaries
#: keep it from matching inside ``SUBTOTAL``.
AMOUNT_LABELS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "subtotalCentavos",
        (r"\bSUBTOTAL\b", r"\bSUB\s*-?\s*TOTAL\b", r"\bVALOR\s+BRUTO\b", r"\bBASE\s+GRAVABLE\b"),
    ),
    (
        "totalCentavos",
        (r"\bTOTAL\s+A\s+PAGAR\b", r"\bVALOR\s+TOTAL\b", r"\bTOTAL\s+FACTURA\b", r"\bTOTAL\b"),
    ),
    ("propinaCentavos", (r"\bPROPINA\b", r"\bSERVICIO\s+VOLUNTARIO\b")),
    (
        "impuestoConsumoCentavos",
        (r"\bIMPOCONSUMO\b", r"\bIMPUESTO\s+AL\s+CONSUMO\b", r"\bINC\b"),
    ),
)

MERCHANT_LABELS = (
    r"\bRAZ[OÓ]N\s+SOCIAL\b",
    r"\bNOMBRE\s+O\s+RAZ[OÓ]N\s+SOCIAL\b",
    r"\bNOMBRE\s+COMERCIAL\b",
)

NIT_LABEL = r"\bNIT\b"
IVA_LABEL = r"\bIVA\b"
DATE_LABEL = r"\bFECHA\b"

#: La etiqueta del identificador del documento. No estaba en `ALL_LABELS`
#: aunque es una etiqueta tan válida como `NIT`, así que una página cuya
#: primera fila es `CUFE` publicaba `comercioNombre = "CUFE"`: el filtro de
#: encabezado solo descarta lo que reconoce como etiqueta.
IDENTIFIER_LABEL = r"\b(?:CUFE|CUDE|CUDS)\b"

#: Títulos de documento, que no son el nombre de nadie. El fallback de
#: encabezado de las dos fuentes solo descartaba lo que reconocía como
#: etiqueta, y un título no es una etiqueta: `"FACTURA ELECTRONICA DE VENTA"`
#: salía publicado como `comercioNombre`. Vive acá y no en una de las dos
#: fuentes porque las dos lo necesitan, y dos copias de una regla es cómo una
#: regla se separa de sí misma.
DOCUMENT_TITLES = re.compile(
    r"\b(?:factura|tiquete|documento\s+equivalente|nota\s+(?:cr[eé]dito|d[eé]bito)"
    r"|recibo|comprobante|cuenta\s+de\s+cobro)\b",
    re.IGNORECASE,
)

#: Every label above, for deciding whether a line is a label line at all —
#: which is what keeps a merchant name from being read off a row that is
#: really a figure's label.
ALL_LABELS: tuple[str, ...] = (
    *(label for _, labels in AMOUNT_LABELS for label in labels),
    *MERCHANT_LABELS,
    NIT_LABEL,
    IVA_LABEL,
    DATE_LABEL,
    IDENTIFIER_LABEL,
)
