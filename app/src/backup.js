'use strict';
// Cópias de segurança da plataforma (todas as empresas) ou de uma empresa, e restauro.
//
// Ficheiro .avcrew = cabeçalho em claro (sem dados) + tar.gz cifrado com AES-256-GCM
// (chave derivada da password escolhida, scrypt) + etiqueta de autenticação (16 bytes).
// Lá dentro: estrutura e dados de cada tabela (JSON por linha), ficheiros carregados e um manifesto.
// Os campos cifrados na base (NIF, IBAN, password SMTP, chave VAPID) vão decifrados DENTRO da cópia
// (que está toda cifrada) e voltam a ser cifrados com a chave da máquina onde se restaura —
// por isso a cópia funciona numa máquina nova com outra DATA_ENCRYPTION_KEY.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { once } = require('events');
const mysql = require('mysql2/promise');
const cfg = require('./config');
const { pool } = require('./db');
const { encrypt, decrypt } = require('./crypto');
const T = require('./tenants');
const { destroySessions } = require('./auth-core');
const { RESOURCES } = require('./resources');

const ROOT = process.env.BACKUP_DIR || '/data/backups';
const FILES_ROOT = process.env.FILES_DIR || '/data/files';
const MAGIC = 'AVCREW-BACKUP 1';
const NAME_RE = /^[a-z0-9][a-z0-9_.-]{0,150}\.avcrew$/;
const MAX_UPLOAD = parseInt(process.env.BACKUP_MAX_UPLOAD_GB || '50', 10) * 1024 ** 3;
const ident = (s) => { if (!/^[a-z0-9_]{1,64}$/.test(s)) throw new Error(`Identificador inválido: ${s}`); return s; };
const PLATFORM_TABLES = ['platform_admins', 'platform_settings'];

// Colunas cifradas nas bases das empresas (campos "encrypted" dos Dados base)
const ENC_COLS = {};
for (const r of Object.values(RESOURCES)) {
  for (const f of r.fields || []) if (f.encrypted) (ENC_COLS[r.table] = ENC_COLS[r.table] || []).push(`${f.name}_enc`);
}

const ensureRoot = () => fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
const safeName = (n) => { if (!NAME_RE.test(n || '') || n.includes('..')) throw Object.assign(new Error('Nome de ficheiro inválido.'), { status: 400 }); return n; };
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

// Ligação própria (provisionador): datas como texto, números grandes como texto, uma instrução de cada vez
function connect() {
  return mysql.createConnection({
    host: cfg.provisioner.host, port: cfg.provisioner.port, user: cfg.provisioner.user, password: cfg.provisioner.password,
    charset: 'utf8mb4', timezone: 'Z', dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false,
  });
}

