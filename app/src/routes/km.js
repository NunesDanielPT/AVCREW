'use strict';
// Folha de quilómetros das viaturas (leitura no fim do dia)
const express = require('express');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { todayLocal } = require('../localtime');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const MANAGE = 50;
const isMgr = (req) => req.user.role_level >= MANAGE;
const pid = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => DATE_RE.test(s || '') && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const odo = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/[\s.]/g, '')); return Number.isInteger(n) && n >= 0 && n < 10000000 ? n : NaN; };
const audit = (req, action, details) => tenantAudit(req.tpool, req, action, { userId: req.user.id, username: req.user.username, details });

async function myPerson(req) {
  const [[p]] = await req.tpool.execute("SELECT id FROM people WHERE user_id = ?", [req.user.id]);
  return p || null;
}

// Viaturas activas com a última leitura (para o formulário)
router.get('/km/vehicles', ah(async (req, res) => {
  const [rows] = await req.tpool.query(
    `SELECT v.id, v.name, v.plate,
            (SELECT k.odometer_end FROM vehicle_km_logs k WHERE k.vehicle_id = v.id ORDER BY k.log_date DESC, k.odometer_end DESC LIMIT 1) AS last_km,
            (SELECT DATE_FORMAT(k.log_date, '%Y-%m-%d') FROM vehicle_km_logs k WHERE k.vehicle_id = v.id ORDER BY k.log_date DESC, k.odometer_end DESC LIMIT 1) AS last_date
       FROM vehicles v WHERE v.is_active = 1 ORDER BY v.name`);
  const me = await myPerson(req);
  const [depts] = await req.tpool.query('SELECT id, name FROM departments WHERE is_active = 1 ORDER BY name');
  const [myDepts] = me ? await req.tpool.execute('SELECT department_id FROM person_departments WHERE person_id = ?', [me.id]) : [[]];
  res.json({ vehicles: rows, departments: depts, myDepartments: myDepts.map((d) => d.department_id), linked: !!me, today: todayLocal() });
}));

router.get('/km', ah(async (req, res) => {
  const me = await myPerson(req);
  let { from, to } = req.query;
  if (!validDate(from) || !validDate(to) || to < from) { to = todayLocal(); from = `${to.slice(0, 7)}-01`; }
  const all = isMgr(req) && req.query.scope !== 'mine';
  const where = ['k.log_date BETWEEN ? AND ?']; const params = [from, to];
  if (!all) { where.push('k.person_id = ?'); params.push(me ? me.id : 0); }
  if (pid(req.query.vehicle)) { where.push('k.vehicle_id = ?'); params.push(pid(req.query.vehicle)); }
  const [rows] = await req.tpool.execute(
    `SELECT k.id, k.vehicle_id, v.name AS vehicle, v.plate, k.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person,
            k.department_id, d.name AS department, k.event_id, e.code AS event_code, e.title AS event_title,
            DATE_FORMAT(k.log_date, '%Y-%m-%d') AS log_date, k.odometer_start, k.odometer_end, k.distance, k.note
       FROM vehicle_km_logs k JOIN vehicles v ON v.id = k.vehicle_id JOIN people p ON p.id = k.person_id
       LEFT JOIN departments d ON d.id = k.department_id LEFT JOIN events e ON e.id = k.event_id
      WHERE ${where.join(' AND ')} ORDER BY k.log_date DESC, v.name, k.odometer_end DESC LIMIT 1000`, params);
  res.json({ logs: rows, from, to, total: rows.reduce((s, r) => s + (r.distance || 0), 0), canManage: isMgr(req), myPersonId: me ? me.id : null });
}));

// Recalcula a distância de um registo e do seguinte da mesma viatura
async function recompute(db, vehicleId) {
  const [rows] = await db.execute('SELECT id, odometer_start, odometer_end FROM vehicle_km_logs WHERE vehicle_id = ? ORDER BY log_date, odometer_end, id', [vehicleId]);
  let prev = null;
  for (const r of rows) {
    const base = r.odometer_start !== null ? r.odometer_start : prev;
    const dist = base !== null && r.odometer_end >= base ? r.odometer_end - base : null;
    await db.execute('UPDATE vehicle_km_logs SET distance = ? WHERE id = ? AND (distance IS NULL OR distance <> ?)', [dist, r.id, dist === null ? -1 : dist]);
    prev = r.odometer_end;
  }
}

