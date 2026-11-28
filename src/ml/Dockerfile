# Build context: src/ml (see .dockerignore). Build from repo root:
#   docker build -f src/ml/Dockerfile src/ml
# Code lands in /app/src/ml so paths.REPO_ROOT resolves to /app and DATA_DIR to /app/data.
FROM python:3.13-slim

COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /uvx /bin/

RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONUNBUFFERED=1

RUN groupadd --system --gid 65532 app \
    && useradd --system --uid 65532 --gid app --home-dir /app --shell /usr/sbin/nologin app

WORKDIR /app/src/ml
COPY . /app/src/ml
RUN uv sync --frozen --no-dev \
    && mkdir -p /app/data \
    && chown app:app /app/data

ENV PATH="/app/src/ml/.venv/bin:$PATH"
USER 65532

CMD ["bash", "job.sh"]
