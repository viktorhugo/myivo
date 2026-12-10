"""Reading a Colombian printed date into an ISO 8601 value.

Shared by the PDF text layer and by OCR: both read the same printed notation,
and one of them getting day-first wrong while the other does not would be
invisible in the output and catastrophic in a tax report.
"""

import re
from datetime import date as date_type

_ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_LOCAL_DATE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
_TIME = re.compile(r"\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b")


def calendar_date(line: str) -> date_type | None:
    """Read a date from ``line``, or ``None`` when it holds no single one.

    ``dd/mm/yyyy`` is read day first because that is the Colombian notation.
    A date whose parts do not form a real calendar date is dropped rather
    than coerced, so a ``13/13/2026`` typo never becomes a date.

    When the line holds MORE THAN ONE distinct real date, this refuses
    instead of choosing. Almost every Colombian electronic invoice prints the
    validity range of its DIAN resolution, and preferring one notation over
    the other made that range win over the actual purchase date — which lands
    the invoice in the wrong tax period, invisibly, in the one report this
    system exists to produce. A missing date the user can fill in is strictly
    better than a plausible wrong one.

    It is the same rule `amounts.py` applies to a token holding two numbers:
    picking one would be a guess, and the caller cannot tell a guess from a
    reading once it is a value.
    """
    candidatas: list[date_type] = []
    for anio, mes, dia in (
        *((int(m.group(1)), int(m.group(2)), int(m.group(3))) for m in _ISO_DATE.finditer(line)),
        *((int(m.group(3)), int(m.group(2)), int(m.group(1))) for m in _LOCAL_DATE.finditer(line)),
    ):
        try:
            candidatas.append(date_type(anio, mes, dia))
        except ValueError:
            # Una candidata imposible se descarta y NO suprime a las demás:
            # antes un `2026-99-99` al lado de la fecha real perdía las dos.
            continue

    distintas = set(candidatas)
    return distintas.pop() if len(distintas) == 1 else None


def time_suffix(line: str) -> str:
    """The ``THH:MM:SS`` suffix of the first real time in ``line``, or ``""``."""
    for match in _TIME.finditer(line):
        hour, minute, second = int(match.group(1)), int(match.group(2)), int(match.group(3) or 0)
        if hour < 24 and minute < 60 and second < 60:
            return f"T{hour:02d}:{minute:02d}:{second:02d}"
    return ""
