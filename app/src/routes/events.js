'use strict';
// Eventos, serviços, escalas e viaturas (por empresa)
const express = require('express');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');

const router = express.Router();
router.use(requireTenantAuth);

const MANAGE = 50;   // Header, Moderação, Admin
const DELETE = 60;   // Moderação, Admin
const STATUSES = [['proposta', 'Proposta'], ['confirmado', 'Confirmado'], ['concluido', 'Concluído'], ['cancelado', 'Cancelado']];
const KINDS = [['montagem', 'Montagem'], ['ensaio', 'Ensaio'], ['evento', 'Evento'], ['desmontagem', 'Desmontagem'], ['transporte', 'Transporte'], ['outro', 'Outro']];
const A_STATUSES = [['solicitado', 'Solicitado'], ['marcado', 'Marcado'], ['rejeitado', 'Rejeitado'], ['cancelado', 'Cancelado']];
const DT = (col) => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i')`;
const ABS_LABEL_SQL = "CASE ab.kind WHEN 'ferias' THEN 'Férias' WHEN 'folga' THEN 'Folga' WHEN 'baixa' THEN 'Baixa médica' WHEN 'formacao' THEN 'Formação' WHEN 'indisponivel' THEN 'Indisponível' ELSE 'Ausência' END";
const DT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const canManage = (req) => req.user.role_level >= MANAGE;
const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });
const forbid = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
const notFound = (res, what = 'Registo') => res.status(404).json({ error: 'NOT_FOUND', message: `${what} não encontrado.` });
const label = (list, v) => (list.find(([k]) => k === v) || [, v])[1];
const fmtPt = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}` : '');

function parseDT(v) {
  const m = DT_RE.exec(String(v || '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || +m[4] > 23 || +m[5] > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`;
}
const optId = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : NaN;
};
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pid = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

async function exists(db, table, id, extra = '') {
  const [r] = await db.execute(`SELECT id FROM \`${table}\` WHERE id = ? ${extra}`, [id]);
  return r.length > 0;
}

const audit = (req, action, details) =>
  tenantAudit(req.tpool, req, action, { userId: req.user.id, username: req.user.username, details });

// Notificações (plataforma + email) — ver notify.js
const { notifyUsers } = require('../notify');
const notify = (req, userIds, n, exceptUserId) => notifyUsers(req, userIds, n, exceptUserId);

async function myPersonId(req) {
  const [[p]] = await req.tpool.execute('SELECT id FROM people WHERE user_id = ?', [req.user.id]);
  return p ? p.id : null;
}

// =============== METADADOS ===============
router.get('/events-meta', ah(async (req, res) => {
  const [departments] = await req.tpool.query('SELECT id, name FROM departments WHERE is_active = 1 ORDER BY id');
  let managers = [];
  let eventTypes = [];
  if (canManage(req)) {
    [managers] = await req.tpool.query(
      `SELECT u.id, u.full_name AS name FROM users u JOIN roles r ON r.id = u.role_id
        WHERE u.is_active = 1 AND r.level >= ? ORDER BY u.full_name`, [MANAGE]);
    const [t] = await req.tpool.query('SELECT DISTINCT event_type AS v FROM events WHERE event_type IS NOT NULL ORDER BY v LIMIT 200');
    eventTypes = t.map((x) => x.v);
  }
  res.json({ statuses: STATUSES, kinds: KINDS, assignmentStatuses: A_STATUSES, departments, managers, eventTypes, canManage: canManage(req), canDelete: req.user.role_level >= DELETE });
}));

// =============== EVENTOS ===============
async function validateEvent(req, b) {
  const errs = [];
  const v = {
    title: str(b.title, 200),
    status: STATUSES.some(([k]) => k === b.status) ? b.status : null,
    event_type: str(b.event_type, 60) || null,
    client_id: optId(b.client_id),
    location_id: optId(b.location_id),
    // Local escrito à mão (quando não está na lista de locais da empresa)
    place_name: optId(b.location_id) ? null : (str(b.place_name, 150) || null),
    place_address: optId(b.location_id) ? null : (str(b.place_address, 255) || null),
    place_gps: optId(b.location_id) ? null : (str(b.place_gps, 300) || null),
    planner_id: optId(b.planner_id),
    manager_id: optId(b.manager_id),
    start_at: parseDT(b.start_at),
    end_at: parseDT(b.end_at),
    notes: str(b.notes, 5000) || null,
  };
  if (v.title.length < 2) errs.push('Indique o nome do evento.');
  if (!v.status) errs.push('Estado inválido.');
  if (!v.start_at) errs.push('Início inválido.');
  if (!v.end_at) errs.push('Fim inválido.');
  if (v.start_at && v.end_at && v.end_at < v.start_at) errs.push('O fim tem de ser depois do início.');
  for (const [k, table, name] of [['client_id', 'clients', 'Cliente'], ['location_id', 'locations', 'Local'], ['planner_id', 'users', 'Planeador'], ['manager_id', 'users', 'Gestor de projeto']]) {
    if (Number.isNaN(v[k])) errs.push(`${name} inválido.`);
    else if (v[k] && !(await exists(req.tpool, table, v[k]))) errs.push(`${name} não encontrado.`);
  }
  return { errs, v };
}