// ---------- Chave a partir da password ----------
function deriveKeys(password, salt) {
  const k = crypto.scryptSync(String(password), salt, 64, { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
  return { key: k.subarray(0, 32), check: crypto.createHash('sha256').update(k.subarray(32)).digest('hex') };
}
function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw Object.assign(new Error('A password da cópia tem de ter pelo menos 10 caracteres.'), { status: 400 });
}

// ---------- Tar (formato ustar, só ficheiros) ----------
function tarHeader(name, size) {
  const h = Buffer.alloc(512, 0);
  if (Buffer.byteLength(name) > 100) throw new Error(`Nome demasiado longo no arquivo: ${name}`);
  h.write(name, 0, 100, 'utf8');
  h.write('0000640\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\0', 257); h.write('00', 263);
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
class TarWriter {
  constructor(stream) { this.s = stream; }
  async write(buf) { if (!this.s.write(buf)) await once(this.s, 'drain'); }
  async addBuffer(name, buf) {
    await this.write(tarHeader(name, buf.length)); await this.write(buf);
    const pad = (512 - (buf.length % 512)) % 512; if (pad) await this.write(Buffer.alloc(pad));
  }
  async addFile(name, file) {
    const { size } = await fsp.stat(file);
    await this.write(tarHeader(name, size));
    for await (const chunk of fs.createReadStream(file)) await this.write(chunk);
    const pad = (512 - (size % 512)) % 512; if (pad) await this.write(Buffer.alloc(pad));
  }
  async end() { await this.write(Buffer.alloc(1024)); }
}
// Leitor de tar em streaming que grava cada entrada dentro de "dir" (nomes validados)
function tarExtract(dir) {
  const { Writable } = require('stream');
  let buf = Buffer.alloc(0); let cur = null; let ended = false;
  const ENTRY_RE = /^(manifest\.json|p\/[a-z0-9_]+\.(sql|jsonl)|t\/\d+\/(schema\/[a-z0-9_]+\.sql|data\/[a-z0-9_]+\.jsonl|files\/[0-9a-f-]{36}))$/;
  return new Writable({
    write(chunk, enc, cb) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      try {
        for (;;) {
          if (ended) { buf = Buffer.alloc(0); break; }
          if (!cur) {
            if (buf.length < 512) break;
            const h = buf.subarray(0, 512); buf = buf.subarray(512);
            if (h.every((b) => b === 0)) { ended = true; continue; }
            const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
            const size = parseInt(h.subarray(124, 136).toString('ascii').replace(/\0.*$/s, '').trim() || '0', 8);
            if (!ENTRY_RE.test(name) || name.includes('..') || !Number.isFinite(size)) throw new Error(`Entrada inesperada na cópia: ${name.slice(0, 60)}`);
            const dest = path.join(dir, name);
            fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
            cur = { fd: fs.openSync(dest, 'w', 0o600), left: size, pad: (512 - (size % 512)) % 512 };
          }
          if (cur.left > 0) {
            if (!buf.length) break;
            const n = Math.min(cur.left, buf.length);
            fs.writeSync(cur.fd, buf, 0, n); buf = buf.subarray(n); cur.left -= n;
            if (cur.left > 0) break;
          }
          if (buf.length < cur.pad) break;
          buf = buf.subarray(cur.pad); fs.closeSync(cur.fd); cur = null;
        }
        cb();
      } catch (e) { if (cur) { try { fs.closeSync(cur.fd); } catch { /* */ } cur = null; } cb(e); }
    },
    final(cb) { if (cur) { try { fs.closeSync(cur.fd); } catch { /* */ } cb(new Error('Cópia incompleta.')); } else cb(); },
  });
}

// ---------- Codificação das linhas ----------
const encVal = (v) => {
  if (Buffer.isBuffer(v)) return { $b: v.toString('base64') };
  if (v !== null && typeof v === 'object') return { $j: JSON.stringify(v) }; // colunas JSON
  return v;
};
const decVal = (v) => {
  if (v && typeof v === 'object') {
    if (typeof v.$b === 'string') return Buffer.from(v.$b, 'base64');
    if (typeof v.$j === 'string') return v.$j;
    if ('$plain' in v) return v.$plain === null ? null : encrypt(String(v.$plain));
    if (typeof v.$raw === 'string') return v.$raw;
    throw new Error('Valor desconhecido na cópia.');
  }
  return v;
};
const plainOf = (cipher) => { if (cipher === null || cipher === undefined) return null; try { return { $plain: decrypt(cipher) }; } catch { return { $raw: cipher }; } };

// Definições da plataforma com segredos cifrados
function settingOut(k, v) {
  if (v === null) return v;
  try {
    const o = JSON.parse(v);
    if (k === 'smtp' && o && o.passEnc) { o.passPlain = decrypt(o.passEnc); delete o.passEnc; }
    if (k === 'vapid' && o && o.privEnc) { o.privPlain = decrypt(o.privEnc); delete o.privEnc; }
    return JSON.stringify(o);
  } catch { return v; }
}
function settingIn(k, v) {
  if (v === null) return v;
  try {
    const o = JSON.parse(v);
    if (k === 'smtp' && o && 'passPlain' in o) { o.passEnc = o.passPlain ? encrypt(o.passPlain) : null; delete o.passPlain; }
    if (k === 'vapid' && o && 'privPlain' in o) { o.privEnc = encrypt(o.privPlain); delete o.privPlain; }
    return JSON.stringify(o);
  } catch { return v; }
}

async function tableNames(c, db) {
  const [rows] = await c.query("SELECT TABLE_NAME AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME", [db]);
  return rows.map((r) => ident(r.n));
}
async function pkCols(c, db, table) {
  const [rows] = await c.query(
    "SELECT COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION", [db, table]);
  return rows.map((r) => r.c);
}
// Lê uma tabela por páginas e devolve o conteúdo JSON-por-linha
async function dumpRows(c, db, table, transform) {
  const pk = await pkCols(c, db, table);
  const order = pk.length ? `ORDER BY ${pk.map((x) => `\`${ident(x.toLowerCase())}\``).join(', ')}` : '';
  const parts = []; let n = 0;
  for (let off = 0; ; off += 1000) {
    const [rows] = await c.query(`SELECT * FROM \`${db}\`.\`${table}\` ${order} LIMIT 1000 OFFSET ${off}`);
    for (const r of rows) {
      const o = {};
      for (const [k, v] of Object.entries(r)) o[k] = encVal(v);
      parts.push(JSON.stringify(transform ? transform(o, r) : o)); n++;
    }
    if (rows.length < 1000) break;
  }
  return { buf: Buffer.from(parts.length ? parts.join('\n') + '\n' : '', 'utf8'), n };
}

