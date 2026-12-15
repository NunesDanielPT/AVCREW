# AVCREW

Plataforma web multi-empresa para empresas de audiovisuais: equipas, eventos, pessoas, clientes, viaturas e documentação técnica.

## Arquitectura

```
                    ┌──────────────── MySQL (rede interna, sem porta exposta) ───────────────┐
 Super Admin ──▶ /admin ──▶ avcrew_platform   (empresas, Super Admin, sessões, auditoria)    │
                    │                                                                        │
 Empresa A ──▶ /login ──▶ avcrew_emp_0001   (utilizador MySQL avc_emp_1 — só vê esta base)   │
 Empresa B ──▶ /login ──▶ avcrew_emp_0002   (utilizador MySQL avc_emp_2 — só vê esta base)   │
                    └────────────────────────────────────────────────────────────────────────┘
```

- **Uma base de dados por empresa**, cada uma com o seu utilizador MySQL. O próprio MySQL impede uma empresa de ler dados de outra.
- As passwords MySQL das empresas ficam **cifradas (AES-256-GCM)** com a `DATA_ENCRYPTION_KEY`.
- Três utilizadores MySQL com funções separadas:
  - `avcrew_app` — só a base da plataforma, sem DROP/ALTER/CREATE
  - `avcrew_provisioner` — só cria/actualiza/apaga bases `avcrew_emp_*`; não consegue tocar no root
  - `avc_emp_N` — um por empresa, só SELECT/INSERT/UPDATE/DELETE na sua base (auditoria só INSERT)
- Alterações ao esquema das empresas ficam em `app/src/tenant-migrations/NNN_*.sql` e são aplicadas a todas as empresas no arranque.
- Os **Dados base** (pessoas, clientes, locais, viaturas) são definidos em `app/src/resources.js`: a API, as listas e os formulários são gerados a partir daí. Novo campo = migração SQL + uma linha nesse ficheiro.
- NIF e IBAN das pessoas ficam cifrados na base de dados.

## Endereços

| Endereço | Para quem |
|---|---|
| `/` | Site público de apresentação |
| `/login` | Área de Cliente (utilizadores das empresas) |
| `/admin/login` | Super Admin (nunca disponível nos subdomínios das empresas) |

**Domínio:** tudo depende só da variável `BASE_DOMAIN`.
- Vazia → as empresas entram com **código da empresa + utilizador + password**.
- `BASE_DOMAIN=avcrew.infradanielnunes.online` → cada empresa tem também o seu endereço `https://<codigo>.avcrew.infradanielnunes.online` (o código deixa de ser pedido). Requer DNS wildcard `*.avcrew.infradanielnunes.online` e certificado wildcard (Let's Encrypt com DNS challenge).
- Mudar de domínio = mudar `BASE_DOMAIN` + DNS/proxy. Sem tocar no código.

## Perfis (dentro de cada empresa)

| Nível | Perfil | |
|---:|---|---|
| 80 | Admin | Gestão da empresa (criado pelo Super Admin) |
| 60 | Moderação | Gere pessoas, clientes, eventos; vê todas as datas |
| 50 | Header | Chefia de departamento; vê todas as datas |
| 20 | Funcionário | Vê os eventos onde está escalado |
| 10 | Freelancer | Vê os eventos onde está escalado |
| — | Cliente | Sem acesso (só registo) |

O **Super Admin** está acima de tudo, na plataforma: cria, suspende, exporta e apaga empresas.

## Instalação no Portainer

1. Gerar 6 segredos (`openssl rand -hex 32`) para: `MYSQL_ROOT_PASSWORD`, `APP_DB_PASSWORD`, `PROVISIONER_DB_PASSWORD`, `SESSION_SECRET`, `DATA_ENCRYPTION_KEY`.
2. Stacks → Add stack → Repository (`https://github.com/NunesDanielPT/avcrew`, `refs/heads/main`, token de leitura).
3. Environment variables → Advanced mode → colar as variáveis (ver `.env.example`).
4. Deploy. Nos logs do `avcrew-app` aparece a password temporária do Super Admin.
5. Abrir `http://IP:8090/admin/login`.

> Os scripts de `db/init` só correm quando o volume da base está **vazio**. Se mudar a estrutura da plataforma, apague o volume (perde os dados) ou faça migração manual.

### Produção (HTTPS — obrigatório antes de dar acesso a terceiros)
Proxy reverso (rede `networksv2026`) com SSL para `avcrew-app:3000`, depois `COOKIE_SECURE=true`, `TRUST_PROXY=1` e remover `ports` do compose.

## Gestão de empresas (Super Admin)
- **Criar**: cria a base, o utilizador MySQL, o esquema e o Admin da empresa (password temporária mostrada uma vez).
- **Suspender**: termina as sessões da empresa e bloqueia o acesso; os dados ficam intactos.
- **Exportar**: descarrega todos os dados da empresa em JSON (sem passwords).
- **Apagar**: exige o código da empresa + a password do Super Admin; apaga a base e o utilizador MySQL. Irreversível.

## Cópias de segurança
```bash
docker exec avcrew-db sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --databases $(mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -Nse "SHOW DATABASES LIKE \"avcrew%\"")' \
  | gzip > /srv/backups/avcrew_$(date +%F).sql.gz
```
Guarde também a `DATA_ENCRYPTION_KEY` fora do servidor — sem ela, uma cópia de segurança não volta a funcionar com a app.

## Próximas fases
**Fase 1 — concluída:** dados base, utilizadores (com envio de acessos por email), eventos, serviços, escalas, viaturas, os meus serviços, calendário (mês/semana/ano/barras/planeamento), painel e a minha conta.

1. ✅ Dados base (pessoas, clientes, locais, viaturas) e gestão de utilizadores da empresa
2. ✅ Eventos & serviços com escalas, viaturas por evento e "Os meus serviços" (aceitar/recusar)
3. ✅ Calendário como página inicial (mês, semana, ano, barras e planeamento)
4. Documentos por evento, férias, tarefas, notificações
5. 2FA para Super Admin e Admins