router.get('/events', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const where = [];
  const params = [];
  const q = str(req.query.q, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    where.push('(e.title LIKE ? OR e.code LIKE ? OR e.event_type LIKE ? OR c.name LIKE ? OR l.name LIKE ? OR e.place_name LIKE ?)');
    params.push(like, like, like, like, like, like);
  }
  if (STATUSES.some(([k]) => k === req.query.status)) { where.push('e.status = ?'); params.push(req.query.status); }
  const today = DATE_RE.test(req.query.today || '') ? req.query.today : new Date().toISOString().slice(0, 10);
  const scope = req.query.scope || 'upcoming';
  if (scope === 'upcoming') { where.push('e.end_at >= ?'); params.push(`${today} 00:00:00`); }
  if (scope === 'past') { where.push('e.end_at < ?'); params.push(`${today} 00:00:00`); }
  if (DATE_RE.test(req.query.from || '') && DATE_RE.test(req.query.to || '')) {
    where.push('e.start_at <= ? AND e.end_at >= ?'); params.push(`${req.query.to} 23:59:59`, `${req.query.from} 00:00:00`);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const [[{ total }]] = await req.tpool.query(
    `SELECT COUNT(*) AS total FROM events e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN locations l ON l.id = e.location_id ${whereSql}`, params);
  const [rows] = await req.tpool.query(
    `SELECT e.id, e.code, e.title, e.status, e.event_type, ${DT('e.start_at')} AS start_at, ${DT('e.end_at')} AS end_at,
            c.name AS client, COALESCE(l.name, e.place_name) AS location, l.city AS city,
            (SELECT COALESCE(SUM(s.needed), 0) FROM services s WHERE s.event_id = e.id) AS needed,
            (SELECT COUNT(*) FROM assignments a JOIN services s ON s.id = a.service_id WHERE s.event_id = e.id AND a.status = 'marcado') AS confirmed,
            (SELECT COUNT(*) FROM assignments a JOIN services s ON s.id = a.service_id WHERE s.event_id = e.id AND a.status = 'solicitado') AS pending
       FROM events e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN locations l ON l.id = e.location_id
       ${whereSql}
      ORDER BY e.start_at ${scope === 'past' ? 'DESC' : 'ASC'} LIMIT 50 OFFSET ${(page - 1) * 50}`, params);
  res.json({ rows, total, page, pageSize: 50 });
}));

router.get('/events/:id', ah(async (req, res) => {
  const id = pid(req.params.id); if (!id) return notFound(res, 'Evento');
  const [[ev]] = await req.tpool.execute(
    `SELECT e.id, e.code, e.title, e.status, e.event_type, e.client_id, e.location_id, e.planner_id, e.manager_id, e.notes,
            ${DT('e.start_at')} AS start_at, ${DT('e.end_at')} AS end_at, e.created_at, e.updated_at,
            c.name AS client, c.phone AS client_phone, c.email AS client_email,
            e.place_name, e.place_address, e.place_gps, l.gps AS location_gps, l.postal_code AS location_postal,
            l.name AS location, l.address AS location_address, l.city AS location_city, l.access_info, l.contact_name AS location_contact, l.contact_phone AS location_phone,
            pu.full_name AS planner, mu.full_name AS manager
       FROM events e
       LEFT JOIN clients c ON c.id = e.client_id
       LEFT JOIN locations l ON l.id = e.location_id
       LEFT JOIN users pu ON pu.id = e.planner_id
       LEFT JOIN users mu ON mu.id = e.manager_id
      WHERE e.id = ?`, [id]);
  if (!ev) return notFound(res, 'Evento');

  const manager = canManage(req);
  let me = null;
  if (!manager) {
    me = await myPersonId(req);
    const [mine] = me ? await req.tpool.execute(
      `SELECT a.id FROM assignments a JOIN services s ON s.id = a.service_id
        WHERE s.event_id = ? AND a.person_id = ? AND a.status IN ('solicitado','marcado')`, [id, me]) : [[]];
    if (!mine.length) return forbid(res);
  }

  const [services] = await req.tpool.execute(
    `SELECT s.id, s.parent_id, s.kind, s.title, s.department_id, d.name AS department, s.needed, s.notes,
            ${DT('s.start_at')} AS start_at, ${DT('s.end_at')} AS end_at
       FROM services s LEFT JOIN departments d ON d.id = s.department_id
      WHERE s.event_id = ? ORDER BY s.start_at, s.id`, [id]);
  const [assignments] = await req.tpool.execute(
    `SELECT a.id, a.service_id, a.person_id, a.status, a.role, a.notes, a.response_note, a.responded_at,
            CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type AS person_type, (SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = p.id) AS photo_v,
            ${manager ? 'p.phone' : 'NULL'} AS phone
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN people p ON p.id = a.person_id
      WHERE s.event_id = ? ${manager ? '' : "AND a.status IN ('solicitado','marcado')"}
      ORDER BY p.last_name, p.first_name`, [id]);
  const [vehicles] = await req.tpool.execute(
    `SELECT ev.id, ev.vehicle_id, ev.driver_person_id, ev.notes, v.name, v.plate, v.kind,
            CONCAT_WS(' ', p.first_name, p.last_name) AS driver
       FROM event_vehicles ev JOIN vehicles v ON v.id = ev.vehicle_id LEFT JOIN people p ON p.id = ev.driver_person_id
      WHERE ev.event_id = ? ORDER BY v.name`, [id]);

  if (!manager) { delete ev.notes; delete ev.client_phone; delete ev.client_email; }
  res.json({ event: ev, services, assignments, vehicles, canEdit: manager, canDelete: req.user.role_level >= DELETE, myPersonId: me });
}));