// ---------- Trabalhos (um de cada vez) ----------
let job = null;
const jobState = () => (job ? { ...job } : null);
function startJob(kind, label, fn) {
  if (job && job.status === 'running') throw Object.assign(new Error('Já está uma cópia ou restauro a decorrer. Aguarde que termine.'), { status: 409 });
  job = { id: crypto.randomUUID(), kind, label, status: 'running', step: 'A começar…', startedAt: new Date().toISOString() };
  const me = job;
  Promise.resolve().then(fn).then((result) => { me.status = 'done'; me.step = 'Concluído'; me.result = result; me.endedAt = new Date().toISOString(); })
    .catch((err) => { me.status = 'error'; me.error = err.userMessage || err.message; me.endedAt = new Date().toISOString(); console.error('[avcrew] Cópia/restauro:', err.message); });
  return { ...job };
}
const step = (s) => { if (job) job.step = s; };

// ---------- Criar cópia ----------
async function dumpTenant(c, tar, t, idx) {
  const db = ident(t.db_name);
  const tables = await tableNames(c, db);
  for (const table of tables) {
    const [[row]] = await c.query(`SHOW CREATE TABLE \`${db}\`.\`${table}\``);
    await tar.addBuffer(`t/${idx}/schema/${table}.sql`, Buffer.from(row['Create Table'], 'utf8'));
    const enc = ENC_COLS[table] || [];
    const tr = enc.length ? (o, r) => { for (const col of enc) if (col in r) o[col] = plainOf(r[col]); return o; } : null;
    const { buf } = await dumpRows(c, db, table, tr);
    await tar.addBuffer(`t/${idx}/data/${table}.jsonl`, buf);
  }
  // Ficheiros carregados (documentos, recibos, faturas…)
  const dir = path.join(FILES_ROOT, String(Number(t.id)));
  let nFiles = 0; let bytes = 0;
  if (fs.existsSync(dir)) {
    for (const f of await fsp.readdir(dir)) {
      if (!/^[0-9a-f-]{36}$/.test(f)) continue;
      const full = path.join(dir, f);
      const st = await fsp.stat(full); if (!st.isFile()) continue;
      await tar.addFile(`t/${idx}/files/${f}`, full); nFiles++; bytes += st.size;
    }
  }
  return { tables: tables.length, files: nFiles, fileBytes: bytes };
}

