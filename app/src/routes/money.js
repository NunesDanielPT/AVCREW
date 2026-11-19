'use strict';
// Fase 3 — horas (ponto, por serviço, manual), banco de horas, despesas, faturação, estatísticas e exportações
const express = require('express');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { notifyUsers, usersWithLevel, usersFinance } = require('../notify');
const { decrypt } = require('../crypto');
const { nowLocal, todayLocal } = require('../localtime');
const F = require('../files');
const { buildZip } = require('../zip');
const { buildXlsx, sendXlsx } = require('../xlsx');
const { clockPush } = require('../clock-push');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const MANAGE = 50; const FINANCE = 60;
// O grupo Financeiro (nível 40) vê e corrige horas e despesas de toda a equipa, como um responsável
const isMgr = (req) => req.user.role_level >= MANAGE || !!req.user.finance;
const isFin = (req) => req.user.role_level >= FINANCE || !!req.user.finance;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DT_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pid = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });
const forbid = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
const validDate = (s) => DATE_RE.test(s || '') && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const parseDT = (v) => { const m = DT_RE.exec(String(v || '').trim()); if (!m || !validDate(m[1]) || +m[2] > 23 || +m[3] > 59) return null; return `${m[1]} ${m[2]}:${m[3]}:00`; };
const DTF = (c) => `DATE_FORMAT(${c}, '%Y-%m-%dT%H:%i')`;
const DF = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const MIN = 'GREATEST(TIMESTAMPDIFF(MINUTE, te.start_at, COALESCE(te.end_at, te.start_at)) - te.break_minutes, 0)';
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const audit = (req, action, details) => tenantAudit(req.tpool, req, action, { userId: req.user.id, username: req.user.username, details });
const fmtD = (s) => (s ? `${String(s).slice(8, 10)}/${String(s).slice(5, 7)}/${String(s).slice(0, 4)}` : '');

function period(req, defDays = 31) {
  let { from, to } = req.query;
  if (!validDate(from) || !validDate(to) || to < from) {
    const t = todayLocal();
    to = t; from = new Date(new Date(t + 'T00:00:00Z') - defDays * 864e5).toISOString().slice(0, 10);
  }
  return { from, to };
}
async function myPerson(req) {
  const [[p]] = await req.tpool.execute("SELECT id, CONCAT_WS(' ', first_name, last_name) AS name FROM people WHERE user_id = ?", [req.user.id]);
  return p || null;
}
async function personUser(req, personId) {
  const [[p]] = await req.tpool.execute("SELECT id, user_id, CONCAT_WS(' ', first_name, last_name) AS name, type FROM people WHERE id = ?", [personId]);
  return p || null;
}

// =====================================================================
//  REGISTO DE HORAS
// =====================================================================
const TE_SELECT = `
  SELECT te.id, te.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, te.kind, te.activity, te.vehicle_id, vh.name AS vehicle, te.assignment_id, te.event_id,
         e.code AS event_code, e.title AS event_title, ${DTF('te.start_at')} AS start_at, ${DTF('te.end_at')} AS end_at,
         te.break_minutes, ${MIN} AS minutes, te.note, te.status, te.decision_note, du.full_name AS decided_by, te.invoice_id,
         s.kind AS service_kind, ${DTF('s.start_at')} AS planned_start, ${DTF('s.end_at')} AS planned_end
    FROM time_entries te JOIN people p ON p.id = te.person_id
    LEFT JOIN events e ON e.id = te.event_id LEFT JOIN users du ON du.id = te.decided_by
    LEFT JOIN assignments a ON a.id = te.assignment_id LEFT JOIN services s ON s.id = a.service_id LEFT JOIN vehicles vh ON vh.id = te.vehicle_id`;

router.get('/time', ah(async (req, res) => {
  const me = await myPerson(req);
  const { from, to } = period(req);
  const scope = isMgr(req) ? (req.query.scope || 'mine') : 'mine';
  const where = ['te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY)']; const params = [from, to];
  if (pid(req.query.event)) { where.length = 0; params.length = 0; where.push('te.event_id = ?'); params.push(pid(req.query.event)); }
  if (scope === 'mine') { where.push('te.person_id = ?'); params.push(me ? me.id : 0); }
  if (scope === 'pending') { where.length = 0; params.length = 0; where.push("te.status = 'registado' AND te.end_at IS NOT NULL"); }
  if (scope === 'team' && pid(req.query.person)) { where.push('te.person_id = ?'); params.push(pid(req.query.person)); }
  const [rows] = await req.tpool.execute(`${TE_SELECT} WHERE ${where.join(' AND ')} ORDER BY te.start_at DESC LIMIT 1000`, params);
  res.json({ entries: rows, from, to, canManage: isMgr(req), myPersonId: me ? me.id : null });
}));

// Ponto: entrada / saída, com tipo de trabalho
const ACTIVITIES = [['evento', 'Evento'], ['viagem', 'Viagem'], ['conducao', 'Condução'], ['trabalho', 'Armazém / escritório']];
const actLabel = (k) => (ACTIVITIES.find(([v]) => v === k) || [, 'Trabalho'])[1];
const toMs = (s) => new Date(String(s).replace(' ', 'T') + 'Z').getTime(); // horas locais tratadas como "UTC" só para comparar

// Serviços marcados e viaturas atribuídas à pessoa perto de agora (ontem → amanhã)
async function clockOptions(req, personId, now) {
  const [events] = await req.tpool.execute(
    `SELECT a.id AS assignment_id, s.event_id, e.code, e.title, s.kind, s.title AS service_title, d.name AS department,
            ${DTF('s.start_at')} AS start_at, ${DTF('s.end_at')} AS end_at
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id LEFT JOIN departments d ON d.id = s.department_id
      WHERE a.person_id = ? AND a.status = 'marcado' AND e.status <> 'cancelado'
        AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY) AND s.end_at > DATE_SUB(?, INTERVAL 1 DAY)
      ORDER BY ABS(TIMESTAMPDIFF(MINUTE, s.start_at, ?)) LIMIT 20`, [personId, now, now, now]);
  const [vehicles] = await req.tpool.execute(
    `SELECT v.id AS vehicle_id, v.name, v.plate, e.id AS event_id, e.code, e.title, e.start_at
       FROM event_vehicles ev JOIN vehicles v ON v.id = ev.vehicle_id JOIN events e ON e.id = ev.event_id
      WHERE ev.driver_person_id = ? AND v.is_active = 1 AND e.status <> 'cancelado'
        AND e.start_at < DATE_ADD(?, INTERVAL 1 DAY) AND e.end_at > DATE_SUB(?, INTERVAL 1 DAY)
      ORDER BY e.start_at LIMIT 20`, [personId, now, now]);
  return { events, vehicles };
}

router.get('/time/clock', ah(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return res.json({ linked: false });
  const now = nowLocal();
  const [[open]] = await req.tpool.execute(
    `SELECT te.id, ${DTF('te.start_at')} AS start_at, te.note, te.activity, te.event_id, te.vehicle_id, e.code AS event_code, e.title AS event_title,
            v.name AS vehicle, v.plate
       FROM time_entries te LEFT JOIN events e ON e.id = te.event_id LEFT JOIN vehicles v ON v.id = te.vehicle_id
      WHERE te.person_id = ? AND te.kind = 'ponto' AND te.end_at IS NULL ORDER BY te.start_at DESC LIMIT 1`, [me.id]);
  const [[today]] = await req.tpool.execute(
    `SELECT COALESCE(SUM(${MIN}), 0) AS minutes FROM time_entries te WHERE te.person_id = ? AND te.end_at IS NOT NULL AND DATE(te.start_at) = ?`, [me.id, todayLocal()]);
  if (open) open.activity_label = actLabel(open.activity);
  const opts = await clockOptions(req, me.id, now);
  res.json({ linked: true, open: open || null, now: now.slice(0, 16).replace(' ', 'T'), todayMinutes: num(today.minutes), activities: ACTIVITIES, ...opts });
}));