async function nextCode(conn, startAt) {
  const year = startAt.slice(0, 4);
  const [[last]] = await conn.execute(
    "SELECT code FROM events WHERE code LIKE ? ORDER BY code DESC LIMIT 1 FOR UPDATE", [`EV-${year}-%`]);
  const n = last ? parseInt(last.code.split('-')[2], 10) + 1 : 1;
  return `EV-${year}-${String(n).padStart(4, '0')}`;
}

router.post('/events', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const { errs, v } = await validateEvent(req, req.body || {});
  if (errs.length) return bad(res, errs.join(' '));
  for (let attempt = 0; attempt < 3; attempt++) {
    const conn = await req.tpool.getConnection();
    try {
      await conn.beginTransaction();
      const code = await nextCode(conn, v.start_at);
      const cols = Object.keys(v);
      const [r] = await conn.execute(
        `INSERT INTO events (code, ${cols.join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`,
        [code, ...cols.map((c) => v[c]), req.user.id]);
      await conn.commit();
      await audit(req, 'EVENT_CREATED', { id: r.insertId, code });
      return res.status(201).json({ ok: true, id: r.insertId, code });
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err;
    } finally { conn.release(); }
  }
}));

router.put('/events/:id', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const id = pid(req.params.id); if (!id) return notFound(res, 'Evento');
  const [[old]] = await req.tpool.execute('SELECT id, code, title, status FROM events WHERE id = ?', [id]);
  if (!old) return notFound(res, 'Evento');
  const { errs, v } = await validateEvent(req, req.body || {});
  if (errs.length) return bad(res, errs.join(' '));
  const [[out]] = await req.tpool.execute(
    'SELECT COUNT(*) AS n FROM services WHERE event_id = ? AND (start_at < ? OR end_at > ?)', [id, v.start_at, v.end_at]);
  if (out.n) {
    return bad(res, `Há ${out.n} serviço(s) fora das novas datas do evento. Ajuste ou apague esses serviços primeiro, ou escolha datas que os incluam.`);
  }
  const cols = Object.keys(v);
  await req.tpool.execute(`UPDATE events SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => v[c]), id]);
  await audit(req, 'EVENT_UPDATED', { id });

  if (old.status !== 'cancelado' && v.status === 'cancelado') {
    const [users] = await req.tpool.execute(
      `SELECT DISTINCT p.user_id FROM assignments a JOIN services s ON s.id = a.service_id JOIN people p ON p.id = a.person_id
        WHERE s.event_id = ? AND a.status IN ('solicitado','marcado') AND p.user_id IS NOT NULL`, [id]);
    await notify(req, users.map((u) => u.user_id), {
      kind: 'event_cancelled', key: `event:${id}:cancelled`,
      title: `Evento cancelado: ${old.code} · ${v.title}`, body: 'Este evento foi cancelado.', link: `#/eventos/${id}`,
    }, req.user.id);
  }
  res.json({ ok: true });
}));

router.delete('/events/:id', ah(async (req, res) => {
  if (req.user.role_level < DELETE) return forbid(res);
  const id = pid(req.params.id); if (!id) return notFound(res, 'Evento');
  const [r] = await req.tpool.execute('DELETE FROM events WHERE id = ?', [id]);
  if (!r.affectedRows) return notFound(res, 'Evento');
  await audit(req, 'EVENT_DELETED', { id });
  res.json({ ok: true });
}));

