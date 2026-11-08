# Scripts for apps/extractor. Plain make so neither a Python task runner nor a
# specific package manager is required to lint, typecheck or test this service.

VENV := .venv
PY := $(VENV)/bin/python

.PHONY: install lint format typecheck test check dev

install:
	uv venv --python 3.13
	uv pip install -e '.[dev]'

lint:
	$(VENV)/bin/ruff check .
	$(VENV)/bin/ruff format --check .

format:
	$(VENV)/bin/ruff check --fix .
	$(VENV)/bin/ruff format .

typecheck:
	$(VENV)/bin/mypy src tests

test:
	$(PY) -m pytest

check: lint typecheck test

dev:
	$(VENV)/bin/uvicorn extractor.api.app:app --reload --port 8000
