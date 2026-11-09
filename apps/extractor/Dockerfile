# apps/extractor — deterministic (non-LLM) invoice extraction service.
#
# Build context is the REPOSITORY ROOT, not this directory: the image has to
# carry `contracts/extraccion-factura.schema.json`, which is the single source
# of truth for the response shape and lives outside this app (see
# docker-compose.yml, which sets the context accordingly).
#
# Nothing is downloaded at run time. The OCR models ship INSIDE the `rapidocr`
# wheel — `PP-OCRv6_det_small.onnx`, `PP-OCRv6_rec_small.onnx` and the
# orientation classifier, 32 MB in `site-packages/rapidocr/models/` — and the
# build below asserts they are there rather than trusting it. A container that
# fetched weights on first boot would report healthy and then fail the first
# real invoice, and on a small VPS it might never finish at all (feature
# spec S7).

FROM python:3.13-slim AS build

# Build the dependency tree into a self-contained virtualenv that the runtime
# stage copies whole. Nothing from this stage reaches the final image except
# that directory, so compilers and caches never ship.
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /build

# Manifest first: the dependency layer stays cached while only source changes.
COPY apps/extractor/pyproject.toml ./pyproject.toml
COPY apps/extractor/src ./src
RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install .

# Fail the BUILD, not the first invoice, if the models are not in the wheel.
# This is the one assumption the whole "nothing downloads at run time" rule
# rests on, and a `rapidocr` release could change it without telling anybody.
RUN /opt/venv/bin/python -c "\
import pathlib, rapidocr, sys;\
models = pathlib.Path(rapidocr.__file__).parent / 'models';\
found = sorted(p.name for p in models.glob('*.onnx'));\
print('bundled OCR models:', found);\
sys.exit(0 if len(found) >= 2 else 'rapidocr shipped no bundled models')"

FROM python:3.13-slim AS runtime

# `python:3.13-slim` is Debian-based rather than Alpine on purpose:
# pypdfium2 publishes manylinux wheels and no musl ones, so Alpine would
# build PDFium from source — hours of work for a smaller base image.
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    EXTRACTOR_CONTRACT_PATH=/app/contracts/extraccion-factura.schema.json

# OpenCV's headless wheel still links libgthread, which `python:3.13-slim`
# does not carry. Installed explicitly instead of being discovered by an
# ImportError at run time, and the apt lists are dropped in the same layer so
# they do not ship.
RUN apt-get update \
    && apt-get install --no-install-recommends --yes libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# A dedicated unprivileged user: this process parses files uploaded by any
# user of the application, so a flaw in a PDF parser must not come with root
# inside the container. 1002 keeps it distinct from `node` (1000) and `caddy`
# (1001) in the other images of this deployment.
RUN groupadd --gid 1002 extractor \
    && useradd --uid 1002 --gid 1002 --no-create-home --shell /usr/sbin/nologin extractor

WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY contracts/extraccion-factura.schema.json ./contracts/extraccion-factura.schema.json

USER extractor
EXPOSE 8000

# One worker, and it matters more now than it did before OCR: a second worker
# would be a second copy of the models and a second inference peak, and the
# in-process lock in `sources/ocr.py` cannot see across processes. Concurrency
# is better served by the container's memory limit plus the caller's timeout
# than by processes competing for the same small VPS.
CMD ["uvicorn", "extractor.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
