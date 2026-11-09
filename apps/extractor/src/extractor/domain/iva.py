"""The legal Colombian IVA rates, and how a computed ratio maps onto them.

In the domain rather than in one source because every source needs the same
answer: the QR reports an IVA amount and never its rate, so the rate has to be
computed; a PDF text layer prints the rate beside the amount; OCR reads
whichever of the two the paper shows. One list of legal rates is the point —
two would eventually disagree about which rates exist in Colombia.
"""

#: Legal Colombian IVA rates (general, reduced, exempt). A ratio that lands
#: anywhere else is reported as computed, never as a declared rate.
LEGAL_IVA_RATES = (19.0, 5.0, 0.0)

#: How far a computed ratio may sit from a legal rate and still be treated as
#: that rate. Rounding of the reported amounts moves the ratio by fractions of
#: a point, not by half a point.
IVA_RATE_TOLERANCE = 0.5


def snap_to_legal_rate(rate: float) -> float | None:
    """Return the legal rate ``rate`` is within tolerance of, else ``None``."""
    for legal in LEGAL_IVA_RATES:
        if abs(rate - legal) <= IVA_RATE_TOLERANCE:
            return legal
    return None