function createBackup({ tenantId, password, adminId, fileName }) {
  checkPassword(password);
  ensureRoot();
  const label = tenantId ? `empresa #${tenantId}` : 'todas as empresas';
  return startJob('backup', label, async () => {
    const c = await connect();
    const tmp = path.join(ROOT, `.tmp-${crypto.randomUUID()}`);
    try {
      let tenants;
      if (tenantId) {
        const t = await T.getTenantById(tenantId);
        if (!t || t.status === 'deleted') throw new Error('Empresa não encontrada.');
        tenants = [t];
      } else {
        const [rows] = await pool.query("SELECT * FROM tenants WHERE status IN ('active','suspended') AND db_name <> '' ORDER BY id");
        tenants = rows;
      }
      const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
      const { key, check } = deriveKeys(password, salt);
      const header = { v: 1, kind: tenantId ? 'company' : 'full', created: new Date().toISOString(),
        companies: tenants.map((t) => ({ slug: t.slug, name: t.name })), salt: salt.toString('base64'), iv: iv.toString('base64'), check };
      const out = fs.createWriteStream(tmp, { mode: 0o600 });
      out.write(`${MAGIC}\n${JSON.stringify(header)}\n`);
      const gz = zlib.createGzip({ level: 6 });
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      gz.pipe(cipher).pipe(out, { end: false });
      const cipherDone = once(cipher, 'end');
      const tar = new TarWriter(gz);
      const manifest = { v: 1, kind: header.kind, created: header.created, platform: null, tenants: [] };
      if (!tenantId) {
        step('A copiar a plataforma (Super Admin, definições)…');
        const pdb = ident(cfg.db.database);
        for (const table of PLATFORM_TABLES) {
          const tr = table === 'platform_settings' ? (o) => { o.v = settingOut(o.k, o.v); return o; } : null;
          const { buf, n } = await dumpRows(c, pdb, table, tr).catch(() => ({ buf: Buffer.alloc(0), n: 0 }));
          await tar.addBuffer(`p/${table}.jsonl`, buf);
          (manifest.platform = manifest.platform || {})[table] = n;
        }
      }
      let i = 0;
      for (const t of tenants) {
        i++;
        step(`A copiar ${t.name} (${i}/${tenants.length})…`);
        const info = await dumpTenant(c, tar, t, i);
        manifest.tenants.push({ idx: i, slug: t.slug, name: t.name, nif: t.nif, contact_email: t.contact_email, status: t.status, ...info });
      }
      await tar.addBuffer('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
      await tar.end();
      gz.end();
      await cipherDone;
      out.end(cipher.getAuthTag());
      await once(out, 'finish');
      const name = fileName || `avcrew_${tenantId ? tenants[0].slug : 'completa'}_${stamp()}.avcrew`;
      await fsp.rename(tmp, path.join(ROOT, safeName(name)));
      step('Concluído');
      return { name, companies: tenants.length };
    } catch (err) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw err;
    } finally {
      await c.end().catch(() => {});
    }
  });
}

// ---------- Lista / cabeçalho ----------
async function readHeader(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const b = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fh.read(b, 0, b.length, 0);
    const txt = b.subarray(0, bytesRead).toString('utf8');
    const l1 = txt.indexOf('\n'); const l2 = txt.indexOf('\n', l1 + 1);
    if (l1 < 0 || l2 < 0 || txt.slice(0, l1) !== MAGIC) return null;
    const h = JSON.parse(txt.slice(l1 + 1, l2));
    return { ...h, headerBytes: Buffer.byteLength(txt.slice(0, l2 + 1)) };
  } catch { return null; } finally { await fh.close(); }
}
async function listBackups() {
  ensureRoot();
  const out = [];
  for (const f of await fsp.readdir(ROOT)) {
    if (!NAME_RE.test(f) || f === 'demo-modelo.avcrew') continue; // o modelo da demo gere-se em "Demo pública"
    const full = path.join(ROOT, f);
    const st = await fsp.stat(full);
    const h = await readHeader(full);
    out.push({ name: f, size: st.size, mtime: st.mtime.toISOString(), valid: !!h, kind: h && h.kind, created: h && h.created, companies: h ? h.companies : [] });
  }
  return out.sort((a, b) => (b.created || b.mtime).localeCompare(a.created || a.mtime));
}
const backupPath = (name) => path.join(ROOT, safeName(name));
async function removeBackup(name) { await fsp.rm(backupPath(name), { force: true }); }

// Recebe um ficheiro .avcrew carregado (corpo binário) e grava-o na pasta das cópias
async function receiveUpload(req, original) {
  ensureRoot();
  const declared = Number(req.get('content-length') || 0);
  if (declared > MAX_UPLOAD) throw Object.assign(new Error('Ficheiro demasiado grande.'), { status: 413 });
  const base = String(original || 'copia').toLowerCase().replace(/\.avcrew$/, '').replace(/[^a-z0-9_.-]+/g, '_').replace(/^[^a-z0-9]+/, '').slice(0, 80) || 'copia';
  const tmp = path.join(ROOT, `.up-${crypto.randomUUID()}`);
  const out = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 });
  let size = 0;
  await new Promise((resolve, reject) => {
    const fail = (e) => { req.unpipe(out); out.destroy(); reject(e); };
    req.on('data', (ch) => { size += ch.length; if (size > MAX_UPLOAD) fail(Object.assign(new Error('Ficheiro demasiado grande.'), { status: 413 })); });
    req.on('error', fail); out.on('error', fail); out.on('finish', resolve);
    req.pipe(out);
  }).catch(async (e) => { await fsp.rm(tmp, { force: true }); throw e; });
  const h = await readHeader(tmp);
  if (!h) { await fsp.rm(tmp, { force: true }); throw Object.assign(new Error('Este ficheiro não é uma cópia de segurança AVCREW.'), { status: 400 }); }
  let name = `${base}.avcrew`; let k = 1;
  while (fs.existsSync(path.join(ROOT, name))) name = `${base}_${++k}.avcrew`;
  await fsp.rename(tmp, path.join(ROOT, safeName(name)));
  return { name, size, kind: h.kind, companies: h.companies, created: h.created };
}

