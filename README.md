# AVCREW

Plataforma web de organização para empresas de audiovisuais: equipas, eventos, pessoas, clientes, veículos e documentação técnica.

**Fase 1 (esta versão):** login seguro, perfis de acesso, conta Super Admin, base de dados MySQL protegida, painel inicial.

## Perfis

| Nível | Perfil      | Acesso à plataforma |
|------:|-------------|---------------------|
| 100   | Super Admin | Total               |
| 80    | Admin       | Gestão da empresa   |
| 60    | Moderação   | Adiciona pessoas/clientes, gere eventos |
| 50    | Header      | Adiciona pessoas/clientes, chefia de departamento |
| 20    | Funcionário | Vê os eventos onde está escalado |
| 10    | Freelancer  | Vê os eventos onde está escalado |
| —     | Cliente     | **Sem acesso** (é só um registo na base de dados) |

## Instalação no Portainer

1. **Criar repositório privado** no GitHub (ex.: `NunesDanielPT/AVCREW`) e enviar esta pasta.
2. **Gerar 3 segredos** no servidor Ubuntu (um de cada vez):
   ```bash
   openssl rand -hex 32
   ```
3. Portainer → **Stacks → Add stack → Repository**
   - Repository URL: `https://github.com/NunesDanielPT/AVCREW`
   - Authentication: ligar, com um *Personal Access Token* do GitHub (só leitura)
   - Compose path: `docker-compose.yml`
4. Em **Environment variables**, adicionar (ver `.env.example`):
   - `MYSQL_ROOT_PASSWORD`, `APP_DB_PASSWORD`, `SESSION_SECRET` → os segredos gerados
   - Para o **primeiro teste** em `http://IP-DO-SERVIDOR:8090`: `COOKIE_SECURE=false` e `TRUST_PROXY=0`
5. **Deploy the stack.**
6. Abrir **Containers → avcrew-app → Logs** e copiar a password temporária do Super Admin (aparece uma única vez).
7. Entrar em `http://IP-DO-SERVIDOR:8090` com `daniel.nunes` + essa password → o sistema obriga a definir uma nova.

### Passar para produção (HTTPS — obrigatório antes de dar acesso a outras pessoas)
- No proxy reverso (ex.: Nginx Proxy Manager, na rede `networksv2026`) criar um host com SSL (Let's Encrypt) a apontar para `avcrew-app:3000`.
- Mudar `COOKIE_SECURE=true`, `TRUST_PROXY=1` e **remover a secção `ports`** do `docker-compose.yml`.

## Segurança implementada

**Base de dados**
- MySQL numa rede Docker `internal` — sem porta exposta e sem acesso à internet.
- A app usa um utilizador MySQL com privilégios mínimos (sem DROP/ALTER/CREATE/GRANT).
- `audit_log` é só de escrita/leitura para a app: ninguém o consegue apagar através da aplicação.
- Todas as queries com parâmetros (sem SQL injection); `multipleStatements` e `LOCAL INFILE` desligados.

**Autenticação**
- Passwords com **Argon2id** (recomendação OWASP).
- Bloqueio da conta após 5 tentativas falhadas (15 min) + limite de 10 tentativas por IP.
- Mensagem de erro genérica e tempo de resposta constante (não revela se o utilizador existe).
- Password temporária obrigatoriamente alterada no 1.º login; política de 12+ caracteres.
- Ao alterar a password, todas as outras sessões são terminadas.

**Sessões e browser**
- Sessão no servidor; cookie `HttpOnly`, `SameSite=Strict`, `Secure` (em HTTPS).
- Expira após 30 min de inactividade e ao fim de 10 h no máximo.
- Protecção CSRF com token em todos os pedidos que alteram dados.
- Content-Security-Policy estrita, HSTS, anti-clickjacking, sem scripts externos.
- Permissões revalidadas na BD a cada pedido (desactivar alguém tem efeito imediato).

**Contentores**
- App corre como utilizador sem privilégios, sistema de ficheiros só de leitura, `cap_drop: ALL`, `no-new-privileges`.

## Cópias de segurança (fazer desde o início)
```bash
docker exec avcrew-db sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction avcrew' \
  | gzip > /srv/backups/avcrew_$(date +%F).sql.gz
```
Agendar no `crontab` diariamente e guardar uma cópia fora do servidor.

## Próximas fases
1. Gestão de utilizadores (criar/editar/desactivar) por perfil
2. Base de dados de pessoas (funcionários, freelancers) e clientes (NIF, contactos — cifrados)
3. Eventos (nome, ID, local, cliente, datas) e escalas por departamento
4. Veículos, documentos (projectos, fichas técnicas) com permissões por departamento
5. Autenticação de dois factores (2FA) para Admin/Super Admin