router.post('/time/clock', ah(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return bad(res, 'A sua conta não está ligada a uma ficha de pessoa.');
  const b = req.body || {};
  const [[open]] = await req.tpool.execute(
    `SELECT id, activity, vehicle_id, event_id, ${DTF('start_at')} AS start_at FROM time_entries WHERE person_id = ? AND kind = 'ponto' AND end_at IS NULL ORDER BY start_at DESC LIMIT 1`, [me.id]);
  const now = nowLocal();
  const nowMs = toMs(now);
  // Hora indicada pela pessoa (pode ter-se esquecido de marcar): até 16 h para trás, nunca no futuro
  const pickTime = (v, label) => {
    if (!v) return { t: now };
    const t = parseDT(v);
    if (!t) return { err: `${label}: hora inválida.` };
    if (toMs(t) > nowMs + 2 * 60000) return { err: `${label}: não pode ser no futuro.` };
    if (toMs(t) < nowMs - 16 * 36e5) return { err: `${label}: só pode recuar até 16 horas. Para mais, use "Registar horas".` };
    return { t };
  };

  async function closeOpen(endAt, brk) {
    if (toMs(endAt) <= toMs(open.start_at.replace('T', ' ') + ':00')) return 'A hora de saída tem de ser depois da entrada.';
    await req.tpool.execute('UPDATE time_entries SET end_at = ?, break_minutes = ? WHERE id = ?', [endAt, brk, open.id]);
    await audit(req, 'CLOCK_OUT', { id: open.id });
    return null;
  }

  if (b.action === 'out') {
    if (!open) return bad(res, 'Não tem nenhum trabalho iniciado.');
    const { t, err } = pickTime(b.end_at, 'Saída'); if (err) return bad(res, err);
    const brk = Math.max(0, Math.min(600, parseInt(b.break_minutes, 10) || 0));
    const e2 = await closeOpen(t, brk); if (e2) return bad(res, e2);
    let vehicle = null;
    if (open.activity === 'conducao' && open.vehicle_id) {
      const [[v]] = await req.tpool.execute(
        `SELECT v.id, v.name, v.plate, (SELECT k.odometer_end FROM vehicle_km_logs k WHERE k.vehicle_id = v.id ORDER BY k.log_date DESC, k.odometer_end DESC LIMIT 1) AS last_km
           FROM vehicles v WHERE v.id = ?`, [open.vehicle_id]);
      vehicle = v || null;
    }
    clockPush(req, req.user.id).catch(() => {});
    return res.json({ ok: true, id: open.id, end_at: t, activity: open.activity, vehicle, event_id: open.event_id });
  }

  if (b.action === 'in') {
    const activity = ACTIVITIES.some(([k]) => k === b.activity) ? b.activity : null;
    if (!activity) return bad(res, 'Escolha o tipo de trabalho.');
    const { t, err } = pickTime(b.start_at, 'Entrada'); if (err) return bad(res, err);
    const opts = await clockOptions(req, me.id, now);
    let assignmentId = null; let eventId = null; let vehicleId = null;
    if (activity === 'evento' || (activity === 'viagem' && b.assignment_id)) {
      const a = opts.events.find((x) => x.assignment_id === pid(b.assignment_id));
      if (!a) return bad(res, activity === 'evento' ? 'Escolha o evento em que está escalado.' : 'Evento inválido.');
      assignmentId = activity === 'evento' ? a.assignment_id : null; eventId = a.event_id;
    }
    if (activity === 'conducao') {
      const v = opts.vehicles.find((x) => x.vehicle_id === pid(b.vehicle_id));
      if (!v) return bad(res, opts.vehicles.length ? 'Escolha a viatura.' : 'Não tem nenhuma viatura atribuída — peça ao responsável para o pôr como motorista no evento.');
      vehicleId = v.vehicle_id; eventId = v.event_id;
    }
    // Já há um trabalho a decorrer: só com "mudar" fecha o anterior à hora da nova entrada
    if (open) {
      if (!b.switch) return bad(res, 'Já tem um trabalho iniciado. Termine-o ou use "Mudar".');
      const e2 = await closeOpen(t, Math.max(0, Math.min(600, parseInt(b.break_minutes, 10) || 0)));
      if (e2) return bad(res, e2);
    }
    const [[ov]] = await req.tpool.execute(
      "SELECT COUNT(*) AS n FROM time_entries WHERE person_id = ? AND status <> 'rejeitado' AND end_at IS NOT NULL AND start_at < ? AND end_at > ?",
      [me.id, now, t]);
    if (ov.n) return bad(res, 'Já há horas registadas depois dessa hora de entrada. Escolha uma hora mais tarde.');
    const [r] = await req.tpool.execute(
      `INSERT INTO time_entries (person_id, kind, activity, assignment_id, event_id, vehicle_id, start_at, note, created_by)
       VALUES (?, 'ponto', ?, ?, ?, ?, ?, ?, ?)`,
      [me.id, activity, assignmentId, eventId, vehicleId, t, str(b.note, 500) || null, req.user.id]);
    await audit(req, 'CLOCK_IN', { id: r.insertId, activity, late: t !== now });
    clockPush(req, req.user.id).catch(() => {});
    return res.json({ ok: true, id: r.insertId, start_at: t });
  }
  bad(res, 'Acção inválida.');
}));

async function validateEntry(req, b, existing) {
  const me = await myPerson(req);
  let personId = pid(b.person_id) || (existing && existing.person_id) || (me && me.id);
  if (!personId) return { err: 'A sua conta não está ligada a uma ficha de pessoa.' };
  if ((!me || personId !== me.id) && !isMgr(req)) return { err: 'Só pode registar as suas horas.' };
  const start = parseDT(b.start_at); const end = parseDT(b.end_at);
  if (!start || !end) return { err: 'Indique início e fim.' };
  if (end <= start) return { err: 'O fim tem de ser depois do início.' };
  if ((new Date(end.replace(' ', 'T') + 'Z') - new Date(start.replace(' ', 'T') + 'Z')) / 36e5 > 36) return { err: 'Um registo não pode ter mais de 36 horas.' };
  const brk = Math.max(0, Math.min(600, parseInt(b.break_minutes, 10) || 0));
  let assignmentId = b.assignment_id ? pid(b.assignment_id) : null;
  let eventId = b.event_id ? pid(b.event_id) : null;
  if (assignmentId) {
    const [[a]] = await req.tpool.execute(
      "SELECT a.id, a.person_id, a.status, s.event_id FROM assignments a JOIN services s ON s.id = a.service_id WHERE a.id = ?", [assignmentId]);
    if (!a || a.person_id !== personId) return { err: 'Serviço inválido.' };
    if (a.status !== 'marcado') return { err: 'Só pode registar horas de serviços marcados.' };
    eventId = a.event_id;
  } else if (eventId) {
    const [[e]] = await req.tpool.execute('SELECT id FROM events WHERE id = ?', [eventId]);
    if (!e) return { err: 'Evento inválido.' };
  }
  // Sobreposição com outros registos da mesma pessoa
  const [[ov]] = await req.tpool.execute(
    `SELECT COUNT(*) AS n FROM time_entries WHERE person_id = ? AND id <> ? AND status <> 'rejeitado'
        AND start_at < ? AND COALESCE(end_at, start_at) > ?`, [personId, existing ? existing.id : 0, end, start]);
  if (ov.n) return { err: 'Já existe um registo de horas que se sobrepõe a este período.' };
  return { v: { person_id: personId, start_at: start, end_at: end, break_minutes: brk, assignment_id: assignmentId, event_id: eventId, note: str(b.note, 500) || null,
    kind: assignmentId ? 'servico' : (existing ? existing.kind : 'manual') } };
}

router.post('/time', ah(async (req, res) => {
  const { v, err } = await validateEntry(req, req.body || {});
  if (err) return bad(res, err);
  const [r] = await req.tpool.execute(
    `INSERT INTO time_entries (person_id, kind, assignment_id, event_id, start_at, end_at, break_minutes, note, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [v.person_id, v.kind, v.assignment_id, v.event_id, v.start_at, v.end_at, v.break_minutes, v.note, req.user.id]);
  await audit(req, 'TIME_CREATED', { id: r.insertId });
  res.status(201).json({ ok: true, id: r.insertId });
}));

async function loadEntry(req, res) {
  const id = pid(req.params.id);
  const [[t]] = id ? await req.tpool.execute('SELECT te.*, p.user_id FROM time_entries te JOIN people p ON p.id = te.person_id WHERE te.id = ?', [id]) : [[]];
  if (!t) { res.status(404).json({ error: 'NOT_FOUND', message: 'Registo não encontrado.' }); return null; }
  if (t.user_id !== req.user.id && !isMgr(req)) { forbid(res); return null; }
  if (t.invoice_id) { bad(res, 'Este registo já foi incluído numa faturação e não pode ser alterado.'); return null; }
  // Sem aprovação: a própria pessoa corrige os seus registos durante 7 dias; depois, só um responsável
  if (t.user_id === req.user.id && !isMgr(req) && (Date.now() - new Date(t.start_at).getTime()) > 7 * 864e5) { bad(res, 'Só pode corrigir registos dos últimos 7 dias. Peça a um responsável.'); return null; }
  return t;
}

router.put('/time/:id', ah(async (req, res) => {
  const t = await loadEntry(req, res); if (!t) return;
  const { v, err } = await validateEntry(req, { ...req.body, person_id: t.person_id }, t);
  if (err) return bad(res, err);
  await req.tpool.execute(
    "UPDATE time_entries SET start_at = ?, end_at = ?, break_minutes = ?, assignment_id = ?, event_id = ?, note = ?, status = 'aprovado' WHERE id = ?",
    [v.start_at, v.end_at, v.break_minutes, v.assignment_id, v.event_id, v.note, t.id]);
  await audit(req, 'TIME_UPDATED', { id: t.id, person: t.person_id, by: isMgr(req) && t.user_id !== req.user.id ? 'responsável' : 'próprio' });
  res.json({ ok: true });
}));

router.delete('/time/:id', ah(async (req, res) => {
  const t = await loadEntry(req, res); if (!t) return;
  await req.tpool.execute('DELETE FROM time_entries WHERE id = ?', [t.id]);
  await audit(req, 'TIME_DELETED', { id: t.id });
  res.json({ ok: true });
}));

async function decideEntries(req, ids, approve, note) {
  const [rows] = await req.tpool.query(
    "SELECT te.id, te.person_id, p.user_id, te.invoice_id FROM time_entries te JOIN people p ON p.id = te.person_id WHERE te.id IN (?) AND te.end_at IS NOT NULL", [ids]);
  const ok = rows.filter((r) => !r.invoice_id && (r.user_id !== req.user.id || req.user.role_level >= 80));
  if (!ok.length) return 0;
  await req.tpool.query("UPDATE time_entries SET status = ?, decision_note = ?, decided_by = ?, decided_at = UTC_TIMESTAMP() WHERE id IN (?)",
    [approve ? 'aprovado' : 'rejeitado', note || null, req.user.id, ok.map((r) => r.id)]);
  if (!approve) {
    for (const r of ok) {
      await notifyUsers(req, [r.user_id], { kind: 'time_rejected', key: `time:${r.id}:rejected`, title: 'Registo de horas recusado', body: note || 'Veja o registo em Horas.', link: '#/horas' }, req.user.id);
    }
  }
  await audit(req, approve ? 'TIME_APPROVED' : 'TIME_REJECTED', { ids: ok.map((r) => r.id) });
  return ok.length;
}
router.post('/time/decide', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
  if (!ids.length) return bad(res, 'Nada seleccionado.');
  const n = await decideEntries(req, ids, req.body.approve === true, str(req.body.note, 500));
  res.json({ ok: true, count: n });
}));

// Resumo por pessoa para um mês: trabalhado, planeado, esperado e banco de horas
router.get('/time/summary', ah(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : todayLocal().slice(0, 7);
  const from = `${month}-01`;
  const lastDay = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
  const to = `${month}-${String(lastDay).padStart(2, '0')}`;
  const me = await myPerson(req);
  const onlyMe = !isMgr(req);
  const where = ['p.is_active = 1']; const params = [];
  if (onlyMe) { where.push('p.id = ?'); params.push(me ? me.id : 0); }
  const [people] = await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type, p.weekly_hours,
            (SELECT COALESCE(SUM(${MIN}), 0) FROM time_entries te WHERE te.person_id = p.id AND te.status <> 'rejeitado' AND te.end_at IS NOT NULL
                AND te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY)) AS worked,
            (SELECT COALESCE(SUM(${MIN}), 0) FROM time_entries te WHERE te.person_id = p.id AND te.status = 'aprovado'
                AND te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY)) AS approved,
            (SELECT COUNT(*) FROM time_entries te WHERE te.person_id = p.id AND te.status = 'registado' AND te.end_at IS NOT NULL
                AND te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY)) AS pending,
            (SELECT COALESCE(SUM(TIMESTAMPDIFF(MINUTE, s.start_at, s.end_at)), 0) FROM assignments a JOIN services s ON s.id = a.service_id
              WHERE a.person_id = p.id AND a.status = 'marcado' AND s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY)) AS planned
       FROM people p WHERE ${where.join(' AND ')} ORDER BY p.type, p.last_name, p.first_name LIMIT 500`,
    [from, to, from, to, from, to, from, to, ...params]);
  // Dias úteis do mês (seg–sex) menos ausências aprovadas nesses dias
  const ids = people.map((p) => p.id);
  const [abs] = ids.length ? await req.tpool.query(
    `SELECT person_id, ${DF('start_date')} AS s, ${DF('end_date')} AS e FROM absences WHERE status = 'aprovado' AND person_id IN (?) AND start_date <= ? AND end_date >= ?`,
    [ids, to, from]) : [[]];
  const workdays = [];
  for (let d = 1; d <= lastDay; d++) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const wd = new Date(iso + 'T12:00:00Z').getUTCDay();
    if (wd !== 0 && wd !== 6) workdays.push(iso);
  }
  const out = people.map((p) => {
    const mine = abs.filter((a) => a.person_id === p.id);
    const days = workdays.filter((d) => !mine.some((a) => a.s <= d && a.e >= d)).length;
    const expected = p.weekly_hours ? Math.round((Number(p.weekly_hours) / 5) * days * 60) : null;
    return { ...p, worked: num(p.worked), approved: num(p.approved), pending: num(p.pending), planned: num(p.planned),
      weekly_hours: p.weekly_hours === null ? null : Number(p.weekly_hours), workdays: days, expected, balance: expected === null ? null : num(p.worked) - expected };
  });
  res.json({ month, from, to, people: out, canManage: isMgr(req) });
}));

