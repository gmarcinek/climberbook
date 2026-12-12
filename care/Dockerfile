# Alternating Care: FastAPI serving the built Vite SPA from one image.
# Build from the repo root: docker build -f care/Dockerfile -t care-app .

FROM node:20-alpine AS web
WORKDIR /web
COPY care/web/package.json care/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY care/web/ ./
RUN npm run build

FROM python:3.13-slim AS api
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
RUN pip install --no-cache-dir uv
COPY care/api/pyproject.toml care/api/uv.lock ./
RUN uv sync --frozen --no-dev
COPY care/api/app ./app
COPY --from=web /web/dist ./static

ENV CARE_ENV=production \
    CARE_AUTH_MODE=oidc \
    CARE_STATIC_DIR=/app/static \
    PATH="/app/.venv/bin:$PATH"
RUN useradd --system --uid 1001 care
USER care
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
