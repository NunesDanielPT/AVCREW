'use strict';
// Motor genérico de dados: valida e grava os recursos definidos em resources.js.
// Todos os nomes de tabelas/colunas vêm da definição (nunca do pedido) e os valores
// vão sempre por parâmetros (?) → sem SQL injection.
const { RESOURCES } = require('./resources');
const { encrypt, decrypt } = require('./crypto');

const ID_RE = /^[a-z_][a-z0-9_]*$/;
for (const [key, r] of Object.entries(RESOURCES)) {
  const names = [r.table, ...r.fields.map((f) => f.name), ...(r.children || []).flatMap((c) => [c.table, c.fk, ...c.fields.map((f) => f.name)])];
  for (const n of names) if (!ID_RE.test(n)) throw new Error(`Identificador inválido em ${key}: ${n}`);
}

const PAGE_SIZE = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TEL_RE = /^[0-9+()\s.-]{6,25}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const colOf = (f) => (f.encrypted ? `${f.name}_enc` : f.name);

function getResource(key) {
  return Object.prototype.hasOwnProperty.call(RESOURCES, key) ? RESOURCES[key] : null;
}

// ---------- Validação ----------
function cleanValue(f, raw, errors) {
  const label = f.label;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    if (f.type === 'boolean') return 0;
    if (f.required) errors.push(`${label}: obrigatório.`);
    return null;
  }
  switch (f.type) {
    case 'boolean':
      return raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
    case 'decimal': {
      const n = Number(String(raw).replace(',', '.'));
      if (!Number.isFinite(n)) { errors.push(`${label}: número inválido.`); return null; }
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) { errors.push(`${label}: entre ${f.min} e ${f.max}.`); return null; }
      return Math.round(n * 1000) / 1000;
    }
    case 'rating':
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) { errors.push(`${label}: número inválido.`); return null; }
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
        errors.push(`${label}: entre ${f.min} e ${f.max}.`); return null;
      }
      return n;
    }
    case 'file':
    case 'ref': {
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) { errors.push(`${label}: inválido.`); return null; }
      return n;
    }
    case 'date': {
      const s = String(raw).trim();
      const d = new Date(s + 'T00:00:00Z');
      if (!DATE_RE.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
        errors.push(`${label}: data inválida.`); return null;
      }
      return s;
    }
    case 'select': {
      const s = String(raw);
      if (!f.options.some(([v]) => v === s)) { errors.push(`${label}: opção inválida.`); return null; }
      return s;
    }
    default: {
      let s = String(raw).trim();
      if (f.transform === 'upper') s = s.toUpperCase();
      if (f.transform === 'iban') s = s.replace(/\s+/g, '').toUpperCase();
      const max = f.max || (f.type === 'textarea' ? 5000 : 255);
      if (s.length > max) { errors.push(`${label}: máximo ${max} caracteres.`); return null; }
      if (f.type === 'email') { s = s.toLowerCase(); if (!EMAIL_RE.test(s)) { errors.push(`${label}: email inválido.`); return null; } }
      if (f.type === 'tel' && !TEL_RE.test(s)) { errors.push(`${label}: telefone inválido.`); return null; }
      if (f.pattern && !new RegExp(f.pattern).test(s)) { errors.push(`${label}: formato inválido.`); return null; }
      return s;
    }
  }
}

const allowed = (f, level) => !f.minLevel || (level !== undefined && level >= f.minLevel);