// ---------- Restaurar ----------
async function unpack(file, password, dir) {
  const h = await readHeader(file);
  if (!h) throw Object.assign(new Error('Este ficheiro não é uma cópia de segurança AVCREW.'), { userMessage: 'Este ficheiro não é uma cópia de segurança AVCREW.' });
  const { key, check } = deriveKeys(password, Buffer.from(h.salt, 'base64'));
  if (check !== h.check) throw Object.assign(new Error('Password da cópia errada.'), { status: 400, userMessage: 'Password da cópia errada.' });
  const { size } = await fsp.stat(file);
  const fh = await fsp.open(file, 'r');
  const tag = Buffer.alloc(16);
  await fh.read(tag, 0, 16, size - 16); await fh.close();
  const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(h.iv, 'base64'));
  dec.setAuthTag(tag);
  const { pipeline } = require('stream/promises');
  try {
    await pipeline(fs.createReadStream(file, { start: h.headerBytes, end: size - 17 }), dec, zlib.createGunzip(), tarExtract(dir));
  } catch (err) {
    throw Object.assign(err, { userMessage: 'O ficheiro da cópia está danificado ou incompleto (falhou a verificação).' });
  }
  const manifest = JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  return { header: h, manifest };
}

// Só aceita "CREATE TABLE `nome` (...)" sem instruções escondidas
function safeDDL(sql, table) {
  if (!sql.startsWith(`CREATE TABLE \`${table}\` (`)) throw new Error(`Estrutura inválida para ${table}.`);
  const bare = sql.replace(/'(?:[^'\\]|\\.|'')*'/g, "''").replace(/`[^`]*`/g, '``').replace(/\bON (UPDATE|DELETE)\b/gi, '');
  if (/;|\b(SELECT|INSERT|UPDATE|DELETE|GRANT|DROP|ALTER|LOAD|INTO|CALL|PREPARE|EXECUTE|HANDLER|LOCK|RENAME|TRUNCATE|TRIGGER|PROCEDURE|FUNCTION|DATA DIRECTORY|INDEX DIRECTORY)\b/i.test(bare)) {
    throw new Error(`Estrutura inválida para ${table}.`);
  }
  return sql;
}

// Desloca datas (AAAA-MM-DD ou AAAA-MM-DD HH:MM:SS) N dias — usado na demo para o calendário ficar sempre actual
const DATE_V = /^(\d{4}-\d{2}-\d{2})( \d{2}:\d{2}:\d{2}(?:\.\d+)?)?$/;
function shiftValue(v, days) {
  if (!days || typeof v !== 'string') return v;
  const m = DATE_V.exec(v); if (!m || m[1] === '0000-00-00') return v;
  const d = new Date(m[1] + 'T12:00:00Z'); if (Number.isNaN(d.getTime())) return v;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10) + (m[2] || '');
}

