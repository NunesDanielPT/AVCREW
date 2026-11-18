#!/bin/bash
# Cria o utilizador da aplicação com o MÍNIMO de privilégios necessários.
# Sem DROP, sem ALTER, sem CREATE, sem GRANT. O audit_log é só INSERT/SELECT.
# NOTA: este ficheiro é "sourced" pelo entrypoint do MySQL — não usar `set -u` aqui,
# porque contamina o entrypoint e faz o arranque falhar.

if [[ -z "${APP_DB_USER:-}" || -z "${APP_DB_PASSWORD:-}" ]]; then
  echo "[avcrew] ERRO: APP_DB_USER e APP_DB_PASSWORD são obrigatórios." >&2
  exit 1
fi
if [[ ! "${APP_DB_PASSWORD}" =~ ^[A-Za-z0-9]{24,}$ ]]; then
  echo "[avcrew] ERRO: APP_DB_PASSWORD deve ter pelo menos 24 caracteres alfanuméricos (use: openssl rand -hex 24)." >&2
  exit 1
fi

DB="${MYSQL_DATABASE}"

docker_process_sql --database=mysql <<-EOSQL
  CREATE USER IF NOT EXISTS '${APP_DB_USER}'@'%' IDENTIFIED BY '${APP_DB_PASSWORD}';
  GRANT SELECT                         ON \`${DB}\`.roles            TO '${APP_DB_USER}'@'%';
  GRANT SELECT                         ON \`${DB}\`.departments      TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB}\`.users            TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB}\`.user_departments TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB}\`.sessions         TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT                 ON \`${DB}\`.audit_log        TO '${APP_DB_USER}'@'%';
  FLUSH PRIVILEGES;
EOSQL

echo "[avcrew] Utilizador da aplicação '${APP_DB_USER}' criado com privilégios mínimos."