async function validate(db, r, body, { partialEncrypted = false, level } = {}) {
  const errors = [];
  const values = {};
  const multi = {};
  for (const f of r.fields) {
    // Campos reservados a perfis superiores: ignorados (em edição mantêm o valor actual)
    if (!allowed(f, level)) continue;
    const raw = body[f.name];
    if (f.type === 'multi') {
      const arr = Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
      multi[f.name] = [...new Set(arr)].slice(0, 100);
      continue;
    }
    // Em edição, um campo cifrado não enviado mantém o valor actual
    if (f.encrypted && partialEncrypted && raw === undefined) continue;
    const v = cleanValue(f, raw === undefined && f.default !== undefined ? f.default : raw, errors);
    values[colOf(f)] = f.encrypted && v !== null ? encrypt(v) : v;
  }

  // Referências e N:N têm de existir
  for (const f of r.fields) {
    if (f.type === 'ref' && values[f.name]) {
      const target = getResource(f.ref);
      const [rows] = await db.execute(`SELECT id FROM \`${target.table}\` WHERE id = ?`, [values[f.name]]);
      if (!rows.length) errors.push(`${f.label}: não encontrado.`);
    }
    if (f.type === 'file' && values[f.name]) {
      const [rows] = await db.execute("SELECT id FROM files WHERE id = ? AND scope = 'record'", [values[f.name]]);
      if (!rows.length) errors.push(`${f.label}: ficheiro não encontrado.`);
    }
    if (f.type === 'multi' && multi[f.name].length) {
      const t = f.through;
      const [rows] = await db.query(`SELECT id FROM \`${t.target}\` WHERE id IN (?)`, [multi[f.name]]);
      if (rows.length !== multi[f.name].length) errors.push(`${f.label}: valor inválido.`);
    }
  }

  const children = {};
  for (const c of r.children || []) {
    const list = Array.isArray(body[c.name]) ? body[c.name].slice(0, c.max || 50) : [];
    children[c.name] = [];
    list.forEach((item, i) => {
      if (!item || typeof item !== 'object') return;
      const isEmpty = (v) => v === undefined || v === null || String(v).trim() === '';
      if (c.fields.filter((f) => f.type !== 'rating' && f.type !== 'boolean').every((f) => isEmpty(item[f.name]))) return; // linha vazia
      const errs = [];
      const row = {};
      for (const f of c.fields) {
        const raw = isEmpty(item[f.name]) && f.default !== undefined ? f.default : item[f.name];
        row[f.name] = cleanValue(f, raw, errs);
      }
      errs.forEach((e) => errors.push(`${c.label} #${i + 1} — ${e}`));
      row.sort_order = i;
      children[c.name].push(row);
    });
  }

  return { errors, values, multi, children };
}

// ---------- Leitura ----------
async function list(db, r, { q = '', page = 1, filters = {}, level } = {}) {
  const cols = ['t.id'];
  for (const f of r.fields) {
    if (!f.list || f.encrypted || !allowed(f, level)) continue;
    if (f.type === 'multi') {
      const t = f.through;
      cols.push(`(SELECT GROUP_CONCAT(x.\`${t.title}\` ORDER BY x.\`${t.title}\` SEPARATOR ', ')
                 FROM \`${t.table}\` j JOIN \`${t.target}\` x ON x.id = j.\`${t.rk}\`
                WHERE j.\`${t.fk}\` = t.id) AS \`${f.name}\``);
    } else if (f.type === 'ref') {
      const target = getResource(f.ref);
      cols.push(`t.\`${f.name}\``);
      cols.push(`(SELECT ${target.titleSql} FROM \`${target.table}\` WHERE id = t.\`${f.name}\`) AS \`${f.name}__label\``);
    } else {
      cols.push(`t.\`${f.name}\``);
    }
  }

  for (const x of r.listExtras || []) cols.push(`${x.sql} AS \`${x.name}\``);

  const like = (v) => `%${String(v).replace(/[\\%_]/g, '\\$&')}%`;
  const where = [];
  const params = [];
  const orderPrefix = [];
  const orderParams = [];
  const sk = r.skillFilter;
  const term = String(q || '').trim().slice(0, 100);
  if (term) {
    const sf = r.fields.filter((f) => f.search && !f.encrypted);
    const ors = sf.map((f) => `t.\`${f.name}\` LIKE ?`);
    sf.forEach(() => params.push(like(term)));
    if (sk) {
      ors.push(`EXISTS (SELECT 1 FROM \`${sk.table}\` s WHERE s.\`${sk.fk}\` = t.id AND s.\`${sk.text}\` LIKE ?)`);
      params.push(like(term));
    }
    where.push('(' + ors.join(' OR ') + ')');
  }
  // Pesquisa por capacidade (+ nível mínimo); ordena pelos mais qualificados
  if (sk && (filters.skill || filters.skill_min)) {
    const text = String(filters.skill || '').trim().slice(0, 80);
    const min = Math.max(0, Math.min(5, parseInt(filters.skill_min, 10) || 0));
    const cond = `s.\`${sk.fk}\` = t.id${text ? ` AND s.\`${sk.text}\` LIKE ?` : ''} AND s.\`${sk.num}\` >= ?`;
    where.push(`EXISTS (SELECT 1 FROM \`${sk.table}\` s WHERE ${cond})`);
    if (text) params.push(like(text));
    params.push(min);
    orderPrefix.push(`(SELECT MAX(s.\`${sk.num}\`) FROM \`${sk.table}\` s WHERE ${cond}) DESC`);
    if (text) orderParams.push(like(text));
    orderParams.push(min);
  }
  for (const f of r.fields) {
    if (!f.filter || filters[f.name] === undefined || filters[f.name] === '') continue;
    const v = filters[f.name];
    if (f.type === 'select' && f.options.some(([o]) => o === v)) { where.push(`t.\`${f.name}\` = ?`); params.push(v); }
    if (f.type === 'boolean') { where.push(`t.\`${f.name}\` = ?`); params.push(v === '1' ? 1 : 0); }
    if (f.type === 'multi' && /^\d+$/.test(v)) {
      const t = f.through;
      where.push(`EXISTS (SELECT 1 FROM \`${t.table}\` j WHERE j.\`${t.fk}\` = t.id AND j.\`${t.rk}\` = ?)`);
      params.push(Number(v));
    }
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const p = Math.max(1, Math.min(10000, parseInt(page, 10) || 1));

  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM \`${r.table}\` t ${whereSql}`, params);
  const orderSql = [...orderPrefix, ...r.order.split(',').map((c) => `t.\`${c.trim()}\``)].join(', ');
  const [rows] = await db.query(
    `SELECT ${cols.join(', ')} FROM \`${r.table}\` t ${whereSql} ORDER BY ${orderSql}
     LIMIT ${PAGE_SIZE} OFFSET ${(p - 1) * PAGE_SIZE}`, [...params, ...orderParams]);
  return { rows, total, page: p, pageSize: PAGE_SIZE };
}