async function validate(req, b, existing) {
  const me = await myPerson(req);
  const personId = existing ? existing.person_id : (isMgr(req) && pid(b.person_id)) || (me && me.id);
  if (!personId) return { err: 'A sua conta não está ligada a uma ficha de pessoa.' };
  const vehicleId = pid(b.vehicle_id);
  const [[v]] = vehicleId ? await req.tpool.execute('SELECT id FROM vehicles WHERE id = ?', [vehicleId]) : [[]];
  if (!v) return { err: 'Escolha a viatura.' };
  if (!validDate(b.log_date) || b.log_date > todayLocal()) return { err: 'Data inválida (não pode ser no futuro).' };
  const end = odo(b.odometer_end); const start = odo(b.odometer_start);
  if (end === null || Number.isNaN(end)) return { err: 'Indique os quilómetros do conta-quilómetros no fim do dia.' };
  if (Number.isNaN(start)) return { err: 'Quilómetros de início inválidos.' };
  if (start !== null && start > end) return { err: 'Os km de início não podem ser maiores que os do fim.' };
  // Coerência com leituras anteriores/posteriores desta viatura
  const [[prev]] = await req.tpool.execute(
    'SELECT odometer_end FROM vehicle_km_logs WHERE vehicle_id = ? AND id <> ? AND log_date <= ? ORDER BY log_date DESC, odometer_end DESC LIMIT 1', [vehicleId, existing ? existing.id : 0, b.log_date]);
  const [[next]] = await req.tpool.execute(
    'SELECT odometer_end FROM vehicle_km_logs WHERE vehicle_id = ? AND id <> ? AND log_date > ? ORDER BY log_date, odometer_end LIMIT 1', [vehicleId, existing ? existing.id : 0, b.log_date]);
  if (prev && end < prev.odometer_end && !isMgr(req)) return { err: `A última leitura desta viatura é ${prev.odometer_end.toLocaleString('pt-PT')} km — o valor não pode ser menor.` };
  if (next && end > next.odometer_end && !isMgr(req)) return { err: `Já existe uma leitura posterior de ${next.odometer_end.toLocaleString('pt-PT')} km.` };
  if (prev && end - (start !== null ? start : prev.odometer_end) > 3000) return { err: 'Mais de 3000 km num dia? Verifique o valor.' };
  let deptId = b.department_id ? pid(b.department_id) : null;
  if (!deptId) {
    const [[d]] = await req.tpool.execute('SELECT MIN(department_id) AS id FROM person_departments WHERE person_id = ?', [personId]);
    deptId = d && d.id ? d.id : null;
  }
  const eventId = b.event_id ? pid(b.event_id) : null;
  if (eventId) { const [[e]] = await req.tpool.execute('SELECT id FROM events WHERE id = ?', [eventId]); if (!e) return { err: 'Evento inválido.' }; }
  let teId = b.time_entry_id ? pid(b.time_entry_id) : (existing ? existing.time_entry_id : null);
  if (teId) { const [[t]] = await req.tpool.execute('SELECT id FROM time_entries WHERE id = ? AND person_id = ?', [teId, personId]); if (!t) teId = null; }
  return { v: { vehicle_id: vehicleId, person_id: personId, department_id: deptId, event_id: eventId, time_entry_id: teId, log_date: b.log_date, odometer_start: start, odometer_end: end, note: str(b.note, 300) || null } };
}

router.post('/km', ah(async (req, res) => {
  const { v, err } = await validate(req, req.body || {});
  if (err) return bad(res, err);
  const [r] = await req.tpool.execute(
    `INSERT INTO vehicle_km_logs (vehicle_id, person_id, department_id, event_id, time_entry_id, log_date, odometer_start, odometer_end, note, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [v.vehicle_id, v.person_id, v.department_id, v.event_id, v.time_entry_id, v.log_date, v.odometer_start, v.odometer_end, v.note, req.user.id]);
  await recompute(req.tpool, v.vehicle_id);
  const [[row]] = await req.tpool.execute('SELECT distance FROM vehicle_km_logs WHERE id = ?', [r.insertId]);
  await audit(req, 'KM_LOGGED', { id: r.insertId, vehicle: v.vehicle_id, km: v.odometer_end });
  res.status(201).json({ ok: true, id: r.insertId, distance: row.distance });
}));

async function load(req, res) {
  const id = pid(req.params.id);
  const [[k]] = id ? await req.tpool.execute('SELECT k.*, p.user_id FROM vehicle_km_logs k JOIN people p ON p.id = k.person_id WHERE k.id = ?', [id]) : [[]];
  if (!k) { res.status(404).json({ error: 'NOT_FOUND', message: 'Registo não encontrado.' }); return null; }
  const ageDays = (Date.now() - new Date(k.created_at).getTime()) / 864e5;
  if (!isMgr(req) && (k.user_id !== req.user.id || ageDays > 7)) { res.status(403).json({ error: 'FORBIDDEN', message: 'Só pode alterar os seus registos dos últimos 7 dias.' }); return null; }
  return k;
}
router.put('/km/:id', ah(async (req, res) => {
  const k = await load(req, res); if (!k) return;
  const { v, err } = await validate(req, req.body || {}, k);
  if (err) return bad(res, err);
  await req.tpool.execute('UPDATE vehicle_km_logs SET vehicle_id = ?, department_id = ?, event_id = ?, log_date = ?, odometer_start = ?, odometer_end = ?, note = ? WHERE id = ?',
    [v.vehicle_id, v.department_id, v.event_id, v.log_date, v.odometer_start, v.odometer_end, v.note, k.id]);
  await recompute(req.tpool, v.vehicle_id);
  if (v.vehicle_id !== k.vehicle_id) await recompute(req.tpool, k.vehicle_id);
  await audit(req, 'KM_UPDATED', { id: k.id });
  res.json({ ok: true });
}));
router.delete('/km/:id', ah(async (req, res) => {
  const k = await load(req, res); if (!k) return;
  await req.tpool.execute('DELETE FROM vehicle_km_logs WHERE id = ?', [k.id]);
  await recompute(req.tpool, k.vehicle_id);
  await audit(req, 'KM_DELETED', { id: k.id });
  res.json({ ok: true });
}));

module.exports = router;