async function insertRows(c, db, table, file, shiftDays = 0) {
  if (!fs.existsSync(file)) return 0;
  const lines = (await fsp.readFile(file, 'utf8')).split('\n').filter(Boolean);
  if (!lines.length) return 0;
  let cols = null; let batch = []; let n = 0;
  const flush = async () => {
    if (!batch.length) return;
    await c.query(`INSERT INTO \`${db}\`.\`${table}\` (${cols.map((x) => `\`${ident(x.toLowerCase())}\``).join(', ')}) VALUES ?`, [batch]);
    n += batch.length; batch = [];
  };
  for (const line of lines) {
    const o = JSON.parse(line);
    if (!cols) cols = Object.keys(o);
    batch.push(cols.map((k) => shiftValue(decVal(o[k] === undefined ? null : o[k]), shiftDays)));
    if (batch.length >= 300) await flush();
  }
  await flush();
  return n;
}

// Substitui TODO o conteúdo da base "target" pelo da empresa idx da cópia
async function loadTenant(c, dir, idx, target, shiftDays = 0) {
  const db = ident(target.db_name);
  const base = path.join(dir, 't', String(idx));
  const schemaDir = path.join(base, 'schema');
  if (!fs.existsSync(schemaDir)) throw new Error('A cópia não tem os dados desta empresa.');
  await c.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    for (const tname of await tableNames(c, db)) await c.query(`DROP TABLE \`${db}\`.\`${tname}\``);
    await c.query(`USE \`${db}\``);
    const tables = (await fsp.readdir(schemaDir)).filter((f) => f.endsWith('.sql')).map((f) => ident(f.slice(0, -4)));
    for (const table of tables) await c.query(safeDDL(await fsp.readFile(path.join(schemaDir, `${table}.sql`), 'utf8'), table));
    for (const table of tables) await insertRows(c, db, table, path.join(base, 'data', `${table}.jsonl`), table === 'schema_migrations' ? 0 : shiftDays);
  } finally {
    await c.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
  }
  // Migrações mais recentes do código (se a cópia vier de uma versão anterior) e privilégios
  await T.closeTenantPool(target.id);
  await T.migrateTenant(target);
  await T.applyGrants(target);
  // Ficheiros
  const dest = path.join(FILES_ROOT, String(Number(target.id)));
  await fsp.rm(dest, { recursive: true, force: true });
  const src = path.join(base, 'files');
  if (fs.existsSync(src)) {
    await fsp.mkdir(dest, { recursive: true, mode: 0o750 });
    for (const f of await fsp.readdir(src)) {
      if (!/^[0-9a-f-]{36}$/.test(f)) continue;
      await fsp.rename(path.join(src, f), path.join(dest, f)).catch(() => fsp.copyFile(path.join(src, f), path.join(dest, f)));
    }
  }
  await destroySessions({ type: 'tenant', tenantId: target.id }).catch(() => {});
}

/**
 * opts: { name, password, adminId,
 *   scope: 'all' | 'company',
 *   source: idx da empresa na cópia (scope company),
 *   target: 'replace' | 'new', targetTenantId, newSlug, newName }
 */
