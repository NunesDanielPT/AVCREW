#!/bin/bash
# Cria os dois utilizadores MySQL da aplicação:
#
#  1) APP_DB_USER (avcrew_app) — usado no dia-a-dia, só toca na base da plataforma,
#     com privilégios mínimos (sem DROP/ALTER/CREATE). platform_audit é só INSERT/SELECT.
#
#  2) avcrew_provisioner — usado APENAS para criar/actualizar/apagar as bases das
#     empresas (avcrew_emp_*), migrar a base da plataforma e limpar registos antigos.
#     Por não ter o privilégio SYSTEM_USER, não consegue alterar nem apagar o root.
#
# NOTA: este ficheiro é "sourced" pelo entrypoint do MySQL — não usar `set -u` aqui.

for v in APP_DB_USER APP_DB_PASSWORD PROVISIONER_DB_PASSWORD; do
  if [[ -z "${!v:-}" ]]; then
    echo "[avcrew] ERRO: a variável $v é obrigatória." >&2
    exit 1
  fi
  if [[ "$v" == *PASSWORD && ! "${!v}" =~ ^[A-Za-z0-9]{24,}$ ]]; then
    echo "[avcrew] ERRO: $v deve ter pelo menos 24 caracteres alfanuméricos (use: openssl rand -hex 32)." >&2
    exit 1
  fi
done

DB="${MYSQL_DATABASE}"

docker_process_sql --database=mysql <<-EOSQL
  CREATE USER IF NOT EXISTS '${APP_DB_USER}'@'%' IDENTIFIED BY '${APP_DB_PASSWORD}';
  GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB}\`.platform_admins TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB}\`.tenants         TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB}\`.sessions        TO '${APP_DB_USER}'@'%';
  GRANT SELECT, INSERT                 ON \`${DB}\`.platform_audit  TO '${APP_DB_USER}'@'%';

  CREATE USER IF NOT EXISTS 'avcrew_provisioner'@'%' IDENTIFIED BY '${PROVISIONER_DB_PASSWORD}';
  GRANT ALL PRIVILEGES ON \`avcrew\_emp\_%\`.* TO 'avcrew_provisioner'@'%' WITH GRANT OPTION;
  GRANT CREATE USER ON *.* TO 'avcrew_provisioner'@'%';
  -- Migrações da base da plataforma e limpeza de registos antigos
  GRANT ALL PRIVILEGES ON \`${DB}\`.* TO 'avcrew_provisioner'@'%' WITH GRANT OPTION;
  FLUSH PRIVILEGES;
EOSQL

echo "[avcrew] Utilizadores MySQL '${APP_DB_USER}' e 'avcrew_provisioner' criados com privilégios mínimos."
