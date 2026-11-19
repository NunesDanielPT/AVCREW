'use strict';
// Plataforma: migrações da base avcrew_platform, definições (SMTP, retenção) e limpeza de registos
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { pool, provPool } = require('./db');
const { encrypt, decrypt } = require('./crypto');

const MIG_DIR = path.join(__dirname, 'platform-migrations');
const ident = (s) => { if (!/^[a-z0-9_]{1,64}$/.test(s)) throw new Error(`Identificador inválido: ${s}`); return s; };
let platformMigrationsOk = false;

const GRANT_HELP = `
  Para activar as definições da plataforma (email, registos), corra UMA VEZ no servidor:
    docker exec -it avcrew-db mysql -uroot -p
  (introduza a MYSQL_ROOT_PASSWORD) e depois:
    GRANT ALL PRIVILEGES ON \`${cfg.db.database}\`.* TO 'avcrew_provisioner'@'%' WITH GRANT OPTION; FLUSH PRIVILEGES; exit
  e reinicie o contentor avcrew-app.`;

async function migratePlatform() {
  const db = ident(cfg.db.database);
  const appUser = ident(cfg.db.user);
  const conn = await provPool.getConnection();
  try {
    try {
      await conn.query(`CREATE TABLE IF NOT EXISTS \`${db}\`.platform_migrations (
        version VARCHAR(64) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    } catch (err) {
      console.warn(`[avcrew] AVISO: sem permissão para actualizar a base da plataforma (${err.code}).${GRANT_HELP}`);
      return false;
    }
    const [rows] = await conn.query(`SELECT version FROM \`${db}\`.platform_migrations`);
    const done = new Set(rows.map((r) => r.version));
    await conn.query(`USE \`${db}\``);
    for (const f of fs.readdirSync(MIG_DIR).filter((x) => /^\d+_.+\.sql$/.test(x)).sort()) {
      const version = f.replace(/\.sql$/, '');
      if (done.has(version)) continue;
      const sql = fs.readFileSync(path.join(MIG_DIR, f), 'utf8').replace(/\{\{DB\}\}/g, db).replace(/\{\{APP_USER\}\}/g, appUser);
      await conn.query(sql);
      await conn.query('INSERT INTO platform_migrations (version) VALUES (?)', [version]);
      console.log(`[avcrew] Plataforma: migração ${version} aplicada`);
    }
    platformMigrationsOk = true;
    return true;
  } finally {
    conn.release();
  }
}

// ---------- Definições ----------
const cache = new Map();
async function getSetting(k, def = null) {
  if (cache.has(k)) return cache.get(k);
  let v = def;
  try {
    const [[row]] = await pool.execute('SELECT v FROM platform_settings WHERE k = ?', [k]);
    if (row && row.v !== null) v = JSON.parse(row.v);
  } catch { /* tabela ainda não existe → valor por omissão */ }
  cache.set(k, v);
  return v;
}
async function setSetting(k, v, adminId) {
  await pool.execute(
    'INSERT INTO platform_settings (k, v, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by)',
    [k, JSON.stringify(v), adminId]);
  cache.delete(k);
}

// SMTP: definições do painel têm prioridade; sem elas usa as variáveis de ambiente
async function getSmtp() {
  const s = await getSetting('smtp', null);
  if (s && s.host) {
    let pass = '';
    try { pass = s.passEnc ? decrypt(s.passEnc) : ''; } catch { pass = ''; }
    return { source: 'painel', host: s.host, port: s.port || 587, secure: !!s.secure, user: s.user || '', pass, from: s.from || s.user || '' };
  }
  return { source: cfg.smtp.host ? 'variáveis' : 'nenhuma', ...cfg.smtp };
}
async function saveSmtp(input, adminId) {
  const cur = (await getSetting('smtp', null)) || {};
  const host = String(input.host || '').trim().slice(0, 190);
  const next = {
    host,
    port: Math.max(1, Math.min(65535, parseInt(input.port, 10) || 587)),
    secure: !!input.secure,
    user: String(input.user || '').trim().slice(0, 190),
    from: String(input.from || '').trim().slice(0, 190),
    passEnc: input.pass ? encrypt(String(input.pass).slice(0, 300)) : (input.clearPass ? null : cur.passEnc || null),
  };
  await setSetting('smtp', host ? next : null, adminId);
}

const retentionDays = async () => {
  const d = Number(await getSetting('audit_retention_days', parseInt(process.env.AUDIT_RETENTION_DAYS || '7', 10)));
  return Number.isInteger(d) && d >= 1 && d <= 365 ? d : 7;
};

// ---------- Limpeza diária de registos ----------
async function purgeLogs() {
  const days = await retentionDays();
  const [tenants] = await pool.query("SELECT id, db_name FROM tenants WHERE status IN ('active','suspended') AND db_name <> ''");
  for (const t of tenants) {
    try {
      const db = ident(t.db_name);
      await provPool.query(`DELETE FROM \`${db}\`.audit_log WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)`, [days]);
      await provPool.query(`DELETE FROM \`${db}\`.notifications WHERE read_at IS NOT NULL AND read_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 60 DAY)`);
    } catch (err) {
      console.error(`[avcrew] Limpeza de registos: empresa #${t.id}:`, err.code || err.message);
    }
  }
  if (platformMigrationsOk) {
    try {
      await provPool.query(`DELETE FROM \`${ident(cfg.db.database)}\`.platform_audit WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)`, [days]);
    } catch (err) { console.error('[avcrew] Limpeza de registos da plataforma:', err.code || err.message); }
  }
}

function startPurgeScheduler() {
  const run = () => purgeLogs().catch((e) => console.error('[avcrew] Limpeza:', e.message));
  run();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}

const clearCache = () => cache.clear();

module.exports = {
  clearCache,
  migratePlatform, getSetting, setSetting, getSmtp, saveSmtp, retentionDays, purgeLogs, startPurgeScheduler,
  isPlatformMigrated: () => platformMigrationsOk,
};