async function get(db, r, id, level) {
  const [rows] = await db.execute(`SELECT * FROM \`${r.table}\` WHERE id = ?`, [id]);
  const row = rows[0];
  if (!row) return null;
  const out = { id: row.id, created_at: row.created_at, updated_at: row.updated_at };
  if (row.user_id !== undefined) out.user_id = row.user_id;
  const [[t]] = await db.execute(`SELECT ${r.titleSql} AS t FROM \`${r.table}\` WHERE id = ?`, [id]);
  out._title = t ? t.t : '';
  for (const f of r.fields) {
    if (!allowed(f, level)) continue;
    if (f.type === 'decimal') { out[f.name] = row[f.name] === null ? null : Number(row[f.name]); continue; }
    if (f.type === 'multi') {
      const t = f.through;
      const [m] = await db.execute(`SELECT \`${t.rk}\` AS id FROM \`${t.table}\` WHERE \`${t.fk}\` = ?`, [id]);
      out[f.name] = m.map((x) => x.id);
    } else if (f.encrypted) {
      const enc = row[colOf(f)];
      try { out[f.name] = enc ? decrypt(enc) : null; } catch { out[f.name] = null; }
    } else if (f.type === 'file') {
      out[f.name] = row[f.name];
      if (row[f.name]) {
        const [[fm]] = await db.execute('SELECT id, original_name, size, ext FROM files WHERE id = ?', [row[f.name]]);
        out[`${f.name}__file`] = fm || null;
      }
    } else if (f.type === 'date' && row[f.name] instanceof Date) {
      out[f.name] = row[f.name].toISOString().slice(0, 10);
    } else {
      out[f.name] = row[f.name];
    }
  }
  for (const c of r.children || []) {
    const [kids] = await db.execute(
      `SELECT ${c.fields.map((f) => `\`${f.name}\``).join(', ')} FROM \`${c.table}\` WHERE \`${c.fk}\` = ? ORDER BY sort_order, id`, [id]);
    out[c.name] = kids;
  }
  return out;
}

// Eventos ligados a um registo (cliente, local, viatura ou pessoa)
const RELATED = {
  clients: 'SELECT e.id, e.code, e.title, e.status, DATE_FORMAT(e.start_at, \'%Y-%m-%dT%H:%i\') AS start_at, NULL AS detail FROM events e WHERE e.client_id = ?',
  locations: 'SELECT e.id, e.code, e.title, e.status, DATE_FORMAT(e.start_at, \'%Y-%m-%dT%H:%i\') AS start_at, NULL AS detail FROM events e WHERE e.location_id = ?',
  vehicles: `SELECT e.id, e.code, e.title, e.status, DATE_FORMAT(e.start_at, '%Y-%m-%dT%H:%i') AS start_at,
               (SELECT CONCAT('Motorista: ', p.first_name, ' ', p.last_name) FROM people p WHERE p.id = ev.driver_person_id) AS detail
               FROM event_vehicles ev JOIN events e ON e.id = ev.event_id WHERE ev.vehicle_id = ?`,
  people: `SELECT e.id, e.code, e.title, e.status, DATE_FORMAT(MIN(s.start_at), '%Y-%m-%dT%H:%i') AS start_at,
             GROUP_CONCAT(DISTINCT a.status ORDER BY a.status SEPARATOR ', ') AS detail
             FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
            WHERE a.person_id = ? AND a.status <> 'cancelado' GROUP BY e.id`,
};
async function related(db, key, id) {
  if (!Object.prototype.hasOwnProperty.call(RELATED, key)) return null;
  const [rows] = await db.execute(`SELECT * FROM (${RELATED[key]}) x ORDER BY x.start_at DESC LIMIT 30`, [id]);
  const out = { events: rows };
  if (key === 'people') {
    [out.certificates] = await db.execute(
      `SELECT id, kind, name, DATE_FORMAT(expires_at, '%Y-%m-%d') AS expires_at, file_id FROM certificates
        WHERE person_id = ? AND is_active = 1 ORDER BY expires_at IS NULL, expires_at`, [id]);
    [out.equipment] = await db.execute(
      "SELECT id, name, serial, category, status, DATE_FORMAT(assigned_at, '%Y-%m-%d') AS assigned_at FROM equipment WHERE person_id = ? AND is_active = 1 ORDER BY name", [id]);
    [out.absences] = await db.execute(
      `SELECT id, kind, status, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
         FROM absences WHERE person_id = ? AND status IN ('pedido','aprovado') AND end_date >= DATE_SUB(UTC_DATE(), INTERVAL 30 DAY)
        ORDER BY start_date LIMIT 20`, [id]);
  }
  return out;
}