function restoreBackup(opts) {
  const file = opts.file || backupPath(opts.name);
  if (!fs.existsSync(file)) throw Object.assign(new Error('Cópia não encontrada.'), { status: 404 });
  return startJob(opts.jobKind || 'restore', opts.label || opts.name, async () => {
    const dir = path.join(ROOT, `.restore-${crypto.randomUUID()}`);
    await fsp.mkdir(dir, { mode: 0o700 });
    const c = await connect();
    try {
      step('A abrir e verificar a cópia…');
      const { manifest } = await unpack(file, opts.password, dir);
      const done = [];
      const restoreOne = async (src, target) => {
        step(`A restaurar ${src.name}…`);
        const prevStatus = target.status === 'suspended' ? 'suspended' : (src.status === 'suspended' ? 'suspended' : 'active');
        await pool.execute("UPDATE tenants SET status = 'suspended' WHERE id = ?", [target.id]);
        await destroySessions({ type: 'tenant', tenantId: target.id }).catch(() => {});
        await loadTenant(c, dir, src.idx, target, opts.shiftDays ? opts.shiftDays(manifest) : 0);
        await pool.execute('UPDATE tenants SET status = ?, suspended_at = ? WHERE id = ?', [prevStatus, prevStatus === 'suspended' ? new Date() : null, target.id]);
        done.push({ from: src.slug, to: target.slug, name: src.name });
      };
      const newShell = async (src, slug, name) => {
        const err = T.validateSlug(slug);
        if (err) throw Object.assign(new Error(err), { userMessage: `Código "${slug}": ${err}` });
        if (await T.getTenantBySlug(slug)) throw Object.assign(new Error('Código em uso'), { userMessage: `Já existe uma empresa com o código "${slug}".` });
        const t = await T.createTenantShell({ name: name || src.name, slug, nif: src.nif, contactEmail: src.contact_email }, opts.adminId);
        return { ...t, status: 'provisioning' };
      };

      if (opts.scope === 'all') {
        if (manifest.kind !== 'full') throw Object.assign(new Error('x'), { userMessage: 'Esta cópia é só de uma empresa: use "Restaurar empresa".' });
        for (const src of manifest.tenants) {
          const existing = await T.getTenantBySlug(src.slug);
          const target = existing || await newShell(src, src.slug, src.name);
          await restoreOne(src, target);
        }
        // Plataforma: contas do Super Admin e definições (email, chaves das notificações)
        if (manifest.platform) {
          step('A restaurar contas do Super Admin e definições…');
          const pdb = ident(cfg.db.database);
          const pf = (t) => path.join(dir, 'p', `${t}.jsonl`);
          if (fs.existsSync(pf('platform_settings'))) {
            const lines = (await fsp.readFile(pf('platform_settings'), 'utf8')).split('\n').filter(Boolean);
            for (const line of lines) {
              const o = JSON.parse(line);
              await c.query(`INSERT INTO \`${pdb}\`.platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)`, [o.k, settingIn(o.k, decVal(o.v))]);
            }
          }
          if (fs.existsSync(pf('platform_admins'))) {
            const lines = (await fsp.readFile(pf('platform_admins'), 'utf8')).split('\n').filter(Boolean);
            if (lines.length) {
              await c.query('SET FOREIGN_KEY_CHECKS = 0');
              try {
                await c.query(`DELETE FROM \`${pdb}\`.platform_admins`);
                await insertRows(c, pdb, 'platform_admins', pf('platform_admins'));
              } finally { await c.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {}); }
              await destroySessions({ type: 'platform' }).catch(() => {});
            }
          }
          require('./platform').clearCache();
          require('./webpush').resetVapid();
        }
      } else {
        const src = manifest.tenants.find((x) => x.idx === Number(opts.source)) || (manifest.tenants.length === 1 ? manifest.tenants[0] : null);
        if (!src) throw Object.assign(new Error('x'), { userMessage: 'Escolha a empresa da cópia a restaurar.' });
        let target;
        if (opts.target === 'new') target = await newShell(src, T.normalizeSlug(opts.newSlug), String(opts.newName || '').trim().slice(0, 150));
        else {
          target = await T.getTenantById(Number(opts.targetTenantId));
          if (!target || target.status === 'deleted') throw Object.assign(new Error('x'), { userMessage: 'Empresa de destino não encontrada.' });
        }
        await restoreOne(src, target);
      }
      return { restored: done, platform: opts.scope === 'all' && !!manifest.platform };
    } finally {
      await c.end().catch(() => {});
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

// ---------- Espaço ocupado ----------
async function dirSize(dir) {
  let total = 0; let count = 0;
  if (!fs.existsSync(dir)) return { total, count };
  for (const f of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { const s = await dirSize(p); total += s.total; count += s.count; } else if (f.isFile()) { total += (await fsp.stat(p)).size; count++; }
  }
  return { total, count };
}
function diskFree(dir) {
  try { const s = fs.statfsSync(fs.existsSync(dir) ? dir : '/'); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}
async function storage() {
  const c = await connect();
  try {
    const [rows] = await c.query(
      `SELECT TABLE_SCHEMA AS db, SUM(DATA_LENGTH + INDEX_LENGTH) AS bytes, SUM(TABLE_ROWS) AS rows_est
         FROM information_schema.TABLES WHERE TABLE_SCHEMA LIKE 'avcrew\\_%' GROUP BY TABLE_SCHEMA`);
    const byDb = new Map(rows.map((r) => [r.db, { bytes: Number(r.bytes || 0), rows: Number(r.rows_est || 0) }]));
    const [tenants] = await pool.query("SELECT id, slug, name, db_name, status FROM tenants WHERE status <> 'deleted' ORDER BY name");
    const out = [];
    for (const t of tenants) {
      const d = byDb.get(t.db_name) || { bytes: 0, rows: 0 };
      const f = await dirSize(path.join(FILES_ROOT, String(Number(t.id))));
      out.push({ id: t.id, slug: t.slug, name: t.name, status: t.status, dbBytes: d.bytes, rows: d.rows, filesBytes: f.total, files: f.count, total: d.bytes + f.total });
    }
    const platform = byDb.get(cfg.db.database) || { bytes: 0 };
    const backups = await dirSize(ROOT);
    return { tenants: out, platformBytes: platform.bytes, backupsBytes: backups.total, backups: backups.count, disk: diskFree(FILES_ROOT), backupDisk: diskFree(ROOT) };
  } finally { await c.end().catch(() => {}); }
}

module.exports = { createBackup, restoreBackup, listBackups, removeBackup, backupPath, receiveUpload, jobState, storage, readHeader,
  DEMO_FILE: 'demo-modelo.avcrew', _test: { shiftValue, TarWriter, tarExtract, encVal, decVal, safeDDL, deriveKeys, settingIn, settingOut } };