// =============== SERVIÇOS ===============
async function validateService(req, eventId, b, selfId = null) {
  const errs = [];
  const v = {
    kind: KINDS.some(([k]) => k === b.kind) ? b.kind : null,
    title: str(b.title, 150) || null,
    department_id: optId(b.department_id),
    parent_id: optId(b.parent_id),
    start_at: parseDT(b.start_at),
    end_at: parseDT(b.end_at),
    needed: Number.isInteger(Number(b.needed)) ? Number(b.needed) : NaN,
    notes: str(b.notes, 5000) || null,
  };
  if (!v.kind) errs.push('Tipo de serviço inválido.');
  if (!v.start_at || !v.end_at) errs.push('Indique início e fim.');
  else if (v.end_at < v.start_at) errs.push('O fim tem de ser depois do início.');
  else {
    // Os serviços têm de ficar dentro das datas do evento
    const [[ev]] = await req.tpool.execute(
      "SELECT DATE_FORMAT(start_at, '%Y-%m-%d %H:%i:00') AS s, DATE_FORMAT(end_at, '%Y-%m-%d %H:%i:00') AS e FROM events WHERE id = ?", [eventId]);
    if (ev && (v.start_at < ev.s || v.end_at > ev.e)) {
      const f = (x) => `${x.slice(8, 10)}/${x.slice(5, 7)} ${x.slice(11, 16)}`;
      errs.push(`As datas do serviço têm de estar dentro das datas do evento (${f(ev.s)} a ${f(ev.e)}). Se precisar de mais dias, altere primeiro as datas do evento.`);
    }
  }
  if (Number.isNaN(v.needed) || v.needed < 0 || v.needed > 500) errs.push('N.º de pessoas: entre 0 e 500.');
  if (Number.isNaN(v.department_id)) errs.push('Departamento inválido.');
  else if (v.department_id && !(await exists(req.tpool, 'departments', v.department_id))) errs.push('Departamento não encontrado.');
  if (Number.isNaN(v.parent_id)) errs.push('Serviço principal inválido.');
  else if (v.parent_id) {
    if (v.parent_id === selfId) errs.push('Um serviço não pode ser subserviço de si próprio.');
    const [[p]] = await req.tpool.execute('SELECT id, event_id, parent_id FROM services WHERE id = ?', [v.parent_id]);
    if (!p || p.event_id !== eventId) errs.push('Serviço principal não pertence a este evento.');
    else if (p.parent_id) errs.push('Só é possível um nível de subserviços.');
  }
  return { errs, v };
}

router.post('/events/:id/services', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const eventId = pid(req.params.id);
  if (!eventId || !(await exists(req.tpool, 'events', eventId))) return notFound(res, 'Evento');
  const { errs, v } = await validateService(req, eventId, req.body || {});
  if (errs.length) return bad(res, errs.join(' '));
  const cols = Object.keys(v);
  const [r] = await req.tpool.execute(
    `INSERT INTO services (event_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`, [eventId, ...cols.map((c) => v[c])]);
  await audit(req, 'SERVICE_CREATED', { id: r.insertId, eventId });
  res.status(201).json({ ok: true, id: r.insertId });
}));