// Horas por serviço (para "Os meus serviços": planeado vs registado)
router.get('/time/by-assignment', ah(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return res.json({ items: {} });
  const [rows] = await req.tpool.execute(
    `SELECT te.assignment_id, COALESCE(SUM(${MIN}), 0) AS minutes, MAX(te.status = 'aprovado') AS any_approved
       FROM time_entries te WHERE te.person_id = ? AND te.assignment_id IS NOT NULL AND te.status <> 'rejeitado' GROUP BY te.assignment_id`, [me.id]);
  res.json({ items: Object.fromEntries(rows.map((r) => [r.assignment_id, { minutes: num(r.minutes), approved: !!r.any_approved }])) });
}));

// =====================================================================
//  CONTADORES DO MENU (o que precisa de atenção, por secção)
// =====================================================================
router.get('/badges', ah(async (req, res) => {
  const me = await myPerson(req);
  const pidMe = me ? me.id : 0;
  const one = async (sql, params) => num((await req.tpool.execute(sql, params))[0][0].n);
  const out = {};
  out['meus-servicos'] = await one("SELECT COUNT(*) AS n FROM assignments a JOIN services s ON s.id = a.service_id WHERE a.person_id = ? AND a.status = 'solicitado' AND s.end_at >= UTC_TIMESTAMP()", [pidMe]);
  const [myDepts] = me ? await req.tpool.execute('SELECT department_id FROM person_departments WHERE person_id = ?', [me.id]) : [[]];
  const depts = myDepts.map((d) => d.department_id);
  out.instrucoes = await one(
    `SELECT COUNT(*) AS n FROM instructions i WHERE i.is_active = 1
        AND NOT EXISTS (SELECT 1 FROM instruction_acks k WHERE k.instruction_id = i.id AND k.user_id = ?)
        AND (i.department_id IS NULL OR ? OR i.department_id IN (${depts.length ? depts.map(() => '?').join(',') : 'NULL'}))`,
    [req.user.id, isMgr(req) ? 1 : 0, ...depts]);
  out.tarefas = await one("SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ? AND status <> 'concluida' AND due_date IS NOT NULL AND due_date <= UTC_DATE()", [req.user.id]);
  if (isMgr(req)) {
    const not80 = req.user.role_level >= 80 ? '' : ' AND (p.user_id IS NULL OR p.user_id <> ?)';
    const self = req.user.role_level >= 80 ? [] : [req.user.id];
    out.despesas = await one(`SELECT COUNT(*) AS n FROM expenses x JOIN people p ON p.id = x.person_id WHERE x.status = 'pendente'${not80}`, self);
    out.ausencias = await one(`SELECT COUNT(*) AS n FROM absences a JOIN people p ON p.id = a.person_id WHERE a.status = 'pedido'${not80}`, self);
  }
  res.json({ badges: out });
}));

// =====================================================================
//  DESPESAS
// =====================================================================
const EXP_CATS = [['combustivel', 'Combustível'], ['portagens', 'Portagens'], ['km', 'Quilómetros'], ['refeicao', 'Refeição'], ['alojamento', 'Alojamento'],
  ['transporte', 'Transporte'], ['estacionamento', 'Estacionamento'], ['material', 'Material'], ['outro', 'Outro']];
const EXP_SELECT = `
  SELECT x.id, x.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, x.event_id, e.code AS event_code, e.title AS event_title,
         ${DF('x.spent_on')} AS spent_on, x.category, x.description, x.km, x.amount, x.file_id, f.original_name AS file_name, f.mime AS file_mime,
         x.status, x.decision_note, du.full_name AS decided_by, x.invoice_id, x.created_at
    FROM expenses x JOIN people p ON p.id = x.person_id LEFT JOIN events e ON e.id = x.event_id
    LEFT JOIN users du ON du.id = x.decided_by LEFT JOIN files f ON f.id = x.file_id`;

// Regras: freelancers/prestadores só lançam refeições; refeição exige foto da fatura
const PHOTO_REQUIRED = ['refeicao'];
const FREELANCER_CATS = ['refeicao'];
const catsFor = (type) => (type === 'funcionario' ? EXP_CATS : EXP_CATS.filter(([c]) => FREELANCER_CATS.includes(c)));

router.get('/expenses/options', ah(async (req, res) => {
  const [[p]] = await req.tpool.execute('SELECT id, type FROM people WHERE user_id = ?', [req.user.id]);
  let events = [];
  if (isMgr(req)) {
    [events] = await req.tpool.execute(
      "SELECT id, code, title FROM events WHERE status <> 'cancelado' AND start_at >= DATE_SUB(UTC_DATE(), INTERVAL 60 DAY) AND start_at < DATE_ADD(UTC_DATE(), INTERVAL 30 DAY) ORDER BY start_at DESC LIMIT 200");
  }
  res.json({ categories: catsFor(p ? p.type : 'funcionario'), allCategories: EXP_CATS, photoRequired: PHOTO_REQUIRED, personType: p ? p.type : null, events });
}));

router.get('/expenses', ah(async (req, res) => {
  const me = await myPerson(req);
  const { from, to } = period(req, 90);
  const eventId = pid(req.query.event);
  const scope = isMgr(req) ? (req.query.scope || 'mine') : 'mine';
  const where = []; const params = [];
  if (eventId) { where.push('x.event_id = ?'); params.push(eventId); }
  else if (scope === 'pending') where.push("x.status = 'pendente'");
  else { where.push('x.spent_on BETWEEN ? AND ?'); params.push(from, to); }
  if (scope === 'mine') { where.push('x.person_id = ?'); params.push(me ? me.id : 0); }
  const [rows] = await req.tpool.execute(`${EXP_SELECT} WHERE ${where.join(' AND ')} ORDER BY x.spent_on DESC, x.id DESC LIMIT 1000`, params);
  res.json({ expenses: rows.map((r) => ({ ...r, amount: num(r.amount), km: r.km === null ? null : num(r.km) })), categories: EXP_CATS, from, to, canManage: isMgr(req), canPay: isFin(req), myPersonId: me ? me.id : null });
}));

async function validateExpense(req, b, existing) {
  const me = await myPerson(req);
  const personId = (existing && existing.person_id) || pid(b.person_id) || (me && me.id);
  if (!personId) return { err: 'A sua conta não está ligada a uma ficha de pessoa.' };
  if ((!me || personId !== me.id) && !isMgr(req)) return { err: 'Só pode registar as suas despesas.' };
  if (!validDate(b.spent_on)) return { err: 'Data inválida.' };
  if (!EXP_CATS.some(([c]) => c === b.category)) return { err: 'Categoria inválida.' };
  const [[who]] = await req.tpool.execute('SELECT type FROM people WHERE id = ?', [personId]);
  const own = me && personId === me.id;
  if (own && who && !catsFor(who.type).some(([c]) => c === b.category)) return { err: 'Os freelancers e prestadores só podem lançar despesas de refeição.' };
  let km = b.km === '' || b.km === null || b.km === undefined ? null : Number(String(b.km).replace(',', '.'));
  if (km !== null && (!Number.isFinite(km) || km < 0 || km > 10000)) return { err: 'Quilómetros inválidos.' };
  let amount = b.amount === '' || b.amount === null || b.amount === undefined ? null : Number(String(b.amount).replace(',', '.'));
  if (amount === null && b.category === 'km' && km) {
    const [[p]] = await req.tpool.execute('SELECT km_rate FROM people WHERE id = ?', [personId]);
    if (p && p.km_rate) amount = Math.round(km * Number(p.km_rate) * 100) / 100;
  }
  if (amount === null || !Number.isFinite(amount) || amount <= 0 || amount > 100000) return { err: b.category === 'km' ? 'Indique o valor (ou peça para definirem o valor por km na sua ficha).' : 'Valor inválido.' };
  const eventId = b.event_id ? pid(b.event_id) : null;
  if (eventId) { const [[e]] = await req.tpool.execute('SELECT id FROM events WHERE id = ?', [eventId]); if (!e) return { err: 'Evento inválido.' }; }
  const fileId = b.file_id ? pid(b.file_id) : null;
  if (fileId) {
    const [[f]] = await req.tpool.execute("SELECT id, uploaded_by FROM files WHERE id = ? AND scope = 'expense'", [fileId]);
    if (!f || (f.uploaded_by !== req.user.id && !isMgr(req) && !(existing && existing.file_id === fileId))) return { err: 'Recibo inválido.' };
  }
  if (PHOTO_REQUIRED.includes(b.category) && !fileId) return { err: 'As despesas de refeição precisam da fotografia da fatura.' };
  return { v: { person_id: personId, spent_on: b.spent_on, category: b.category, description: str(b.description, 300) || null, km, amount: Math.round(amount * 100) / 100, event_id: eventId, file_id: fileId } };
}

