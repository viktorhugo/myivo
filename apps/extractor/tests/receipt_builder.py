"""Renders synthetic Colombian receipts for the OCR tests.

Drawn with OpenCV rather than with an image library added for the tests:
OpenCV is already a dependency of the OCR path, so the fixtures cost nothing
extra. The receipts are deliberately laid out in COLUMNS — quantity, name,
unit price, line total — because the column layout is what the OCR path has
to resolve, and a fixture rendered as one flat line would test nothing.

The degradations (skew, noise, low contrast) are the ones a phone photo of a
thermal receipt actually produces.
"""

import cv2
import numpy as np
from numpy.typing import NDArray

Image = NDArray[np.uint8]

WIDTH = 760
_FONT = cv2.FONT_HERSHEY_SIMPLEX
_SCALE = 0.62
_THICKNESS = 1
_LINE_HEIGHT = 34
_TOP = 44

#: Columns, in pixels from the left edge: quantity, description, unit price,
#: line total. The quantity column sits far from the price column on purpose:
#: the failure this path guards against is those two being merged.
QUANTITY_X = 30
NAME_X = 90
UNIT_X = 430
TOTAL_X = 600

#: The receipt the OCR tests read. Its figures balance:
#: 46700 + 8873 + 4670 = 60243.
RECEIPT_LINES: tuple[tuple[str, str, str, str], ...] = (
    ("", "RESTAURANTE LA ESQUINA SAS", "", ""),
    ("", "NIT 890300279-4", "", ""),
    ("", "FECHA 07/11/2026 19:42", "", ""),
    ("", "FACTURA DE VENTA POS", "", ""),
    ("", "", "", ""),
    ("CANT", "DESCRIPCION", "VR UNIT", "VR TOTAL"),
    ("1", "EMPANADA DE CARNE", "8.900", "8.900"),
    ("3", "LIMONADA DE COCO", "11.400", "34.200"),
    ("1", "PORCION DE PATACON", "3.600", "3.600"),
    ("", "", "", ""),
    ("", "SUBTOTAL", "", "46.700"),
    ("", "IVA 19%", "", "8.873"),
    ("", "PROPINA", "", "4.670"),
    ("", "TOTAL A PAGAR", "", "60.243"),
    ("", "", "", ""),
    ("", "MEDIO DE PAGO TARJETA", "", ""),
)


def receipt(lines: tuple[tuple[str, str, str, str], ...] = RECEIPT_LINES) -> Image:
    """A clean, upright rendering of a receipt in four columns."""
    height = _TOP + _LINE_HEIGHT * len(lines) + 40
    canvas: Image = np.full((height, WIDTH), 255, dtype=np.uint8)

    for index, (quantity, name, unit, total) in enumerate(lines):
        baseline = _TOP + _LINE_HEIGHT * index
        for text, x in ((quantity, QUANTITY_X), (name, NAME_X), (unit, UNIT_X), (total, TOTAL_X)):
            if text:
                cv2.putText(canvas, text, (x, baseline), _FONT, _SCALE, 0, _THICKNESS, cv2.LINE_AA)
    return canvas


def skewed(image: Image, degrees: float) -> Image:
    """Rotate about the centre on a white canvas, as a tilted photo would be."""
    height, width = image.shape[:2]
    matrix = cv2.getRotationMatrix2D((width / 2, height / 2), degrees, 1.0)
    rotated: Image = np.asarray(
        cv2.warpAffine(
            image,
            matrix,
            (width, height),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=255,
        ),
        dtype=np.uint8,
    )
    return rotated


def faded(image: Image, *, floor: int = 95, ceiling: int = 185) -> Image:
    """Squeeze the luminance range, as a worn thermal receipt does."""
    scaled = image.astype(np.float32) / 255.0
    squeezed: Image = (floor + scaled * (ceiling - floor)).astype(np.uint8)
    return squeezed


def noisy(image: Image, *, sigma: float = 18.0, seed: int = 7) -> Image:
    """Add Gaussian sensor noise, as a photo in poor light does."""
    rng = np.random.default_rng(seed)
    noise = rng.normal(0.0, sigma, image.shape)
    noised: Image = np.clip(image.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    return noised


def shadowed(image: Image, *, strength: float = 0.45) -> Image:
    """Darken one side, as a hand or a body casting a shadow does."""
    height, width = image.shape[:2]
    ramp = np.linspace(1.0, 1.0 - strength, width, dtype=np.float32)
    gradient = np.tile(ramp, (height, 1))
    shaded: Image = np.clip(image.astype(np.float32) * gradient, 0, 255).astype(np.uint8)
    return shaded


def as_png(image: Image) -> bytes:
    ok, buffer = cv2.imencode(".png", image)
    assert ok, "the fixture could not be encoded as PNG"
    return bytes(buffer.tobytes())
