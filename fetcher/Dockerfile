# Basket's fetch sidecar (contracts/fetch-sidecar.md): curl_cffi and
# pypdfium2 on Python 3.13. Runs beside the worker in its pod and listens on
# 127.0.0.1:8081 only.
FROM ghcr.io/astral-sh/uv:0.11 AS uv

FROM python:3.13-slim AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project

FROM python:3.13-slim
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
COPY app.py ./
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
USER 65532:65532
EXPOSE 8081
CMD ["python", "app.py"]