router.post('/expenses', ah(async (req, res) => {
  const { v, err } = await validateExpense(req, req.body || {});
  if (err) return bad(res, err);
  const [r] = await req.tpool.execute(
    'INSERT INTO expenses (person_id, event_id, spent_on, category, description, km, amount, file_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [v.person_id, v.event_id, v.spent_on, v.category, v.description, v.km, v.amount, v.file_id, req.user.id]);
  await audit(req, 'EXPENSE_CREATED', { id: r.insertId, amount: v.amount });
  const p = await personUser(req, v.person_id);
  await notifyUsers(req, [...new Set([...(await usersWithLevel(req.tpool, MANAGE)), ...(await usersFinance(req.tpool))])], {
    kind: 'expense_new', key: `expense:${r.insertId}:new`, title: `Nova despesa: ${p.name}`,
    body: `${(EXP_CATS.find(([c]) => c === v.category) || [, v.category])[1]} · ${v.amount.toFixed(2).replace('.', ',')} € · ${fmtD(v.spent_on)}`, link: '#/despesas', email: false,
  }, req.user.id);
  res.status(201).json({ ok: true, id: r.insertId, amount: v.amount });
}));

async function loadExpense(req, res, forEdit = true) {
  const id = pid(req.params.id);
  const [[x]] = id ? await req.tpool.execute('SELECT x.*, p.user_id FROM expenses x JOIN people p ON p.id = x.person_id WHERE x.id = ?', [id]) : [[]];
  if (!x) { res.status(404).json({ error: 'NOT_FOUND', message: 'Despesa não encontrada.' }); return null; }
  if (x.user_id !== req.user.id && !isMgr(req)) { forbid(res); return null; }
  if (forEdit && x.invoice_id) { bad(res, 'Esta despesa já foi incluída numa faturação.'); return null; }
  if (forEdit && !isMgr(req) && x.status !== 'pendente') { bad(res, 'Despesa já decidida: peça a um responsável para a alterar.'); return null; }
  return x;
}
router.put('/expenses/:id', ah(async (req, res) => {
  const x = await loadExpense(req, res); if (!x) return;
  const { v, err } = await validateExpense(req, req.body || {}, x);
  if (err) return bad(res, err);
  await req.tpool.execute(
    "UPDATE expenses SET event_id = ?, spent_on = ?, category = ?, description = ?, km = ?, amount = ?, file_id = ?, status = 'pendente', decided_by = NULL, decided_at = NULL WHERE id = ?",
    [v.event_id, v.spent_on, v.category, v.description, v.km, v.amount, v.file_id, x.id]);
  await audit(req, 'EXPENSE_UPDATED', { id: x.id });
  res.json({ ok: true });
}));
router.delete('/expenses/:id', ah(async (req, res) => {
  const x = await loadExpense(req, res); if (!x) return;
  await req.tpool.execute('DELETE FROM expenses WHERE id = ?', [x.id]);
  await audit(req, 'EXPENSE_DELETED', { id: x.id });
  res.json({ ok: true });
}));
router.post('/expenses/:id/decide', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const x = await loadExpense(req, res, false); if (!x) return;
  if (x.user_id === req.user.id && req.user.role_level < 80) return bad(res, 'Não pode aprovar as suas próprias despesas.');
  if (x.invoice_id) return bad(res, 'Já incluída numa faturação.');
  const approve = req.body && req.body.approve === true;
  const note = str(req.body && req.body.note, 500) || null;
  await req.tpool.execute('UPDATE expenses SET status = ?, decision_note = ?, decided_by = ?, decided_at = UTC_TIMESTAMP() WHERE id = ?', [approve ? 'aprovada' : 'rejeitada', note, req.user.id, x.id]);
  await audit(req, approve ? 'EXPENSE_APPROVED' : 'EXPENSE_REJECTED', { id: x.id });
  await notifyUsers(req, [x.user_id], {
    kind: approve ? 'expense_approved' : 'expense_rejected', key: `expense:${x.id}:${approve ? 'ok' : 'no'}`,
    title: `Despesa ${approve ? 'aprovada' : 'recusada'}: ${num(x.amount).toFixed(2).replace('.', ',')} €`, body: note || fmtD(new Date(x.spent_on).toISOString().slice(0, 10)), link: '#/despesas',
  }, req.user.id);
  res.json({ ok: true });
}));
// Aprovar/recusar várias despesas (ex.: todas as de um evento)
router.post('/expenses/decide-bulk', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
  if (!ids.length) return bad(res, 'Nada seleccionado.');
  const approve = req.body.approve === true; const note = str(req.body.note, 500) || null;
  const [rows] = await req.tpool.query(
    "SELECT x.id, x.amount, p.user_id FROM expenses x JOIN people p ON p.id = x.person_id WHERE x.id IN (?) AND x.status = 'pendente' AND x.invoice_id IS NULL", [ids]);
  const okRows = rows.filter((r) => r.user_id !== req.user.id || req.user.role_level >= 80);
  if (!okRows.length) return res.json({ ok: true, count: 0 });
  await req.tpool.query('UPDATE expenses SET status = ?, decision_note = ?, decided_by = ?, decided_at = UTC_TIMESTAMP() WHERE id IN (?)',
    [approve ? 'aprovada' : 'rejeitada', note, req.user.id, okRows.map((r) => r.id)]);
  const byUser = new Map();
  for (const r of okRows) if (r.user_id) byUser.set(r.user_id, (byUser.get(r.user_id) || 0) + num(r.amount));
  for (const [uid, total] of byUser) {
    await notifyUsers(req, [uid], { kind: approve ? 'expense_approved' : 'expense_rejected', key: `expenses:${okRows.map((r) => r.id).join(',').slice(0, 60)}:${uid}:${approve ? 'ok' : 'no'}`,
      title: `Despesas ${approve ? 'aprovadas' : 'recusadas'}: ${total.toFixed(2).replace('.', ',')} €`, body: note || '', link: '#/despesas' }, req.user.id);
  }
  await audit(req, approve ? 'EXPENSES_APPROVED' : 'EXPENSES_REJECTED', { ids: okRows.map((r) => r.id) });
  res.json({ ok: true, count: okRows.length });
}));

// Relatório de despesas de um evento (para imprimir/PDF) e exportação ZIP (Excel + fotografias)
async function eventExpenses(req, eventId) {
  const [[ev]] = await req.tpool.execute(
    `SELECT e.id, e.code, e.title, ${DF('e.start_at')} AS start_d, ${DF('e.end_at')} AS end_d, c.name AS client, l.name AS location
       FROM events e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN locations l ON l.id = e.location_id WHERE e.id = ?`, [eventId]);
  if (!ev) return null;
  const [rows] = await req.tpool.execute(`${EXP_SELECT} WHERE x.event_id = ? ORDER BY person, x.spent_on, x.id`, [eventId]);
  const [files] = rows.length ? await req.tpool.query('SELECT id, uuid, ext FROM files WHERE id IN (?)', [rows.map((r) => r.file_id || 0)]) : [[]];
  const fmap = new Map(files.map((f) => [f.id, f]));
  return { ev, rows: rows.map((r) => ({ ...r, amount: num(r.amount), km: r.km === null ? null : num(r.km), file: fmap.get(r.file_id) || null })) };
}
router.get('/events/:id/expenses-report', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const d = await eventExpenses(req, pid(req.params.id));
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  const sum = (st) => d.rows.filter((r) => st.includes(r.status)).reduce((s, r) => s + r.amount, 0);
  res.json({ event: d.ev, expenses: d.rows.map(({ file, ...r }) => r), categories: EXP_CATS,
    totals: { aprovado: sum(['aprovada', 'paga']), pendente: sum(['pendente']), recusado: sum(['rejeitada']) },
    pending: d.rows.filter((r) => r.status === 'pendente').length, company: req.tenant.name });
}));
router.get('/events/:id/expenses.zip', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const d = await eventExpenses(req, pid(req.params.id));
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  const safe = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ._-]+/g, '').trim().slice(0, 40) || 'x';
  const entries = []; let bytes = 0;
  const lines = d.rows.map((r, i) => {
    let photo = '';
    if (r.file && bytes < 300 * 1048576) {
      const buf = F.read(req.tenant.id, r.file.uuid);
      if (buf) {
        photo = `faturas/${String(i + 1).padStart(3, '0')} ${safe(r.person)} ${r.spent_on} ${safe(r.category)}.${r.file.ext}`;
        entries.push({ name: photo, data: buf }); bytes += buf.length;
      }
    }
    return [i + 1, r.spent_on, r.person, catName(r.category), r.description || '', r.km === null ? null : r.km, r.amount, ST_X[r.status] || r.status, r.decided_by || '',
      photo ? { text: `Abrir fatura ${i + 1}`, href: photo } : 'sem foto'];
  });
  const sub = subtitleFor(req, d.ev.start_d, d.ev.end_d, [`${d.ev.code} — ${d.ev.title}`, d.ev.client, d.ev.location].filter(Boolean).join(' · '));
  const xlsx = buildXlsx({ sheets: [
    { name: 'Despesas', title: `Despesas do evento ${d.ev.code}`, subtitle: sub,
      columns: [{ header: 'N.º', type: 'int', total: 'label' }, { header: 'Data', type: 'date' }, { header: 'Pessoa', type: 'text' }, { header: 'Categoria', type: 'text' },
        { header: 'Descrição', type: 'text' }, { header: 'Km', type: 'num1' }, { header: 'Valor', type: 'money', total: 'sum' }, { header: 'Estado', type: 'status' },
        { header: 'Decidido por', type: 'text' }, { header: 'Fatura', type: 'link' }],
      rows: lines,
      notes: ['As faturas estão na pasta "faturas" ao lado deste ficheiro: extraia o ZIP e clique em "Abrir fatura".'] },
    summarySheet('Por pessoa', 'Resumo por pessoa', sub, 'Pessoa', d.rows.filter((r) => r.status !== 'rejeitada'), (r) => r.person, [
      { header: 'Total', type: 'money', value: (r) => r.amount },
      { header: 'Aprovado', type: 'money', value: (r) => (['aprovada', 'paga'].includes(r.status) ? r.amount : 0) },
      { header: 'Por aprovar', type: 'money', value: (r) => (r.status === 'pendente' ? r.amount : 0) }]),
    summarySheet('Por categoria', 'Resumo por categoria', sub, 'Categoria', d.rows.filter((r) => r.status !== 'rejeitada'), (r) => catName(r.category), [
      { header: 'Total', type: 'money', value: (r) => r.amount }]),
  ] });
  entries.unshift({ name: `despesas_${safe(d.ev.code)}.xlsx`, data: xlsx });
  const zip = buildZip(entries);
  await audit(req, 'EVENT_EXPENSES_EXPORTED', { event: d.ev.id, count: d.rows.length });
  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', `attachment; filename="despesas_${safe(d.ev.code)}.zip"`);
  res.set('Cache-Control', 'no-store');
  res.send(zip);
}));

