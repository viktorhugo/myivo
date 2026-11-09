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
    """Read a date from ``line``, or ``None`` when it holds no real one.

    ``dd/mm/yyyy`` is read day first because that is the Colombian notation.
    A date whose parts do not form a real calendar date is dropped rather
    than coerced, so a ``13/13/2026`` typo never becomes a date.
    """
    iso = _ISO_DATE.search(line)
    local = _LOCAL_DATE.search(line)
    parts = (
        (int(iso.group(1)), int(iso.group(2)), int(iso.group(3)))
        if iso
        else (int(local.group(3)), int(local.group(2)), int(local.group(1)))
        if local
        else None
    )
    if parts is None:
        return None
    try:
        return date_type(*parts)
    except ValueError:
        return None


def time_suffix(line: str) -> str:
    """The ``THH:MM:SS`` suffix of the first real time in ``line``, or ``""``."""
    for match in _TIME.finditer(line):
        hour, minute, second = int(match.group(1)), int(match.group(2)), int(match.group(3) or 0)
        if hour < 24 and minute < 60 and second < 60:
            return f"T{hour:02d}:{minute:02d}:{second:02d}"
    return ""
