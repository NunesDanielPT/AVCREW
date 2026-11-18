'use strict';
// Calendário, planeamento e painel (widgets)
const express = require('express');
const { requireTenantAuth } = require('../middleware');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const MANAGE = 50;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DT = (c) => `DATE_FORMAT(${c}, '%Y-%m-%dT%H:%i')`;

function range(req, res, maxDays = 400) {
  const { from, to } = req.query;
  if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '') || to < from) {
    res.status(400).json({ error: 'VALIDATION', message: 'Intervalo de datas inválido.' }); return null;
  }
  if ((new Date(to) - new Date(from)) / 864e5 > maxDays) {
    res.status(400).json({ error: 'VALIDATION', message: 'Intervalo demasiado grande.' }); return null;
  }
  return { from: `${from} 00:00:00`, to: `${to} 23:59:59`, fromDate: from, toDate: to };
}

async function myPerson(req) {
  const [[p]] = await req.tpool.execute('SELECT id FROM people WHERE user_id = ?', [req.user.id]);
  return p ? p.id : null;
}

// Aniversários entre duas datas (trata a passagem de ano)
async function birthdays(db, fromDate, toDate, onlyPersonId) {
  const [rows] = await db.execute(
    `SELECT id, CONCAT_WS(' ', first_name, last_name) AS name, DATE_FORMAT(birth_date, '%m-%d') AS md, YEAR(birth_date) AS y
       FROM people WHERE is_active = 1 AND birth_date IS NOT NULL ${onlyPersonId ? 'AND id = ?' : ''}`,
    onlyPersonId ? [onlyPersonId] : []);
  const out = [];
  const start = new Date(fromDate + 'T00:00:00Z');
  const end = new Date(toDate + 'T00:00:00Z');
  for (let y = start.getUTCFullYear(); y <= end.getUTCFullYear(); y++) {
    for (const r of rows) {
      if (r.md === '02-29' && !((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) continue;
      const d = `${y}-${r.md}`;
      if (d >= fromDate && d <= toDate) out.push({ personId: r.id, name: r.name, date: d, age: r.y ? y - r.y : null });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

router.get('/calendar', ah(async (req, res) => {
  const r = range(req, res); if (!r) return;
  const manager = req.user.role_level >= MANAGE;
  const me = await myPerson(req);

  let events = [];
  if (manager) {
    [events] = await req.tpool.execute(
      `SELECT e.id, e.code, e.title, e.status, e.event_type, ${DT('e.start_at')} AS start_at, ${DT('e.end_at')} AS end_at,
              l.name AS location, c.name AS client,
              (SELECT COALESCE(SUM(s.needed), 0) FROM services s WHERE s.event_id = e.id) AS needed,
              (SELECT COUNT(*) FROM assignments a JOIN services s ON s.id = a.service_id WHERE s.event_id = e.id AND a.status = 'marcado') AS confirmed
         FROM events e LEFT JOIN locations l ON l.id = e.location_id LEFT JOIN clients c ON c.id = e.client_id
        WHERE e.start_at <= ? AND e.end_at >= ? ORDER BY e.start_at LIMIT 2000`, [r.to, r.from]);
  }

  let mine = [];
  if (me) {
    [mine] = await req.tpool.execute(
      `SELECT a.id, a.status, a.role, s.kind, s.title AS service_title, ${DT('s.start_at')} AS start_at, ${DT('s.end_at')} AS end_at,
              d.name AS department, e.id AS event_id, e.code, e.title AS event_title, e.status AS event_status, l.name AS location,
              (s.parent_id IS NOT NULL) AS is_sub
         FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
         LEFT JOIN departments d ON d.id = s.department_id LEFT JOIN locations l ON l.id = e.location_id
        WHERE a.person_id = ? AND a.status IN ('solicitado','marcado','rejeitado') AND s.start_at <= ? AND s.end_at >= ?
        ORDER BY s.start_at LIMIT 2000`, [me, r.to, r.from]);
  }

  const bdays = manager ? await birthdays(req.tpool, r.fromDate, r.toDate) : me ? await birthdays(req.tpool, r.fromDate, r.toDate, me) : [];
  // Ausências: responsáveis vêem todas (aprovadas e pedidas); os restantes só as suas
  const [absences] = await req.tpool.execute(
    `SELECT a.id, a.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, a.kind, a.status,
            DATE_FORMAT(a.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(a.end_date, '%Y-%m-%d') AS end_date
       FROM absences a JOIN people p ON p.id = a.person_id
      WHERE a.status IN ('pedido','aprovado') AND a.start_date <= ? AND a.end_date >= ? ${manager ? '' : 'AND a.person_id = ?'}
      ORDER BY a.start_date LIMIT 1000`, manager ? [r.toDate, r.fromDate] : [r.toDate, r.fromDate, me || 0]);
  res.json({ events, mine, birthdays: bdays, absences, canManage: manager, myPersonId: me });
}));

// Planeamento: pessoas × dias (só responsáveis)
router.get('/calendar/planning', ah(async (req, res) => {
  if (req.user.role_level < MANAGE) return res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
  const r = range(req, res, 62); if (!r) return;
  const where = ['p.is_active = 1'];
  const params = [];
  const dept = Number(req.query.dept);
  if (Number.isInteger(dept) && dept > 0) { where.push('EXISTS (SELECT 1 FROM person_departments pd WHERE pd.person_id = p.id AND pd.department_id = ?)'); params.push(dept); }
  if (['funcionario', 'freelancer', 'prestador'].includes(req.query.type)) { where.push('p.type = ?'); params.push(req.query.type); }
  const [people] = await req.tpool.query(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type,
            (SELECT GROUP_CONCAT(d.name ORDER BY d.name SEPARATOR ', ') FROM person_departments pd JOIN departments d ON d.id = pd.department_id WHERE pd.person_id = p.id) AS departments
       FROM people p WHERE ${where.join(' AND ')} ORDER BY p.last_name, p.first_name LIMIT 500`, params);
  const ids = people.map((p) => p.id);
  let items = [];
  if (ids.length) {
    [items] = await req.tpool.query(
      `SELECT a.person_id, a.status, ${DT('s.start_at')} AS start_at, ${DT('s.end_at')} AS end_at, s.kind,
              e.id AS event_id, e.code, e.title AS event_title
         FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
        WHERE a.person_id IN (?) AND a.status IN ('solicitado','marcado') AND e.status <> 'cancelado'
          AND s.start_at <= ? AND s.end_at >= ? ORDER BY s.start_at`, [ids, r.to, r.from]);
  }
  let absences = [];
  if (ids.length) {
    [absences] = await req.tpool.query(
      `SELECT person_id, kind, status, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
         FROM absences WHERE person_id IN (?) AND status IN ('pedido','aprovado') AND start_date <= ? AND end_date >= ?`,
      [ids, r.toDate, r.fromDate]);
  }
  res.json({ people, items, absences });
}));

// Vista em barras: uma linha por pessoa (ou viatura) com os serviços no período, totais e ausências.
// Responsáveis vêem todos; os restantes só a si próprios.
router.get('/calendar/resources', ah(async (req, res) => {
  const r = range(req, res, 62); if (!r) return;
  const manager = req.user.role_level >= MANAGE;
  const me = await myPerson(req);
  const types = String(req.query.types || 'funcionario,freelancer,prestador,vehicle').split(',').filter((t) => ['funcionario', 'freelancer', 'prestador', 'vehicle'].includes(t));
  const ptypes = types.filter((t) => t !== 'vehicle');
  const where = ['p.is_active = 1']; const params = [];
  if (!manager) { where.push('p.id = ?'); params.push(me || 0); } else {
    if (ptypes.length) { where.push(`p.type IN (${ptypes.map(() => '?').join(',')})`); params.push(...ptypes); } else where.push('1 = 0');
    const dept = Number(req.query.dept);
    if (Number.isInteger(dept) && dept > 0) { where.push('EXISTS (SELECT 1 FROM person_departments pd WHERE pd.person_id = p.id AND pd.department_id = ?)'); params.push(dept); }
  }
  const [people] = await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.first_name, p.last_name, p.type,
            (SELECT GROUP_CONCAT(d.name ORDER BY d.name SEPARATOR ', ') FROM person_departments pd JOIN departments d ON d.id = pd.department_id WHERE pd.person_id = p.id) AS departments
       FROM people p WHERE ${where.join(' AND ')} ORDER BY p.last_name, p.first_name LIMIT 500`, params);
  const ids = people.map((p) => p.id);
  let items = []; let absences = [];
  if (ids.length) {
    [items] = await req.tpool.query(
      `SELECT a.person_id, a.status, ${DT('s.start_at')} AS start_at, ${DT('s.end_at')} AS end_at, s.kind, s.title AS service_title,
              (s.parent_id IS NOT NULL) AS is_sub, d.name AS department, e.id AS event_id, e.code, e.title AS event_title, e.status AS event_status
         FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id LEFT JOIN departments d ON d.id = s.department_id
        WHERE a.person_id IN (?) AND a.status IN ('solicitado','marcado','rejeitado')
          AND s.start_at <= ? AND s.end_at >= ? ORDER BY s.start_at LIMIT 5000`, [ids, r.to, r.from]);
    [absences] = await req.tpool.query(
      `SELECT person_id, kind, status, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
         FROM absences WHERE person_id IN (?) AND status IN ('pedido','aprovado') AND start_date <= ? AND end_date >= ?`,
      [ids, r.toDate, r.fromDate]);
  }
  let vehicles = []; let vitems = [];
  if (manager && types.includes('vehicle')) {
    [vehicles] = await req.tpool.query('SELECT id, name, plate, kind FROM vehicles WHERE is_active = 1 ORDER BY name LIMIT 300');
    [vitems] = await req.tpool.execute(
      `SELECT ev.vehicle_id, ${DT('e.start_at')} AS start_at, ${DT('e.end_at')} AS end_at, e.id AS event_id, e.code, e.title AS event_title, e.status AS event_status,
              CONCAT_WS(' ', p.first_name, p.last_name) AS driver
         FROM event_vehicles ev JOIN events e ON e.id = ev.event_id LEFT JOIN people p ON p.id = ev.driver_person_id
        WHERE e.start_at <= ? AND e.end_at >= ? ORDER BY e.start_at LIMIT 3000`, [r.to, r.from]);
  }
  res.json({ people, items, absences, vehicles, vehicleItems: vitems, canManage: manager, myPersonId: me });
}));

// Painel
router.get('/dashboard', ah(async (req, res) => {
  const manager = req.user.role_level >= MANAGE;
  const today = DATE_RE.test(req.query.today || '') ? req.query.today : new Date().toISOString().slice(0, 10);
  const plus = (days) => new Date(new Date(today + 'T00:00:00Z').getTime() + days * 864e5).toISOString().slice(0, 10);
  const out = { canManage: manager };
  const me = await myPerson(req);
  out.birthdays = manager ? await birthdays(req.tpool, today, plus(30)) : me ? await birthdays(req.tpool, today, plus(30), me) : [];
  if (manager) {
    const [pending] = await req.tpool.execute(
      `SELECT a.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, e.id AS event_id, e.code, e.title AS event_title,
              ${DT('s.start_at')} AS start_at, s.kind, DATEDIFF(UTC_TIMESTAMP(), a.updated_at) AS days_waiting
         FROM assignments a JOIN people p ON p.id = a.person_id JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
        WHERE a.status = 'solicitado' AND s.end_at >= ? ORDER BY s.start_at LIMIT 10`, [`${today} 00:00:00`]);
    const [[{ pendingTotal }]] = await req.tpool.execute(
      `SELECT COUNT(*) AS pendingTotal FROM assignments a JOIN services s ON s.id = a.service_id WHERE a.status = 'solicitado' AND s.end_at >= ?`, [`${today} 00:00:00`]);
    const [declined] = await req.tpool.execute(
      `SELECT a.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, a.response_note, e.id AS event_id, e.code, e.title AS event_title,
              ${DT('s.start_at')} AS start_at
         FROM assignments a JOIN people p ON p.id = a.person_id JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
        WHERE a.status = 'rejeitado' AND a.responded_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY) AND s.end_at >= ?
        ORDER BY a.responded_at DESC LIMIT 8`, [`${today} 00:00:00`]);
    const [understaffed] = await req.tpool.execute(
      `SELECT * FROM (
         SELECT e.id, e.code, e.title, ${DT('e.start_at')} AS start_at,
                (SELECT COALESCE(SUM(s.needed), 0) FROM services s WHERE s.event_id = e.id) AS needed,
                (SELECT COUNT(*) FROM assignments a JOIN services s ON s.id = a.service_id WHERE s.event_id = e.id AND a.status = 'marcado') AS confirmed
           FROM events e WHERE e.status IN ('proposta','confirmado') AND e.end_at >= ? AND e.start_at <= ?
       ) x WHERE x.confirmed < x.needed ORDER BY x.start_at LIMIT 10`, [`${today} 00:00:00`, `${plus(21)} 23:59:59`]);
    Object.assign(out, { pending, pendingTotal, declined, understaffed });
  }
  res.json(out);
}));

module.exports = router;