// Reembolso pago (funcionários; freelancers são pagos pela faturação)
router.post('/expenses/:id/paid', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const x = await loadExpense(req, res, false); if (!x) return;
  if (x.status !== 'aprovada') return bad(res, 'Só despesas aprovadas podem ser marcadas como pagas.');
  await req.tpool.execute("UPDATE expenses SET status = 'paga' WHERE id = ?", [x.id]);
  await audit(req, 'EXPENSE_PAID', { id: x.id });
  await notifyUsers(req, [x.user_id], { kind: 'expense_paid', key: `expense:${x.id}:paid`, title: `Despesa reembolsada: ${num(x.amount).toFixed(2).replace('.', ',')} €`, body: '', link: '#/despesas' }, req.user.id);
  res.json({ ok: true });
}));

// =====================================================================
//  FATURAÇÃO (freelancers e prestadores) — Moderação e Admin
// =====================================================================
async function billable(db, personId, from, to) {
  const [entries] = await db.execute(
    `SELECT te.id, ${DTF('te.start_at')} AS start_at, ${DTF('te.end_at')} AS end_at, te.break_minutes, ${MIN} AS minutes, DATE(te.start_at) AS d,
            e.code AS event_code, e.title AS event_title, te.note
       FROM time_entries te LEFT JOIN events e ON e.id = te.event_id
      WHERE te.person_id = ? AND te.status = 'aprovado' AND te.invoice_id IS NULL AND te.end_at IS NOT NULL
        AND te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY te.start_at`, [personId, from, to]);
  const [expenses] = await db.execute(
    `SELECT x.id, ${DF('x.spent_on')} AS spent_on, x.category, x.description, x.km, x.amount, e.code AS event_code
       FROM expenses x LEFT JOIN events e ON e.id = x.event_id
      WHERE x.person_id = ? AND x.status = 'aprovada' AND x.invoice_id IS NULL AND x.spent_on BETWEEN ? AND ? ORDER BY x.spent_on`, [personId, from, to]);
  return { entries, expenses };
}
function totals(person, entries, expenses) {
  const minutes = entries.reduce((s, e) => s + num(e.minutes), 0);
  const perDay = new Map();
  for (const e of entries) { const d = String(e.start_at).slice(0, 10); perDay.set(d, (perDay.get(d) || 0) + num(e.minutes)); }
  const days = perDay.size;
  const hours = Math.round((minutes / 60) * 100) / 100;
  // Horas extra: por dia, o que passa das "horas incluídas no dia", pagas ao valor da hora extra (se definidos)
  const incl = num(person.day_hours) * 60; const otRate = num(person.overtime_rate);
  let otMin = 0;
  if (incl > 0 && otRate > 0) for (const m of perDay.values()) otMin += Math.max(0, m - incl);
  const overtime = Math.round((otMin / 60) * 100) / 100;
  const base = person.rate_type === 'dia' ? days * num(person.daily_rate) : (hours - overtime) * num(person.hourly_rate);
  const work = base + overtime * otRate;
  const exp = expenses.reduce((s, x) => s + num(x.amount), 0);
  return { hours, days, overtime_hours: overtime, amount_overtime: Math.round(overtime * otRate * 100) / 100,
    amount_work: Math.round(work * 100) / 100, amount_expenses: Math.round(exp * 100) / 100, total: Math.round((work + exp) * 100) / 100 };
}

router.get('/billing/preview', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const { from, to } = period(req);
  const [people] = await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type, p.company_name, p.rate_type, p.hourly_rate, p.daily_rate, p.day_hours, p.overtime_rate
       FROM people p WHERE p.is_active = 1 AND p.type IN ('freelancer','prestador') ORDER BY p.last_name, p.first_name`);
  const out = [];
  for (const p of people) {
    const { entries, expenses } = await billable(req.tpool, p.id, from, to);
    if (!entries.length && !expenses.length) continue;
    out.push({ ...p, hourly_rate: num(p.hourly_rate), daily_rate: num(p.daily_rate), entries: entries.length, expenses: expenses.length, ...totals(p, entries, expenses),
      missingRate: p.rate_type === 'dia' ? !num(p.daily_rate) : !num(p.hourly_rate) });
  }
  // Horas ainda por aprovar no período (não entram)
  const [[pend]] = await req.tpool.execute(
    "SELECT COUNT(*) AS n FROM time_entries te JOIN people p ON p.id = te.person_id WHERE p.type IN ('freelancer','prestador') AND te.status = 'registado' AND te.start_at BETWEEN ? AND DATE_ADD(?, INTERVAL 1 DAY)", [from, to]);
  res.json({ from, to, people: out, pendingEntries: num(pend.n) });
}));

router.post('/billing/invoices', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const b = req.body || {};
  const personId = pid(b.person_id);
  if (!personId || !validDate(b.from) || !validDate(b.to) || b.to < b.from) return bad(res, 'Pessoa ou período inválido.');
  const [[person]] = await req.tpool.execute('SELECT id, rate_type, hourly_rate, daily_rate, day_hours, overtime_rate FROM people WHERE id = ?', [personId]);
  if (!person) return bad(res, 'Pessoa não encontrada.');
  const conn = await req.tpool.getConnection();
  try {
    await conn.beginTransaction();
    const { entries, expenses } = await billable(conn, personId, b.from, b.to);
    if (!entries.length && !expenses.length) { await conn.rollback(); return bad(res, 'Não há horas nem despesas aprovadas por faturar neste período.'); }
    const t = totals(person, entries, expenses);
    const year = b.to.slice(0, 4);
    const [[last]] = await conn.execute("SELECT code FROM invoices WHERE code LIKE ? ORDER BY code DESC LIMIT 1 FOR UPDATE", [`FAT-${year}-%`]);
    const code = `FAT-${year}-${String(last ? parseInt(last.code.split('-')[2], 10) + 1 : 1).padStart(4, '0')}`;
    const [r] = await conn.execute(
      `INSERT INTO invoices (code, person_id, period_from, period_to, hours, days, amount_work, amount_expenses, total, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [code, personId, b.from, b.to, t.hours, t.days, t.amount_work, t.amount_expenses, t.total, str(b.notes, 2000) || null, req.user.id]);
    if (entries.length) await conn.query('UPDATE time_entries SET invoice_id = ? WHERE id IN (?)', [r.insertId, entries.map((e) => e.id)]);
    if (expenses.length) await conn.query('UPDATE expenses SET invoice_id = ? WHERE id IN (?)', [r.insertId, expenses.map((e) => e.id)]);
    await conn.commit();
    await audit(req, 'INVOICE_CREATED', { id: r.insertId, code, total: t.total });
    res.status(201).json({ ok: true, id: r.insertId, code });
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally { conn.release(); }
}));

router.get('/billing/invoices', ah(async (req, res) => {
  const mine = req.query.scope === 'mine' || !isFin(req);
  const me = await myPerson(req);
  const { from, to } = period(req, 365);
  const where = ['i.period_to >= ? AND i.period_from <= ?']; const params = [from, to];
  if (mine) { where.push("i.person_id = ? AND i.status <> 'rascunho'"); params.push(me ? me.id : 0); }
  if (['rascunho', 'emitida', 'paga', 'anulada'].includes(req.query.status)) { where.push('i.status = ?'); params.push(req.query.status); }
  const [rows] = await req.tpool.execute(
    `SELECT i.id, i.code, i.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, p.type, ${DF('i.period_from')} AS period_from, ${DF('i.period_to')} AS period_to,
            i.hours, i.days, i.amount_work, i.amount_expenses, i.total, i.status, i.external_number, ${DF('i.paid_at')} AS paid_at, i.created_at
       FROM invoices i JOIN people p ON p.id = i.person_id WHERE ${where.join(' AND ')} ORDER BY i.created_at DESC LIMIT 500`, params);
  const list = rows.map((r) => ({ ...r, hours: num(r.hours), days: num(r.days), amount_work: num(r.amount_work), amount_expenses: num(r.amount_expenses), total: num(r.total) }));
  const sum = (st) => list.filter((r) => st.includes(r.status)).reduce((s, r) => s + r.total, 0);
  res.json({ invoices: list, from, to, totals: { porPagar: sum(['rascunho', 'emitida']), pago: sum(['paga']) }, canManage: isFin(req) });
}));