async function options(db, r) {
  const [rows] = await db.query(
    `SELECT id, ${r.titleSql} AS label FROM \`${r.table}\` WHERE is_active = 1 ORDER BY ${r.order.split(',').map((c) => `\`${c.trim()}\``).join(', ')} LIMIT 2000`);
  return rows;
}

// ---------- Escrita (numa transacção) ----------
async function writeRelations(conn, r, id, { multi, children }) {
  for (const f of r.fields.filter((x) => x.type === 'multi')) {
    const t = f.through;
    await conn.execute(`DELETE FROM \`${t.table}\` WHERE \`${t.fk}\` = ?`, [id]);
    for (const rid of multi[f.name]) {
      await conn.execute(`INSERT INTO \`${t.table}\` (\`${t.fk}\`, \`${t.rk}\`) VALUES (?, ?)`, [id, rid]);
    }
  }
  for (const c of r.children || []) {
    await conn.execute(`DELETE FROM \`${c.table}\` WHERE \`${c.fk}\` = ?`, [id]);
    for (const row of children[c.name]) {
      const cols = [c.fk, ...c.fields.map((f) => f.name), 'sort_order'];
      await conn.execute(
        `INSERT INTO \`${c.table}\` (${cols.map((x) => `\`${x}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        [id, ...c.fields.map((f) => row[f.name]), row.sort_order]);
    }
  }
}

async function inTransaction(db, fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function create(db, r, data, userId) {
  return inTransaction(db, async (conn) => {
    const cols = Object.keys(data.values);
    const [res] = await conn.execute(
      `INSERT INTO \`${r.table}\` (${[...cols, 'created_by'].map((c) => `\`${c}\``).join(', ')})
       VALUES (${[...cols, 'created_by'].map(() => '?').join(', ')})`,
      [...cols.map((c) => data.values[c]), userId]);
    await writeRelations(conn, r, res.insertId, data);
    return res.insertId;
  });
}

async function update(db, r, id, data) {
  return inTransaction(db, async (conn) => {
    const cols = Object.keys(data.values);
    if (cols.length) {
      await conn.execute(
        `UPDATE \`${r.table}\` SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`,
        [...cols.map((c) => data.values[c]), id]);
    }
    await writeRelations(conn, r, id, data);
  });
}

async function remove(db, r, id) {
  const [res] = await db.execute(`DELETE FROM \`${r.table}\` WHERE id = ?`, [id]);
  return res.affectedRows > 0;
}

// Metadados para o frontend gerar listas e formulários
function publicMeta(r, level) {
  const strip = (f) => {
    const { through, pattern, transform, ...rest } = f;
    return rest;
  };
  return {
    label: r.label, singular: r.singular,
    listExtras: (r.listExtras || []).map(({ name, label, hidden }) => ({ name, label, hidden: !!hidden })),
    skillFilter: !!r.skillFilter,
    fields: r.fields.filter((f) => allowed(f, level)).map(strip),
    children: (r.children || []).map((c) => ({ name: c.name, label: c.label, fields: c.fields.map(strip) })),
  };
}

// Sugestões para campos de texto (ex.: capacidades já usadas na empresa)
const SUGGEST = { skills: 'SELECT skill AS v, COUNT(*) AS n FROM person_skills GROUP BY skill ORDER BY n DESC, skill LIMIT 300' };
async function suggest(db, name) {
  if (!Object.prototype.hasOwnProperty.call(SUGGEST, name)) return null;
  const [rows] = await db.query(SUGGEST[name]);
  return rows.map((r) => r.v);
}

module.exports = { related, suggest, RESOURCES, getResource, validate, list, get, options, create, update, remove, publicMeta };
