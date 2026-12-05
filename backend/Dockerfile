FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    POETRY_VERSION=2.4.3 \
    POETRY_VIRTUALENVS_CREATE=false \
    POETRY_NO_INTERACTION=1

RUN pip install --no-cache-dir "poetry==${POETRY_VERSION}" \
    && groupadd --system app && useradd --system --gid app --create-home app

WORKDIR /app
COPY pyproject.toml poetry.lock ./
RUN poetry install --only main --no-root

COPY alembic.ini ./
COPY app ./app
COPY migrations ./migrations
COPY scraper ./scraper
RUN chown -R app:app /app
USER app

EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=3s --start-period=15s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/ready', timeout=2)"
CMD ["sh", "-c", "while [ ! -s \"${DB_PASSWORD_FILE:-/run/db-secrets/password}\" ]; do sleep 1; done; DB_PASSWORD=$(cat \"${DB_PASSWORD_FILE:-/run/db-secrets/password}\"); case \"$DB_PASSWORD\" in *[!A-Za-z0-9_-]*) echo 'Invalid database password format' >&2; exit 1;; esac; export DATABASE_URL=\"postgresql+psycopg://${POSTGRES_USER:-monitoring}:${DB_PASSWORD}@db:5432/${POSTGRES_DB:-monitoring}\"; export ACTION_SIGNING_SECRET=\"${ACTION_SIGNING_SECRET:-$(python -c 'import secrets; print(secrets.token_hex(32))')}\"; alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
