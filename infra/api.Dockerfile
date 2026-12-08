FROM ghcr.io/astral-sh/uv:0.11.8 AS uv

FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:${PATH}"

RUN groupadd --system oceanscope && useradd --system --gid oceanscope oceanscope

WORKDIR /app
COPY --from=uv /uv /uvx /bin/
COPY apps/api/pyproject.toml apps/api/uv.lock ./
COPY apps/api/README.md ./README.md
RUN uv sync --frozen --no-dev --no-install-project

COPY apps/api/src ./src
RUN uv sync --frozen --no-dev --no-editable

COPY apps/api/alembic.ini ./alembic.ini
COPY apps/api/alembic ./alembic

RUN mkdir -p /app/data \
    && chown -R root:root /app/src /app/.venv /app/alembic /app/alembic.ini \
    && chmod -R a-w /app/src /app/.venv /app/alembic \
    && chown -R oceanscope:oceanscope /app/data

USER oceanscope

EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=2)" || exit 1
CMD ["uvicorn", "oceanscope_api.main:app", "--host", "0.0.0.0", "--port", "8000"]
