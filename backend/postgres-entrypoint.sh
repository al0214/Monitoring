#!/bin/sh
set -eu

secret_dir=/run/db-secrets
secret_file="${secret_dir}/password"
mkdir -p "$secret_dir"

if [ -s "$secret_file" ]; then
  db_password="$(cat "$secret_file")"
elif [ -n "${POSTGRES_PASSWORD:-}" ]; then
  db_password="$POSTGRES_PASSWORD"
elif [ -f "${PGDATA:-/var/lib/postgresql/data}/PG_VERSION" ]; then
  echo "Existing database found without its saved password. Restore the previous POSTGRES_PASSWORD in .env before upgrading." >&2
  exit 1
else
  db_password="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
fi

case "$db_password" in
  ""|*[!A-Za-z0-9_-]*)
    echo "POSTGRES_PASSWORD must contain only URL-safe letters, digits, '_' or '-'." >&2
    exit 1
    ;;
esac

if [ ! -s "$secret_file" ]; then
  umask 077
  printf '%s' "$db_password" > "${secret_file}.tmp"
  chmod 644 "${secret_file}.tmp"
  mv "${secret_file}.tmp" "$secret_file"
fi

export POSTGRES_PASSWORD="$db_password"
exec /usr/local/bin/docker-entrypoint.sh postgres