router.put('/services/:id', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[s]] = id ? await req.tpool.execute('SELECT id, event_id FROM services WHERE id = ?', [id]) : [[]];
  if (!s) return notFound(res, 'Serviço');
  const { errs, v } = await validateService(req, s.event_id, req.body || {}, id);
  if (errs.length) return bad(res, errs.join(' '));
  if (v.parent_id) {
    const [[kids]] = await req.tpool.execute('SELECT COUNT(*) AS n FROM services WHERE parent_id = ?', [id]);
    if (kids.n) return bad(res, 'Este serviço tem subserviços; não pode passar a subserviço.');
  }
  const cols = Object.keys(v);
  await req.tpool.execute(`UPDATE services SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => v[c]), id]);
  await audit(req, 'SERVICE_UPDATED', { id });
  res.json({ ok: true });
}));

router.delete('/services/:id', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const id = pid(req.params.id); if (!id) return notFound(res, 'Serviço');
  const [r] = await req.tpool.execute('DELETE FROM services WHERE id = ?', [id]);
  if (!r.affectedRows) return notFound(res, 'Serviço');
  await audit(req, 'SERVICE_DELETED', { id });
  res.json({ ok: true });
}));

// =============== CANDIDATOS (quem chamar) ===============
router.get('/services/:id/candidates', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[s]] = id ? await req.tpool.execute(
    'SELECT id, department_id, start_at, end_at FROM services WHERE id = ?', [id]) : [[]];
  if (!s) return notFound(res, 'Serviço');

  const skill = str(req.query.skill, 80);
  const min = Math.max(0, Math.min(5, parseInt(req.query.min, 10) || 0));
  const q = str(req.query.q, 100);
  const esc = (t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`;
  const dept = s.department_id || 0;

  const where = ['p.is_active = 1'];
  const wp = [];
  if (q) { where.push("(CONCAT_WS(' ', p.first_name, p.last_name) LIKE ? OR p.company_name LIKE ?)"); wp.push(esc(q), esc(q)); }
  if (['funcionario', 'freelancer', 'prestador'].includes(req.query.type)) { where.push('p.type = ?'); wp.push(req.query.type); }
  if (req.query.onlyDept === '1' && dept) { where.push('EXISTS (SELECT 1 FROM person_departments pd WHERE pd.person_id = p.id AND pd.department_id = ?)'); wp.push(dept); }
  if (skill || min) {
    where.push(`EXISTS (SELECT 1 FROM person_skills k WHERE k.person_id = p.id${skill ? ' AND k.skill LIKE ?' : ''} AND k.rating >= ?)`);
    if (skill) wp.push(esc(skill));
    wp.push(min);
  }
  if (req.query.free === '1') {
    where.push(`NOT EXISTS (SELECT 1 FROM assignments a2 JOIN services s2 ON s2.id = a2.service_id
                 WHERE a2.person_id = p.id AND a2.status IN ('solicitado','marcado') AND s2.id <> ? AND s2.start_at < ? AND s2.end_at > ?)`);
    wp.push(s.id, s.end_at, s.start_at);
    where.push(`NOT EXISTS (SELECT 1 FROM absences ab2 WHERE ab2.person_id = p.id AND ab2.status = 'aprovado'
                 AND ab2.start_date <= DATE(?) AND ab2.end_date >= DATE(?))`);
    wp.push(s.end_at, s.start_at);
  }

  const [rows] = await req.tpool.query(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type, p.phone, p.user_id IS NOT NULL AS has_account, (SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = p.id) AS photo_v,
            (SELECT GROUP_CONCAT(d.name ORDER BY d.name SEPARATOR ', ') FROM person_departments pd JOIN departments d ON d.id = pd.department_id WHERE pd.person_id = p.id) AS departments,
            EXISTS (SELECT 1 FROM person_departments pd WHERE pd.person_id = p.id AND pd.department_id = ?) AS in_dept,
            (SELECT GROUP_CONCAT(CONCAT(k.skill, ' ', REPEAT('★', k.rating)) ORDER BY k.rating DESC, k.skill SEPARATOR ' · ') FROM person_skills k WHERE k.person_id = p.id) AS skills,
            (SELECT MAX(k.rating) FROM person_skills k WHERE k.person_id = p.id${skill ? ' AND k.skill LIKE ?' : ''}) AS best,
            (SELECT GROUP_CONCAT(CONCAT(e2.code, ' ', e2.title, ' (', DATE_FORMAT(s2.start_at, '%d/%m %H:%i'), ')') SEPARATOR ' | ')
               FROM assignments a2 JOIN services s2 ON s2.id = a2.service_id JOIN events e2 ON e2.id = s2.event_id
              WHERE a2.person_id = p.id AND a2.status IN ('solicitado','marcado') AND s2.id <> ? AND s2.start_at < ? AND s2.end_at > ?) AS conflicts,
            (SELECT a3.status FROM assignments a3 WHERE a3.service_id = ? AND a3.person_id = p.id) AS current_status,
            (SELECT GROUP_CONCAT(CONCAT(${ABS_LABEL_SQL}, IF(ab.status = 'pedido', ' (pedido por aprovar)', ''), ' de ', DATE_FORMAT(ab.start_date, '%d/%m'), ' a ', DATE_FORMAT(ab.end_date, '%d/%m')) SEPARATOR ', ')
               FROM absences ab WHERE ab.person_id = p.id AND ab.status IN ('aprovado','pedido')
                AND ab.start_date <= DATE(?) AND ab.end_date >= DATE(?)) AS absent,
            EXISTS (SELECT 1 FROM absences ab3 WHERE ab3.person_id = p.id AND ab3.status = 'aprovado'
                AND ab3.start_date <= DATE(?) AND ab3.end_date >= DATE(?)) AS absent_blocked
       FROM people p
      WHERE ${where.join(' AND ')}
      ORDER BY absent_blocked, absent IS NOT NULL, in_dept DESC, best IS NULL, best DESC, conflicts IS NOT NULL, p.last_name, p.first_name
      LIMIT 200`,
    [dept, ...(skill ? [esc(skill)] : []), s.id, s.end_at, s.start_at, s.id, s.end_at, s.start_at, s.end_at, s.start_at, ...wp]);
  res.json({ people: rows });
}));

// =============== ESCALAS ===============
async function serviceContext(db, serviceId) {
  const [[c]] = await db.execute(
    `SELECT s.id, s.kind, s.title, ${DT('s.start_at')} AS start_at, e.id AS event_id, e.code, e.title AS event_title,
            e.planner_id, e.manager_id, e.created_by
       FROM services s JOIN events e ON e.id = s.event_id WHERE s.id = ?`, [serviceId]);
  return c || null;
}
const serviceLabel = (c) => `${c.code} · ${c.event_title} — ${c.title || label(KINDS, c.kind)} ${fmtPt(c.start_at)}`;

router.post('/services/:id/assignments', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const id = pid(req.params.id);
  const ctx = id ? await serviceContext(req.tpool, id) : null;
  if (!ctx) return notFound(res, 'Serviço');
  const b = req.body || {};
  const ids = [...new Set((Array.isArray(b.personIds) ? b.personIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50);
  const status = ['solicitado', 'marcado'].includes(b.status) ? b.status : 'solicitado';
  const role = str(b.role, 80) || null;
  if (!ids.length) return bad(res, 'Escolha pelo menos uma pessoa.');
  const [found] = await req.tpool.query('SELECT id, user_id FROM people WHERE id IN (?) AND is_active = 1', [ids]);
  if (found.length !== ids.length) return bad(res, 'Pessoa inválida ou inactiva.');
  // Quem tem ausência aprovada nesse período não pode ser escalado
  const [away] = await req.tpool.query(
    `SELECT CONCAT_WS(' ', p.first_name, p.last_name) AS name, ${ABS_LABEL_SQL} AS kind,
            DATE_FORMAT(ab.start_date, '%d/%m') AS f, DATE_FORMAT(ab.end_date, '%d/%m') AS t
       FROM absences ab JOIN people p ON p.id = ab.person_id JOIN services s ON s.id = ?
      WHERE ab.person_id IN (?) AND ab.status = 'aprovado' AND ab.start_date <= DATE(s.end_at) AND ab.end_date >= DATE(s.start_at)`,
    [id, ids]);
  if (away.length) {
    return bad(res, `Não é possível escalar quem está ausente: ${away.map((a) => `${a.name} (${a.kind} de ${a.f} a ${a.t})`).join('; ')}.`);
  }

  for (const p of found) {
    await req.tpool.execute(
      `INSERT INTO assignments (service_id, person_id, status, role, created_by) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), role = COALESCE(VALUES(role), role), responded_at = NULL, response_note = NULL`,
      [id, p.id, status, role, req.user.id]);
  }
  await audit(req, 'ASSIGNMENTS_ADDED', { serviceId: id, people: ids, status });
  await notify(req, found.map((p) => p.user_id), {
    kind: status === 'solicitado' ? 'assignment_request' : 'assignment_booked',
    key: `service:${id}:${status}`,
    title: status === 'solicitado' ? `Novo pedido de serviço: ${ctx.code}` : `Foi escalado: ${ctx.code}`,
    body: serviceLabel(ctx) + (status === 'solicitado' ? ' — confirme em "Os meus serviços".' : ''),
    link: status === 'solicitado' ? '#/meus-servicos' : `#/eventos/${ctx.event_id}`,
  }, req.user.id);
  res.json({ ok: true });
}));