router.get('/billing/invoices/:id', ah(async (req, res) => {
  const id = pid(req.params.id);
  const [[inv]] = id ? await req.tpool.execute(
    `SELECT i.*, ${DF('i.period_from')} AS pf, ${DF('i.period_to')} AS pt, ${DF('i.paid_at')} AS pa,
            CONCAT_WS(' ', p.first_name, p.last_name) AS person, p.user_id, p.type, p.company_name, p.email, p.phone, p.address, p.postal_code, p.city,
            p.nif_enc, p.iban_enc, p.rate_type, p.hourly_rate, p.daily_rate, f.original_name AS file_name, u.full_name AS created_by_name
       FROM invoices i JOIN people p ON p.id = i.person_id LEFT JOIN files f ON f.id = i.file_id LEFT JOIN users u ON u.id = i.created_by
      WHERE i.id = ?`, [id]) : [[]];
  if (!inv) return res.status(404).json({ error: 'NOT_FOUND', message: 'Documento não encontrado.' });
  if (!isFin(req) && (inv.user_id !== req.user.id || inv.status === 'rascunho')) return forbid(res);
  const [entries] = await req.tpool.execute(
    `SELECT te.id, ${DTF('te.start_at')} AS start_at, ${DTF('te.end_at')} AS end_at, te.break_minutes, ${MIN} AS minutes, e.code AS event_code, e.title AS event_title, te.note
       FROM time_entries te LEFT JOIN events e ON e.id = te.event_id WHERE te.invoice_id = ? ORDER BY te.start_at`, [id]);
  const [expenses] = await req.tpool.execute(
    `SELECT x.id, ${DF('x.spent_on')} AS spent_on, x.category, x.description, x.km, x.amount, x.file_id, e.code AS event_code
       FROM expenses x LEFT JOIN events e ON e.id = x.event_id WHERE x.invoice_id = ? ORDER BY x.spent_on`, [id]);
  const dec = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };
  res.json({
    invoice: {
      id: inv.id, code: inv.code, status: inv.status, period_from: inv.pf, period_to: inv.pt, hours: num(inv.hours), days: num(inv.days),
      amount_work: num(inv.amount_work), amount_expenses: num(inv.amount_expenses), total: num(inv.total), external_number: inv.external_number,
      notes: inv.notes, paid_at: inv.pa, file_id: inv.file_id, file_name: inv.file_name, created_at: inv.created_at, created_by: inv.created_by_name,
      rate_type: inv.rate_type, hourly_rate: num(inv.hourly_rate), daily_rate: num(inv.daily_rate),
    },
    person: { id: inv.person_id, name: inv.person, type: inv.type, company: inv.company_name, email: inv.email, phone: inv.phone,
      address: [inv.address, inv.postal_code, inv.city].filter(Boolean).join(', '), nif: dec(inv.nif_enc), iban: isFin(req) ? dec(inv.iban_enc) : null },
    company: { name: req.tenant.name },
    entries: entries.map((e) => ({ ...e, minutes: num(e.minutes) })),
    expenses: expenses.map((x) => ({ ...x, amount: num(x.amount), km: x.km === null ? null : num(x.km) })),
    categories: EXP_CATS, canManage: isFin(req),
  });
}));

router.put('/billing/invoices/:id', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[inv]] = id ? await req.tpool.execute('SELECT i.*, p.user_id FROM invoices i JOIN people p ON p.id = i.person_id WHERE i.id = ?', [id]) : [[]];
  if (!inv) return res.status(404).json({ error: 'NOT_FOUND' });
  const b = req.body || {};
  const status = ['rascunho', 'emitida', 'paga', 'anulada'].includes(b.status) ? b.status : inv.status;
  const paidAt = status === 'paga' ? (validDate(b.paid_at) ? b.paid_at : todayLocal()) : null;
  const fileId = b.file_id ? pid(b.file_id) : (b.file_id === null ? null : inv.file_id);
  if (fileId) { const [[f]] = await req.tpool.execute("SELECT id FROM files WHERE id = ? AND scope = 'invoice'", [fileId]); if (!f) return bad(res, 'Ficheiro inválido.'); }
  await req.tpool.execute('UPDATE invoices SET status = ?, external_number = ?, notes = ?, paid_at = ?, file_id = ? WHERE id = ?',
    [status, b.external_number !== undefined ? str(b.external_number, 60) || null : inv.external_number, b.notes !== undefined ? str(b.notes, 2000) || null : inv.notes, paidAt, fileId, id]);
  if (status === 'anulada') {
    await req.tpool.execute('UPDATE time_entries SET invoice_id = NULL WHERE invoice_id = ?', [id]);
    await req.tpool.execute("UPDATE expenses SET invoice_id = NULL, status = 'aprovada' WHERE invoice_id = ?", [id]);
  }
  if (status === 'paga') await req.tpool.execute("UPDATE expenses SET status = 'paga' WHERE invoice_id = ?", [id]);
  if (status !== inv.status && ['emitida', 'paga'].includes(status)) {
    await notifyUsers(req, [inv.user_id], {
      kind: `invoice_${status}`, key: `invoice:${id}:${status}`, title: status === 'paga' ? `Pagamento efectuado: ${inv.code}` : `Documento de faturação: ${inv.code}`,
      body: `${num(inv.total).toFixed(2).replace('.', ',')} € · ${fmtD(new Date(inv.period_from).toISOString().slice(0, 10))} a ${fmtD(new Date(inv.period_to).toISOString().slice(0, 10))}`, link: '#/faturacao',
    }, req.user.id);
  }
  await audit(req, 'INVOICE_UPDATED', { id, status });
  res.json({ ok: true });
}));

router.delete('/billing/invoices/:id', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[inv]] = id ? await req.tpool.execute('SELECT id, status FROM invoices WHERE id = ?', [id]) : [[]];
  if (!inv) return res.status(404).json({ error: 'NOT_FOUND' });
  if (inv.status !== 'rascunho') return bad(res, 'Só é possível apagar documentos em rascunho. Use “Anular”.');
  await req.tpool.execute('UPDATE time_entries SET invoice_id = NULL WHERE invoice_id = ?', [id]);
  await req.tpool.execute('UPDATE expenses SET invoice_id = NULL WHERE invoice_id = ?', [id]);
  await req.tpool.execute('DELETE FROM invoices WHERE id = ?', [id]);
  await audit(req, 'INVOICE_DELETED', { id });
  res.json({ ok: true });
}));

