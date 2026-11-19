'use strict';
// Gestão das empresas: cada empresa = 1 base de dados + 1 utilizador MySQL próprio.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool, provPool, createTenantPool } = require('./db');
const { encrypt, decrypt } = require('./crypto');
const { hashPassword, generatePassword } = require('./security');
const { destroySessions } = require('./auth-core');

const MIG_DIR = path.join(__dirname, 'tenant-migrations');
const RESERVED = new Set(['admin', 'www', 'api', 'app', 'mail', 'smtp', 'static', 'avcrew', 'root', 'login', 'portainer', 'status']);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;
const pools = new Map();

// Nomes de BD/utilizador são sempre gerados por nós; validação extra por defesa.
const ident = (s) => {
  if (!/^[a-z0-9_]{1,64}$/.test(s)) throw new Error(`Identificador inválido: ${s}`);
  return s;
};

function normalizeSlug(s) {
  return String(s || '').trim().toLowerCase();
}

function validateSlug(slug) {
  if (!SLUG_RE.test(slug)) return 'O código só pode ter letras minúsculas, números e hífens (2 a 40 caracteres).';
  if (RESERVED.has(slug)) return 'Esse código está reservado.';
  return null;
}

async function getTenantBySlug(slug) {
  const [rows] = await pool.execute("SELECT * FROM tenants WHERE slug = ? AND status <> 'deleted'", [slug]);
  return rows[0] || null;
}

async function getTenantById(id) {
  const [rows] = await pool.execute('SELECT * FROM tenants WHERE id = ?', [id]);
  return rows[0] || null;
}

async function listTenants() {
  const [rows] = await pool.query(
    `SELECT id, slug, name, nif, contact_email, status, db_name, created_at, suspended_at
       FROM tenants WHERE status <> 'deleted' ORDER BY name`);
  return rows;
}

function getTenantPool(t) {
  if (pools.has(t.id)) return pools.get(t.id);
  const p = createTenantPool({ database: t.db_name, user: t.db_user, password: decrypt(t.db_password_enc) });
  pools.set(t.id, p);
  return p;
}

async function closeTenantPool(id) {
  const p = pools.get(id);
  if (p) { pools.delete(id); await p.end().catch(() => {}); }
}

// Aplica as migrações em falta (ficheiros tenant-migrations/NNN_*.sql, por ordem)
async function migrateTenant(t) {
  const db = ident(t.db_name);
  const conn = await provPool.getConnection();
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS \`${db}\`.schema_migrations (
      version VARCHAR(64) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    const [rows] = await conn.query(`SELECT version FROM \`${db}\`.schema_migrations`);
    const done = new Set(rows.map((r) => r.version));
    const files = fs.readdirSync(MIG_DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    await conn.query(`USE \`${db}\``);
    for (const f of files) {
      const version = f.replace(/\.sql$/, '');
      if (done.has(version)) continue;
      await conn.query(fs.readFileSync(path.join(MIG_DIR, f), 'utf8'));
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
      console.log(`[avcrew] Empresa #${t.id}: migração ${version} aplicada`);
    }
  } finally {
    conn.release();
  }
}

// Privilégios mínimos do utilizador da empresa, tabela a tabela
async function applyGrants(t) {
  const db = ident(t.db_name);
  const user = ident(t.db_user);
  const [tables] = await provPool.query(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [db]);
  for (const { name } of tables) {
    const priv = name === 'audit_log' ? 'SELECT, INSERT'
      : name === 'schema_migrations' ? 'SELECT'
      : 'SELECT, INSERT, UPDATE, DELETE';
    await provPool.query(`GRANT ${priv} ON \`${db}\`.\`${ident(name)}\` TO '${user}'@'%'`);
  }
}

async function migrateAllTenants() {
  const [rows] = await pool.query("SELECT * FROM tenants WHERE status IN ('active','suspended')");
  for (const t of rows) {
    try {
      await migrateTenant(t);
      await applyGrants(t);
    } catch (err) {
      console.error(`[avcrew] Falha a migrar a empresa #${t.id} (${t.slug}):`, err.message);
    }
  }
}