async function loadAssignment(db, id) {
  const [[a]] = await db.execute(
    `SELECT a.id, a.service_id, a.person_id, a.status, a.created_by, p.user_id, CONCAT_WS(' ', p.first_name, p.last_name) AS name
       FROM assignments a JOIN people p ON p.id = a.person_id WHERE a.id = ?`, [id]);
  return a || null;
}

router.put('/assignments/:id', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const a = pid(req.params.id) ? await loadAssignment(req.tpool, pid(req.params.id)) : null;
  if (!a) return notFound(res, 'Escala');
  const b = req.body || {};
  const sets = []; const params = [];
  if (b.status !== undefined) {
    if (!A_STATUSES.some(([k]) => k === b.status)) return bad(res, 'Estado inválido.');
    sets.push('status = ?'); params.push(b.status);
  }
  if (b.role !== undefined) { sets.push('role = ?'); params.push(str(b.role, 80) || null); }
  if (b.notes !== undefined) { sets.push('notes = ?'); params.push(str(b.notes, 500) || null); }
  if (!sets.length) return res.json({ ok: true });
  await req.tpool.execute(`UPDATE assignments SET ${sets.join(', ')} WHERE id = ?`, [...params, a.id]);
  await audit(req, 'ASSIGNMENT_UPDATED', { id: a.id, status: b.status });

  if (b.status && b.status !== a.status && ['marcado', 'cancelado', 'solicitado'].includes(b.status)) {
    const ctx = await serviceContext(req.tpool, a.service_id);
    const titles = { marcado: `Serviço confirmado: ${ctx.code}`, cancelado: `Serviço cancelado: ${ctx.code}`, solicitado: `Novo pedido de serviço: ${ctx.code}` };
    await notify(req, [a.user_id], {
      kind: `assignment_${b.status}`, key: `assignment:${a.id}:${b.status}`, title: titles[b.status],
      body: serviceLabel(ctx), link: b.status === 'solicitado' ? '#/meus-servicos' : `#/eventos/${ctx.event_id}`,
    }, req.user.id);
  }
  res.json({ ok: true });
}));

