# apps/extractor — deterministic (non-LLM) invoice extraction service.
#
# Build context is the REPOSITORY ROOT, not this directory: the image has to
# carry `contracts/extraccion-factura.schema.json`, which is the single source
# of truth for the response shape and lives outside this app (see
# docker-compose.yml, which sets the context accordingly).
#
# Nothing is downloaded at run time. This slice has no OCR models, and the
# rule is stated here because the OCR engine arrives in a later task: a
# container that fetches weights on first boot reports healthy and then fails
# the first real invoice, and on a small VPS it may never finish at all
# (feature spec S7).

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

FROM python:3.13-slim AS runtime

# `python:3.13-slim` is Debian-based rather than Alpine on purpose:
# pypdfium2 publishes manylinux wheels and no musl ones, so Alpine would
# build PDFium from source — hours of work for a smaller base image.
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    EXTRACTOR_CONTRACT_PATH=/app/contracts/extraccion-factura.schema.json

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

# One worker. The service is CPU-bound while parsing and holds no state, so
# concurrency is better served by the container's own memory limit plus the
# caller's timeout than by processes competing for the same small VPS.
CMD ["uvicorn", "extractor.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