async function createTenant({ name, slug, nif, contactEmail, admin }, createdBy) {
  const [res] = await pool.execute(
    "INSERT INTO tenants (slug, name, nif, contact_email, status, created_by) VALUES (?, ?, ?, ?, 'provisioning', ?)",
    [slug, name, nif || null, contactEmail || null, createdBy]);
  const id = res.insertId;
  const dbName = ident(`avcrew_emp_${String(id).padStart(4, '0')}`);
  const dbUser = ident(`avc_emp_${id}`);
  const dbPass = crypto.randomBytes(24).toString('hex'); // só [0-9a-f]

  try {
    await provPool.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await provPool.query(`CREATE USER '${dbUser}'@'%' IDENTIFIED BY '${dbPass}'`);
    const enc = encrypt(dbPass);
    await pool.execute('UPDATE tenants SET db_name = ?, db_user = ?, db_password_enc = ? WHERE id = ?',
      [dbName, dbUser, enc, id]);
    const t = { id, db_name: dbName, db_user: dbUser, db_password_enc: enc };
    await migrateTenant(t);
    await applyGrants(t);

    const tp = getTenantPool(t);
    const tempPassword = generatePassword(20);
    const [[role]] = await tp.query("SELECT id FROM roles WHERE code = 'admin'");
    await tp.execute(
      'INSERT INTO users (username, email, full_name, password_hash, role_id, must_change_password) VALUES (?, ?, ?, ?, ?, 1)',
      [admin.username, admin.email || null, admin.fullName, await hashPassword(tempPassword), role.id]);
    await pool.execute("UPDATE tenants SET status = 'active' WHERE id = ?", [id]);
    return { id, tempPassword };
  } catch (err) {
    await closeTenantPool(id);
    await provPool.query(`DROP DATABASE IF EXISTS \`${dbName}\``).catch(() => {});
    await provPool.query(`DROP USER IF EXISTS '${dbUser}'@'%'`).catch(() => {});
    await pool.execute('DELETE FROM tenants WHERE id = ?', [id]).catch(() => {});
    throw err;
  }
}

async function setTenantStatus(t, status) {
  if (status === 'suspended') {
    await pool.execute("UPDATE tenants SET status = 'suspended', suspended_at = UTC_TIMESTAMP() WHERE id = ?", [t.id]);
    await destroySessions({ type: 'tenant', tenantId: t.id });
    await closeTenantPool(t.id);
  } else {
    await pool.execute("UPDATE tenants SET status = 'active', suspended_at = NULL WHERE id = ?", [t.id]);
  }
}

// Exporta todos os dados da empresa (sem hashes de passwords) em JSON
async function exportTenant(t) {
  const tp = getTenantPool(t);
  const [tables] = await tp.query(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME');
  const data = {};
  for (const { name } of tables) {
    const [rows] = await tp.query(`SELECT * FROM \`${ident(name)}\``);
    data[name] = name === 'users' ? rows.map(({ password_hash, ...r }) => r) : rows;
  }
  return {
    exportedAt: new Date().toISOString(),
    company: { id: t.id, slug: t.slug, name: t.name, nif: t.nif, contactEmail: t.contact_email },
    data,
  };
}

// Apaga DEFINITIVAMENTE a base e o utilizador MySQL da empresa
async function deleteTenant(t) {
  await destroySessions({ type: 'tenant', tenantId: t.id });
  await closeTenantPool(t.id);
  if (t.db_name) await provPool.query(`DROP DATABASE IF EXISTS \`${ident(t.db_name)}\``);
  if (t.db_user) await provPool.query(`DROP USER IF EXISTS '${ident(t.db_user)}'@'%'`);
  require('./files').removeTenant(t.id); // ficheiros carregados (documentos, certificados…)
  // Mantém só o registo mínimo para auditoria; liberta o código para reutilização
  await pool.execute(
    `UPDATE tenants SET status = 'deleted', slug = ?, db_password_enc = NULL, nif = NULL, contact_email = NULL,
            deleted_at = UTC_TIMESTAMP() WHERE id = ?`,
    [`deleted-${t.id}-${t.slug}`.slice(0, 80), t.id]);
}

// Cria uma empresa "vazia" (base + utilizador MySQL), sem tabelas — usada ao restaurar uma cópia de segurança
async function createTenantShell({ name, slug, nif, contactEmail }, createdBy) {
  const [res] = await pool.execute(
    "INSERT INTO tenants (slug, name, nif, contact_email, status, created_by) VALUES (?, ?, ?, ?, 'provisioning', ?)",
    [slug, name, nif || null, contactEmail || null, createdBy || null]);
  const id = res.insertId;
  const dbName = ident(`avcrew_emp_${String(id).padStart(4, '0')}`);
  const dbUser = ident(`avc_emp_${id}`);
  const dbPass = crypto.randomBytes(24).toString('hex');
  try {
    await provPool.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await provPool.query(`CREATE USER '${dbUser}'@'%' IDENTIFIED BY '${dbPass}'`);
    const enc = encrypt(dbPass);
    await pool.execute('UPDATE tenants SET db_name = ?, db_user = ?, db_password_enc = ? WHERE id = ?', [dbName, dbUser, enc, id]);
    return { id, slug, name, db_name: dbName, db_user: dbUser, db_password_enc: enc };
  } catch (err) {
    await provPool.query(`DROP DATABASE IF EXISTS \`${dbName}\``).catch(() => {});
    await provPool.query(`DROP USER IF EXISTS '${dbUser}'@'%'`).catch(() => {});
    await pool.execute('DELETE FROM tenants WHERE id = ?', [id]).catch(() => {});
    throw err;
  }
}

module.exports = {
  normalizeSlug, validateSlug, getTenantBySlug, getTenantById, listTenants, getTenantPool,
  migrateAllTenants, createTenant, setTenantStatus, exportTenant, deleteTenant,
  createTenantShell, migrateTenant, applyGrants, closeTenantPool, ident,
};