router.delete('/assignments/:id', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const a = pid(req.params.id) ? await loadAssignment(req.tpool, pid(req.params.id)) : null;
  if (!a) return notFound(res, 'Escala');
  const ctx = await serviceContext(req.tpool, a.service_id);
  await req.tpool.execute('DELETE FROM assignments WHERE id = ?', [a.id]);
  await audit(req, 'ASSIGNMENT_DELETED', { id: a.id, person: a.person_id });
  if (['solicitado', 'marcado'].includes(a.status)) {
    await notify(req, [a.user_id], {
      kind: 'assignment_removed', key: `assignment:${a.id}:removed`, title: `Removido do serviço: ${ctx.code}`,
      body: serviceLabel(ctx), link: '#/meus-servicos',
    }, req.user.id);
  }
  res.json({ ok: true });
}));

// =============== VIATURAS DO EVENTO ===============
router.post('/events/:id/vehicles', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const eventId = pid(req.params.id);
  const [[ev]] = eventId ? await req.tpool.execute('SELECT id, start_at, end_at FROM events WHERE id = ?', [eventId]) : [[]];
  if (!ev) return notFound(res, 'Evento');
  const b = req.body || {};
  const vehicleId = pid(b.vehicleId);
  const driver = optId(b.driverPersonId);
  if (!vehicleId || !(await exists(req.tpool, 'vehicles', vehicleId))) return bad(res, 'Viatura inválida.');
  if (Number.isNaN(driver) || (driver && !(await exists(req.tpool, 'people', driver)))) return bad(res, 'Motorista inválido.');
  try {
    await req.tpool.execute('INSERT INTO event_vehicles (event_id, vehicle_id, driver_person_id, notes) VALUES (?, ?, ?, ?)',
      [eventId, vehicleId, driver, str(b.notes, 500) || null]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'DUPLICATE', message: 'Essa viatura já está neste evento.' });
    throw err;
  }
  const [conflicts] = await req.tpool.execute(
    `SELECT e.code, e.title FROM event_vehicles ev JOIN events e ON e.id = ev.event_id
      WHERE ev.vehicle_id = ? AND e.id <> ? AND e.status <> 'cancelado' AND e.start_at < ? AND e.end_at > ?`,
    [vehicleId, eventId, ev.end_at, ev.start_at]);
  await audit(req, 'EVENT_VEHICLE_ADDED', { eventId, vehicleId });
  res.json({ ok: true, conflicts });
}));

router.delete('/event-vehicles/:id', ah(async (req, res) => {
  if (!canManage(req)) return forbid(res);
  const id = pid(req.params.id); if (!id) return notFound(res, 'Viatura');
  const [r] = await req.tpool.execute('DELETE FROM event_vehicles WHERE id = ?', [id]);
  if (!r.affectedRows) return notFound(res, 'Viatura');
  await audit(req, 'EVENT_VEHICLE_REMOVED', { id });
  res.json({ ok: true });
}));