// =====================================================================
//  CUSTOS DE UM EVENTO
// =====================================================================
router.get('/events/:id/costs', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[planned]] = await req.tpool.execute(
    `SELECT COALESCE(SUM(TIMESTAMPDIFF(MINUTE, s.start_at, s.end_at)), 0) AS minutes,
            COALESCE(SUM(TIMESTAMPDIFF(MINUTE, s.start_at, s.end_at) / 60 * COALESCE(p.hourly_rate, 0)), 0) AS cost
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN people p ON p.id = a.person_id
      WHERE s.event_id = ? AND a.status = 'marcado'`, [id]);
  const [people] = await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.rate_type, p.hourly_rate, p.daily_rate,
            COALESCE(SUM(${MIN}), 0) AS minutes, COUNT(DISTINCT DATE(te.start_at)) AS days, MAX(te.status = 'registado') AS has_pending
       FROM time_entries te JOIN people p ON p.id = te.person_id
      WHERE te.event_id = ? AND te.status <> 'rejeitado' AND te.end_at IS NOT NULL GROUP BY p.id ORDER BY name`, [id]);
  const [[exp]] = await req.tpool.execute("SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS n FROM expenses WHERE event_id = ? AND status <> 'rejeitada'", [id]);
  const rows = people.map((p) => {
    const hours = num(p.minutes) / 60;
    const cost = p.rate_type === 'dia' ? num(p.days) * num(p.daily_rate) : hours * num(p.hourly_rate);
    return { name: p.name, hours: Math.round(hours * 100) / 100, days: num(p.days), cost: Math.round(cost * 100) / 100, pending: !!p.has_pending };
  });
  res.json({
    plannedHours: Math.round((num(planned.minutes) / 60) * 100) / 100, plannedCost: Math.round(num(planned.cost) * 100) / 100,
    registeredHours: Math.round(rows.reduce((s, r) => s + r.hours, 0) * 100) / 100, labourCost: Math.round(rows.reduce((s, r) => s + r.cost, 0) * 100) / 100,
    expenses: Math.round(num(exp.total) * 100) / 100, expenseCount: num(exp.n), people: rows,
  });
}));

// =====================================================================
//  ESTATÍSTICAS
// =====================================================================
router.get('/stats', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const { from, to } = period(req, 365);
  const P = [from, to];
  const q = async (sql, params = P) => (await req.tpool.execute(sql, params))[0];
  const evRange = 'e.start_at >= ? AND e.start_at < DATE_ADD(?, INTERVAL 1 DAY)';
  const teRange = 'te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY)';
  const [byStatus, byMonth, byType, topClients, byDept, topPeople, expByCat, assignStats, billing] = await Promise.all([
    q(`SELECT e.status AS k, COUNT(*) AS n FROM events e WHERE ${evRange} GROUP BY e.status`),
    q(`SELECT DATE_FORMAT(e.start_at, '%Y-%m') AS k, COUNT(*) AS n FROM events e WHERE ${evRange} AND e.status <> 'cancelado' GROUP BY k ORDER BY k`),
    q(`SELECT COALESCE(e.event_type, 'Sem tipo') AS k, COUNT(*) AS n FROM events e WHERE ${evRange} AND e.status <> 'cancelado' GROUP BY k ORDER BY n DESC LIMIT 10`),
    q(`SELECT c.name AS k, COUNT(DISTINCT e.id) AS n,
              (SELECT COALESCE(SUM(${MIN}), 0) / 60 FROM time_entries te JOIN events e2 ON e2.id = te.event_id WHERE e2.client_id = c.id AND te.status = 'aprovado' AND ${teRange}) AS hours
         FROM events e JOIN clients c ON c.id = e.client_id WHERE ${evRange} AND e.status <> 'cancelado' GROUP BY c.id ORDER BY n DESC LIMIT 10`, [from, to, from, to]),
    q(`SELECT COALESCE(d.name, 'Geral') AS k, COALESCE(SUM(${MIN}), 0) / 60 AS n
         FROM time_entries te LEFT JOIN assignments a ON a.id = te.assignment_id LEFT JOIN services s ON s.id = a.service_id LEFT JOIN departments d ON d.id = s.department_id
        WHERE te.status = 'aprovado' AND ${teRange} GROUP BY k ORDER BY n DESC`),
    q(`SELECT CONCAT_WS(' ', p.first_name, p.last_name) AS k, COALESCE(SUM(${MIN}), 0) / 60 AS n
         FROM time_entries te JOIN people p ON p.id = te.person_id WHERE te.status = 'aprovado' AND ${teRange} GROUP BY p.id ORDER BY n DESC LIMIT 10`),
    q("SELECT x.category AS k, SUM(x.amount) AS n FROM expenses x WHERE x.status IN ('aprovada','paga') AND x.spent_on BETWEEN ? AND ? GROUP BY x.category ORDER BY n DESC"),
    q(`SELECT a.status AS k, COUNT(*) AS n FROM assignments a JOIN services s ON s.id = a.service_id WHERE s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY a.status`),
    q("SELECT i.status AS k, SUM(i.total) AS n, COUNT(*) AS c FROM invoices i WHERE i.period_to BETWEEN ? AND ? AND i.status <> 'anulada' GROUP BY i.status"),
  ]);
  // ---- Livro de ponto / pessoas / departamentos / quilómetros ----
  const TE_OK = "te.status <> 'rejeitado' AND te.end_at IS NOT NULL";
  const TE_DEPT = 'COALESCE(s.department_id, (SELECT MIN(pd.department_id) FROM person_departments pd WHERE pd.person_id = te.person_id))';
  const svRange = "s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY) AND a.status = 'marcado'";
  const [pTime, pEvents, pKm, dTime, dEvents, dKm, kmMonth, kmVehicle] = await Promise.all([
    q(`SELECT te.person_id AS id, COUNT(DISTINCT DATE(te.start_at)) AS days, COALESCE(SUM(${MIN}), 0) / 60 AS hours,
              COALESCE(SUM(CASE WHEN te.status = 'aprovado' THEN ${MIN} END), 0) / 60 AS approved
         FROM time_entries te WHERE ${TE_OK} AND ${teRange} GROUP BY te.person_id`),
    q(`SELECT a.person_id AS id, COUNT(DISTINCT s.event_id) AS events, COUNT(DISTINCT DATE(s.start_at)) AS event_days
         FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
        WHERE ${svRange} AND e.status <> 'cancelado' GROUP BY a.person_id`),
    q('SELECT k.person_id AS id, COALESCE(SUM(k.distance), 0) AS km FROM vehicle_km_logs k WHERE k.log_date BETWEEN ? AND ? GROUP BY k.person_id'),
    q(`SELECT ${TE_DEPT} AS id, COUNT(DISTINCT te.person_id, DATE(te.start_at)) AS person_days, COUNT(DISTINCT DATE(te.start_at)) AS days,
              COALESCE(SUM(${MIN}), 0) / 60 AS hours, COUNT(DISTINCT te.person_id) AS people
         FROM time_entries te LEFT JOIN assignments a ON a.id = te.assignment_id LEFT JOIN services s ON s.id = a.service_id
        WHERE ${TE_OK} AND ${teRange} GROUP BY id`),
    q(`SELECT s.department_id AS id, COUNT(DISTINCT s.event_id) AS events, COUNT(DISTINCT DATE(s.start_at)) AS event_days
         FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
        WHERE ${svRange} AND e.status <> 'cancelado' GROUP BY s.department_id`),
    q('SELECT k.department_id AS id, COALESCE(SUM(k.distance), 0) AS km FROM vehicle_km_logs k WHERE k.log_date BETWEEN ? AND ? GROUP BY k.department_id'),
    q("SELECT DATE_FORMAT(k.log_date, '%Y-%m') AS k, COALESCE(SUM(k.distance), 0) AS n FROM vehicle_km_logs k WHERE k.log_date BETWEEN ? AND ? GROUP BY k ORDER BY k"),
    q("SELECT CONCAT(v.name, COALESCE(CONCAT(' · ', v.plate), '')) AS k, COALESCE(SUM(k.distance), 0) AS n FROM vehicle_km_logs k JOIN vehicles v ON v.id = k.vehicle_id WHERE k.log_date BETWEEN ? AND ? GROUP BY v.id ORDER BY n DESC"),
  ]);
  const [allPeople] = await req.tpool.query("SELECT id, CONCAT_WS(' ', first_name, last_name) AS name, type FROM people ORDER BY last_name, first_name");
  const [allDepts] = await req.tpool.query('SELECT id, name FROM departments ORDER BY name');
  const byId = (rows) => new Map(rows.map((r) => [r.id === null ? 0 : r.id, r]));
  const r2 = (n) => Math.round(num(n) * 100) / 100;
  const PT = byId(pTime); const PE = byId(pEvents); const PK = byId(pKm);
  const people = allPeople.map((p) => {
    const t = PT.get(p.id) || {}; const e = PE.get(p.id) || {}; const k = PK.get(p.id) || {};
    return { id: p.id, name: p.name, type: p.type, days: num(t.days), hours: r2(t.hours), approved: r2(t.approved), events: num(e.events), event_days: num(e.event_days), km: num(k.km) };
  }).filter((p) => p.days || p.events || p.km).sort((a, b) => b.hours - a.hours || b.events - a.events);
  const DT = byId(dTime); const DE = byId(dEvents); const DK = byId(dKm);
  const departments = [...allDepts, { id: 0, name: 'Sem departamento' }].map((d) => {
    const t = DT.get(d.id) || {}; const e = DE.get(d.id) || {}; const k = DK.get(d.id) || {};
    return { id: d.id, name: d.name, people: num(t.people), days: num(t.days), person_days: num(t.person_days), hours: r2(t.hours), events: num(e.events), event_days: num(e.event_days), km: num(k.km) };
  }).filter((d) => d.days || d.events || d.km);

  const norm = (rows) => rows.map((r) => ({ ...r, n: Math.round(num(r.n) * 100) / 100, ...(r.hours !== undefined ? { hours: Math.round(num(r.hours) * 10) / 10 } : {}) }));
  res.json({
    from, to, byStatus: norm(byStatus), byMonth: norm(byMonth), byType: norm(byType), topClients: norm(topClients), byDept: norm(byDept),
    people, departments, kmByMonth: norm(kmMonth), kmByVehicle: norm(kmVehicle),
    topPeople: norm(topPeople), expByCat: norm(expByCat).map((r) => ({ ...r, k: (EXP_CATS.find(([c]) => c === r.k) || [, r.k])[1] })), assignStats: norm(assignStats), billing: norm(billing),
  });
}));

// =====================================================================
//  EXPORTAÇÕES PARA EXCEL (.xlsx formatado)
// =====================================================================
const ST_T = { registado: 'Por aprovar', aprovado: 'Aprovado', rejeitado: 'Recusado' };
const ST_X = { pendente: 'Por aprovar', aprovada: 'Aprovada', rejeitada: 'Recusada', paga: 'Paga' };
const ST_I = { rascunho: 'Rascunho', emitida: 'Emitida', paga: 'Paga', anulada: 'Anulada' };
const ST_E = { orcamento: 'Orçamento', planeado: 'Planeado', confirmado: 'Confirmado', concluido: 'Concluído', cancelado: 'Cancelado', rascunho: 'Rascunho' };
const ACT_T = { evento: 'Evento', viagem: 'Viagem', conducao: 'Condução', trabalho: 'Armazém / escritório' };
const KIND_T = { ponto: 'Ponto', servico: 'Serviço', manual: 'Manual' };
const catName = (c) => (EXP_CATS.find(([k]) => k === c) || [, c])[1];
const stampNow = () => { const n = nowLocal(); return `${fmtD(n.slice(0, 10))} ${n.slice(11, 16)}`; };
const subtitleFor = (req, from, to, extra) => [req.tenant.name, from ? `${fmtD(from)} a ${fmtD(to)}` : '', extra, `exportado em ${stampNow()}`].filter(Boolean).join(' · ');

// Folha de resumo: agrupa por uma coluna e soma outras
function summarySheet(name, title, sub, groupHeader, rows, groupFn, sums) {
  const m = new Map();
  for (const r of rows) {
    const k = groupFn(r); if (!m.has(k)) m.set(k, sums.map(() => 0).concat([0]));
    const acc = m.get(k); sums.forEach((sm, i) => { acc[i] += Number(sm.value(r)) || 0; }); acc[sums.length] += 1;
  }
  return {
    name, title, subtitle: sub,
    columns: [{ header: groupHeader, type: 'text', total: 'label' }, { header: 'Registos', type: 'int', total: 'sum' }, ...sums.map((sm) => ({ header: sm.header, type: sm.type, total: 'sum' }))],
    rows: [...m].sort((x, y) => String(x[0]).localeCompare(String(y[0]), 'pt')).map(([k, acc]) => [k, acc[sums.length], ...acc.slice(0, sums.length)]),
  };
}

router.get('/export/:name', ah(async (req, res) => {
  const { from, to } = period(req, 31);
  const me = await myPerson(req);
  const name = String(req.params.name).replace(/\.(csv|xlsx)$/, '');
  const stamp = `${from}_${to}`;
  const all = isMgr(req) && req.query.scope !== 'mine';
  const sub = subtitleFor(req, from, to, all ? '' : (me ? 'os meus registos' : ''));

  if (name === 'horas') {
    const [rows] = await req.tpool.execute(
      `${TE_SELECT} WHERE te.start_at >= ? AND te.start_at < DATE_ADD(?, INTERVAL 1 DAY) ${all ? '' : 'AND te.person_id = ?'} ORDER BY person, te.start_at`,
      all ? [from, to] : [from, to, me ? me.id : 0]);
    const data = rows.map((r) => [r.person, r.start_at.slice(0, 10), r.start_at.slice(11), r.end_at ? r.end_at.slice(11) : '', r.break_minutes || null, r.end_at ? num(r.minutes) : null,
      r.activity ? ACT_T[r.activity] : KIND_T[r.kind], r.event_code ? `${r.event_code} · ${r.event_title}` : '', r.vehicle || '', r.note || '']);
    return sendXlsx(res, `horas_${stamp}.xlsx`, { sheets: [
      { name: 'Horas', title: 'Registo de horas', subtitle: sub,
        columns: [{ header: 'Pessoa', type: 'text', total: 'label' }, { header: 'Data', type: 'date' }, { header: 'Entrada', type: 'time' }, { header: 'Saída', type: 'time' },
          { header: 'Pausa (min)', type: 'int' }, { header: 'Horas', type: 'duration', total: 'sum' }, { header: 'Tipo', type: 'text' }, { header: 'Evento', type: 'text' },
          { header: 'Viatura', type: 'text' }, { header: 'Nota', type: 'text' }],
        rows: data, notes: ['Horas em h:mm, já descontadas as pausas. Os totais acompanham os filtros.'] },
      summarySheet('Resumo por pessoa', 'Horas por pessoa', sub, 'Pessoa', rows.filter((r) => r.end_at && r.status !== 'rejeitado'), (r) => r.person, [
        { header: 'Horas', type: 'duration', value: (r) => num(r.minutes) },
      ]),
    ] });
  }
  if (name === 'despesas') {
    const [rows] = await req.tpool.execute(`${EXP_SELECT} WHERE x.spent_on BETWEEN ? AND ? ${all ? '' : 'AND x.person_id = ?'} ORDER BY person, x.spent_on`,
      all ? [from, to] : [from, to, me ? me.id : 0]);
    return sendXlsx(res, `despesas_${stamp}.xlsx`, { sheets: [
      { name: 'Despesas', title: 'Despesas', subtitle: sub,
        columns: [{ header: 'Pessoa', type: 'text', total: 'label' }, { header: 'Data', type: 'date' }, { header: 'Categoria', type: 'text' }, { header: 'Descrição', type: 'text' },
          { header: 'Km', type: 'num1' }, { header: 'Valor', type: 'money', total: 'sum' }, { header: 'Evento', type: 'text' }, { header: 'Estado', type: 'status' }, { header: 'Fatura', type: 'text' }],
        rows: rows.map((r) => [r.person, r.spent_on, catName(r.category), r.description || '', r.km === null ? null : num(r.km), num(r.amount),
          r.event_code ? `${r.event_code} · ${r.event_title}` : '', ST_X[r.status] || r.status, r.file_id ? 'Sim' : 'Não']) },
      summarySheet('Por categoria', 'Despesas por categoria', sub, 'Categoria', rows.filter((r) => r.status !== 'rejeitada'), (r) => catName(r.category), [
        { header: 'Valor', type: 'money', value: (r) => num(r.amount) }]),
      summarySheet('Por pessoa', 'Despesas por pessoa', sub, 'Pessoa', rows.filter((r) => r.status !== 'rejeitada'), (r) => r.person, [
        { header: 'Valor', type: 'money', value: (r) => num(r.amount) },
        { header: 'Aprovado', type: 'money', value: (r) => (['aprovada', 'paga'].includes(r.status) ? num(r.amount) : 0) }]),
    ] });
  }
  if (name === 'faturacao') {
    if (!isFin(req)) return forbid(res);
    const [rows] = await req.tpool.execute(
      `SELECT i.code, CONCAT_WS(' ', p.first_name, p.last_name) AS person, ${DF('i.period_from')} AS pf, ${DF('i.period_to')} AS pt, i.hours, i.days, i.amount_work, i.amount_expenses, i.total, i.status, i.external_number, ${DF('i.paid_at')} AS paid
         FROM invoices i JOIN people p ON p.id = i.person_id WHERE i.period_to >= ? AND i.period_from <= ? ORDER BY i.code`, [from, to]);
    return sendXlsx(res, `faturacao_${stamp}.xlsx`, { sheets: [{ name: 'Faturação', title: 'Faturação de freelancers e prestadores', subtitle: sub,
      columns: [{ header: 'Documento', type: 'text', total: 'label' }, { header: 'Pessoa', type: 'text' }, { header: 'De', type: 'date' }, { header: 'Até', type: 'date' },
        { header: 'Horas', type: 'num', total: 'sum' }, { header: 'Dias', type: 'num1', total: 'sum' }, { header: 'Trabalho', type: 'money', total: 'sum' },
        { header: 'Despesas', type: 'money', total: 'sum' }, { header: 'Total', type: 'money', total: 'sum' }, { header: 'Estado', type: 'status' },
        { header: 'N.º fatura/recibo', type: 'text' }, { header: 'Pago em', type: 'date' }],
      rows: rows.map((r) => [r.code, r.person, r.pf, r.pt, num(r.hours), num(r.days), num(r.amount_work), num(r.amount_expenses), num(r.total), ST_I[r.status] || r.status, r.external_number || '', r.paid]) }] });
  }
  if (name === 'eventos') {
    if (!isMgr(req)) return forbid(res);
    const [rows] = await req.tpool.execute(
      `SELECT e.code, e.title, e.status, e.event_type, ${DTF('e.start_at')} AS s, ${DTF('e.end_at')} AS f, c.name AS client, l.name AS location,
              (SELECT COALESCE(SUM(sv.needed), 0) FROM services sv WHERE sv.event_id = e.id) AS needed,
              (SELECT COUNT(*) FROM assignments a JOIN services sv ON sv.id = a.service_id WHERE sv.event_id = e.id AND a.status = 'marcado') AS booked
         FROM events e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN locations l ON l.id = e.location_id
        WHERE e.start_at >= ? AND e.start_at < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY e.start_at`, [from, to]);
    return sendXlsx(res, `eventos_${stamp}.xlsx`, { sheets: [{ name: 'Eventos', title: 'Eventos', subtitle: sub,
      columns: [{ header: 'Código', type: 'text', total: 'label' }, { header: 'Evento', type: 'text' }, { header: 'Estado', type: 'status' }, { header: 'Tipo', type: 'text' },
        { header: 'Início', type: 'datetime' }, { header: 'Fim', type: 'datetime' }, { header: 'Cliente', type: 'text' }, { header: 'Local', type: 'text' },
        { header: 'Pessoas necessárias', type: 'int', total: 'sum' }, { header: 'Marcadas', type: 'int', total: 'sum' }, { header: 'Em falta', type: 'int', total: 'sum' }],
      rows: rows.map((r) => [r.code, r.title, ST_E[r.status] || r.status, r.event_type || '', r.s, r.f, r.client || '', r.location || '', num(r.needed), num(r.booked), Math.max(0, num(r.needed) - num(r.booked)) || null]) }] });
  }
  if (name === 'quilometros') {
    const [rows] = await req.tpool.execute(
      `SELECT ${DF('k.log_date')} AS d, v.name AS vehicle, v.plate, CONCAT_WS(' ', p.first_name, p.last_name) AS person, dp.name AS dept,
              e.code AS event_code, k.odometer_start, k.odometer_end, k.distance, k.note
         FROM vehicle_km_logs k JOIN vehicles v ON v.id = k.vehicle_id JOIN people p ON p.id = k.person_id
         LEFT JOIN departments dp ON dp.id = k.department_id LEFT JOIN events e ON e.id = k.event_id
        WHERE k.log_date BETWEEN ? AND ? ${all ? '' : 'AND k.person_id = ?'} ORDER BY k.log_date, v.name`, all ? [from, to] : [from, to, me ? me.id : 0]);
    const kmVal = (r) => num(r.distance);
    return sendXlsx(res, `quilometros_${stamp}.xlsx`, { sheets: [
      { name: 'Quilómetros', title: 'Folha de quilómetros', subtitle: sub,
        columns: [{ header: 'Data', type: 'date', total: 'label' }, { header: 'Viatura', type: 'text' }, { header: 'Matrícula', type: 'text' }, { header: 'Motorista', type: 'text' },
          { header: 'Departamento', type: 'text' }, { header: 'Evento', type: 'text' }, { header: 'Km início', type: 'int' }, { header: 'Km fim', type: 'int' },
          { header: 'Km feitos', type: 'int', total: 'sum' }, { header: 'Nota', type: 'text' }],
        rows: rows.map((r) => [r.d, r.vehicle, r.plate || '', r.person, r.dept || '', r.event_code || '', r.odometer_start, r.odometer_end, r.distance, r.note || '']) },
      summarySheet('Por viatura', 'Quilómetros por viatura', sub, 'Viatura', rows, (r) => `${r.vehicle}${r.plate ? ' · ' + r.plate : ''}`, [{ header: 'Km', type: 'int', value: kmVal }]),
      summarySheet('Por motorista', 'Quilómetros por motorista', sub, 'Motorista', rows, (r) => r.person, [{ header: 'Km', type: 'int', value: kmVal }]),
      summarySheet('Por departamento', 'Quilómetros por departamento', sub, 'Departamento', rows, (r) => r.dept || 'Sem departamento', [{ header: 'Km', type: 'int', value: kmVal }]),
    ] });
  }
  res.status(404).json({ error: 'NOT_FOUND' });
}));

// Tabelas montadas no ecrã (banco de horas, estatísticas) → Excel formatado
const TABLE_TYPES = new Set(['text', 'int', 'num', 'num1', 'money', 'duration', 'hours', 'date', 'datetime', 'time', 'pct', 'status']);
router.post('/export/table', ah(async (req, res) => {
  const b = req.body || {};
  const sheets = (Array.isArray(b.sheets) ? b.sheets : []).slice(0, 8).map((sh) => {
    const columns = (Array.isArray(sh.columns) ? sh.columns : []).slice(0, 30).map((c) => ({
      header: str(c.header, 60) || '—', type: TABLE_TYPES.has(c.type) ? c.type : 'text', total: ['sum', 'label'].includes(c.total) ? c.total : undefined }));
    const rows = (Array.isArray(sh.rows) ? sh.rows : []).slice(0, 5000).map((r) => columns.map((c, i) => {
      const v = Array.isArray(r) ? r[i] : null;
      if (v === null || v === undefined) return null;
      if (typeof v === 'number') return Number.isFinite(v) ? v : null;
      return String(v).slice(0, 500);
    }));
    return { name: str(sh.name, 31), title: str(sh.title, 120), subtitle: subtitleFor(req, null, null, str(sh.subtitle, 160)), columns, rows };
  }).filter((sh) => sh.columns.length);
  if (!sheets.length) return bad(res, 'Nada para exportar.');
  await audit(req, 'TABLE_EXPORTED', { title: sheets[0].title });
  sendXlsx(res, `${(str(b.filename, 60) || 'avcrew').replace(/[^\w.-]+/g, '_')}.xlsx`, { sheets });
}));

module.exports = router;