// =============== OS MEUS SERVIÇOS ===============
// Histórico de uma pessoa: eventos em que esteve marcada (responsáveis, finanças ou a própria pessoa)
router.get('/people/:id/events', ah(async (req, res) => {
  const id = pid(req.params.id); if (!id) return notFound(res, 'Pessoa');
  const [[p]] = await req.tpool.execute("SELECT id, user_id, CONCAT_WS(' ', first_name, last_name) AS name, type FROM people WHERE id = ?", [id]);
  if (!p) return notFound(res, 'Pessoa');
  if (!canManage(req) && !req.user.finance && p.user_id !== req.user.id) return forbid(res);
  const scope = ['past', 'future', 'all'].includes(req.query.scope) ? req.query.scope : 'past';
  const where = ["a.person_id = ?", "a.status = 'marcado'"]; const params = [id];
  const now = require('../localtime').nowLocal();
  if (scope === 'past') { where.push('e.end_at < ?'); params.push(now); }
  if (scope === 'future') { where.push('e.end_at >= ?'); params.push(now); }
  const q = str(req.query.q, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    where.push('(e.title LIKE ? OR e.code LIKE ? OR e.event_type LIKE ? OR c.name LIKE ? OR l.name LIKE ? OR e.place_name LIKE ? OR s.title LIKE ?)');
    params.push(like, like, like, like, like, like, like);
  }
  const [rows] = await req.tpool.execute(
    `SELECT e.id, e.code, e.title, e.status, e.event_type, ${DT('e.start_at')} AS start_at, ${DT('e.end_at')} AS end_at,
            c.name AS client, COALESCE(l.name, e.place_name) AS location,
            GROUP_CONCAT(DISTINCT COALESCE(NULLIF(s.title, ''), s.kind) ORDER BY s.start_at SEPARATOR ', ') AS services,
            GROUP_CONCAT(DISTINCT NULLIF(a.role, '') SEPARATOR ', ') AS roles,
            COUNT(DISTINCT s.id) AS n_services,
            (SELECT COALESCE(SUM(GREATEST(TIMESTAMPDIFF(MINUTE, te.start_at, te.end_at) - te.break_minutes, 0)), 0)
               FROM time_entries te WHERE te.person_id = ? AND te.event_id = e.id AND te.end_at IS NOT NULL) AS minutes
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
       LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN locations l ON l.id = e.location_id
      WHERE ${where.join(' AND ')}
      GROUP BY e.id, e.code, e.title, e.status, e.event_type, e.start_at, e.end_at, c.name, l.name, e.place_name
      ORDER BY e.start_at DESC LIMIT 500`, [id, ...params]);
  res.json({ person: { id: p.id, name: p.name, type: p.type }, scope, events: rows.map((r) => ({ ...r, minutes: Number(r.minutes || 0), n_services: Number(r.n_services) })) });
}));

router.get('/my/services', ah(async (req, res) => {
  const me = await myPersonId(req);
  if (!me) return res.json({ linked: false, items: [] });
  const scope = req.query.scope === 'past' ? 'past' : 'upcoming';
  const today = DATE_RE.test(req.query.today || '') ? req.query.today : new Date().toISOString().slice(0, 10);
  const [items] = await req.tpool.execute(
    `SELECT a.id, a.status, a.role, a.notes, a.response_note, s.id AS service_id, s.kind, s.title AS service_title,
            ${DT('s.start_at')} AS start_at, ${DT('s.end_at')} AS end_at, d.name AS department,
            e.id AS event_id, e.code, e.title AS event_title, e.status AS event_status,
            COALESCE(l.name, e.place_name) AS location, l.city, COALESCE(l.address, e.place_address) AS address, COALESCE(l.gps, e.place_gps) AS gps
       FROM assignments a
       JOIN services s ON s.id = a.service_id
       JOIN events e ON e.id = s.event_id
       LEFT JOIN departments d ON d.id = s.department_id
       LEFT JOIN locations l ON l.id = e.location_id
      WHERE a.person_id = ? AND a.status <> 'cancelado' AND s.end_at ${scope === 'past' ? '<' : '>='} ?
      ORDER BY s.start_at ${scope === 'past' ? 'DESC' : 'ASC'} LIMIT 200`, [me, `${today} 00:00:00`]);
  res.json({ linked: true, items });
}));

router.post('/my/assignments/:id/respond', ah(async (req, res) => {
  const me = await myPersonId(req);
  const a = pid(req.params.id) ? await loadAssignment(req.tpool, pid(req.params.id)) : null;
  if (!a || !me || a.person_id !== me) return notFound(res, 'Pedido');
  const accept = req.body && req.body.accept === true;
  if (a.status === 'cancelado') return bad(res, 'Este serviço foi cancelado.');
  const status = accept ? 'marcado' : 'rejeitado';
  await req.tpool.execute(
    'UPDATE assignments SET status = ?, response_note = ?, responded_at = UTC_TIMESTAMP() WHERE id = ?',
    [status, str(req.body && req.body.note, 500) || null, a.id]);
  await audit(req, accept ? 'ASSIGNMENT_ACCEPTED' : 'ASSIGNMENT_DECLINED', { id: a.id });
  const ctx = await serviceContext(req.tpool, a.service_id);
  await notify(req, [ctx.planner_id, ctx.manager_id, ctx.created_by, a.created_by], {
    kind: accept ? 'assignment_accepted' : 'assignment_declined',
    key: `assignment:${a.id}:${status}`,
    title: `${a.name} ${accept ? 'aceitou' : 'recusou'}: ${ctx.code}`,
    body: serviceLabel(ctx) + (req.body && req.body.note ? ` — “${str(req.body.note, 200)}”` : ''),
    link: `#/eventos/${ctx.event_id}`,
  }, req.user.id);
  res.json({ ok: true, status });
}));

module.exports = router;
