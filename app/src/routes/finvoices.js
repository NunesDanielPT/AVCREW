'use strict';
// Faturas enviadas pelos freelancers/prestadores (uma fatura pode cobrir vários eventos);
// Moderação e Admin marcam "Em análise", "Paga" ou "Recusada".
const express = require('express');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { notifyUsers, usersWithLevel } = require('../notify');
const { todayLocal } = require('../localtime');
const { sendXlsx } = require('../xlsx');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const FIN = 60;
const isFin = (req) => req.user.role_level >= FIN;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => DATE_RE.test(s || '') && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pid = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });
const forbid = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const eur = (n) => `${num(n).toFixed(2).replace('.', ',')} €`;
const DF = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const STATUS = { em_analise: 'Em análise', paga: 'Paga', recusada: 'Recusada' };
const audit = (req, action, details) => tenantAudit(req.tpool, req, action, { userId: req.user.id, username: req.user.username, details });
const addMonths = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

async function me(req) {
  const [[p]] = await req.tpool.execute("SELECT id, type, CONCAT_WS(' ', first_name, last_name) AS name FROM people WHERE user_id = ?", [req.user.id]);
  return p || null;
}
const canSubmit = (p) => p && ['freelancer', 'prestador'].includes(p.type);

// Lista de faturas com os eventos de cada uma
async function listInvoices(db, where, params) {
  const [rows] = await db.execute(
    `SELECT fi.id, fi.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, p.type, p.company_name, fi.number, ${DF('fi.issue_date')} AS issue_date,
            fi.amount, fi.notes, fi.file_id, f.original_name AS file_name, f.mime AS file_mime, fi.status, fi.status_note, ${DF('fi.paid_at')} AS paid_at,
            u.full_name AS decided_by, fi.created_at
       FROM freelancer_invoices fi JOIN people p ON p.id = fi.person_id LEFT JOIN files f ON f.id = fi.file_id LEFT JOIN users u ON u.id = fi.decided_by
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY fi.issue_date DESC, fi.id DESC LIMIT 1000`, params);
  if (!rows.length) return [];
  const [evs] = await db.query(
    `SELECT fie.invoice_id, e.id, e.code, e.title, ${DF('e.start_at')} AS start_d, ${DF('e.end_at')} AS end_d
       FROM freelancer_invoice_events fie JOIN events e ON e.id = fie.event_id WHERE fie.invoice_id IN (?) ORDER BY e.start_at`, [rows.map((r) => r.id)]);
  return rows.map((r) => ({ ...r, amount: num(r.amount), events: evs.filter((e) => e.invoice_id === r.id).map(({ invoice_id, ...e }) => e) }));
}

// Eventos em que a pessoa trabalhou (serviços marcados), para escolher na fatura
router.get('/finvoices/my-events', ah(async (req, res) => {
  const p = await me(req);
  if (!p) return res.json({ events: [], canSubmit: false });
  const to = validDate(req.query.to) ? req.query.to : todayLocal();
  const from = validDate(req.query.from) ? req.query.from : addMonths(to, -6);
  const [events] = await req.tpool.execute(
    `SELECT e.id, e.code, e.title, ${DF('MIN(s.start_at)')} AS start_d, ${DF('MAX(s.end_at)')} AS end_d,
            (SELECT GROUP_CONCAT(fi.status) FROM freelancer_invoice_events fie JOIN freelancer_invoices fi ON fi.id = fie.invoice_id
              WHERE fie.event_id = e.id AND fi.person_id = ? AND fi.status <> 'recusada') AS invoiced
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
      WHERE a.person_id = ? AND a.status = 'marcado' AND e.status <> 'cancelado' AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY) AND s.end_at >= ?
      GROUP BY e.id, e.code, e.title ORDER BY MIN(s.start_at) DESC LIMIT 300`, [p.id, p.id, to, from]);
  res.json({ events, canSubmit: canSubmit(p), from, to });
}));

router.get('/finvoices', ah(async (req, res) => {
  const p = await me(req);
  const all = isFin(req) && req.query.scope !== 'mine';
  const where = []; const params = [];
  if (!all) { where.push('fi.person_id = ?'); params.push(p ? p.id : 0); }
  if (STATUS[req.query.status]) { where.push('fi.status = ?'); params.push(req.query.status); }
  if (all && pid(req.query.person)) { where.push('fi.person_id = ?'); params.push(pid(req.query.person)); }
  if (pid(req.query.event)) { where.push('EXISTS (SELECT 1 FROM freelancer_invoice_events x WHERE x.invoice_id = fi.id AND x.event_id = ?)'); params.push(pid(req.query.event)); }
  if (validDate(req.query.from) && validDate(req.query.to)) { where.push('fi.issue_date BETWEEN ? AND ?'); params.push(req.query.from, req.query.to); }
  const invoices = await listInvoices(req.tpool, where, params);
  const sum = (st) => invoices.filter((i) => st.includes(i.status)).reduce((s, i) => s + i.amount, 0);
  res.json({ invoices, totals: { em_analise: sum(['em_analise']), paga: sum(['paga']) }, canManage: isFin(req), canSubmit: canSubmit(p), statuses: STATUS });
}));

async function validate(req, b, p) {
  const number = str(b.number, 60);
  if (!number) return { err: 'Indique o número da fatura / recibo.' };
  if (!validDate(b.issue_date) || b.issue_date > todayLocal()) return { err: 'Data da fatura inválida.' };
  const amount = Number(String(b.amount ?? '').replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) return { err: 'Valor inválido.' };
  const fileId = b.file_id ? pid(b.file_id) : null;
  if (!fileId) return { err: 'Junte a fatura (fotografia ou PDF).' };
  const [[f]] = await req.tpool.execute("SELECT id, uploaded_by FROM files WHERE id = ? AND scope = 'invoice'", [fileId]);
  if (!f || (f.uploaded_by !== req.user.id && !isFin(req))) return { err: 'Ficheiro inválido.' };
  const ids = [...new Set((Array.isArray(b.event_ids) ? b.event_ids : []).map(pid).filter(Boolean))].slice(0, 200);
  if (!ids.length) return { err: 'Escolha pelo menos um evento a que a fatura se refere.' };
  // Só eventos em que a pessoa trabalhou
  const [ok] = await req.tpool.query(
    `SELECT DISTINCT s.event_id FROM assignments a JOIN services s ON s.id = a.service_id
      WHERE a.person_id = ? AND a.status = 'marcado' AND s.event_id IN (?)`, [p.id, ids]);
  if (ok.length !== ids.length) return { err: 'Há eventos escolhidos em que não trabalhou.' };
  return { v: { number, issue_date: b.issue_date, amount: Math.round(amount * 100) / 100, notes: str(b.notes, 500) || null, file_id: fileId, event_ids: ids } };
}

async function saveEvents(conn, invoiceId, ids) {
  await conn.execute('DELETE FROM freelancer_invoice_events WHERE invoice_id = ?', [invoiceId]);
  if (ids.length) await conn.query('INSERT INTO freelancer_invoice_events (invoice_id, event_id) VALUES ?', [ids.map((e) => [invoiceId, e])]);
}

router.post('/finvoices', ah(async (req, res) => {
  const p = await me(req);
  if (!canSubmit(p)) return bad(res, 'Só freelancers e prestadores de serviços enviam faturas.');
  const { v, err } = await validate(req, req.body || {}, p);
  if (err) return bad(res, err);
  const conn = await req.tpool.getConnection();
  let id;
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      'INSERT INTO freelancer_invoices (person_id, number, issue_date, amount, notes, file_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [p.id, v.number, v.issue_date, v.amount, v.notes, v.file_id, req.user.id]);
    id = r.insertId;
    await saveEvents(conn, id, v.event_ids);
    await conn.commit();
  } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
  await audit(req, 'FREELANCER_INVOICE_SUBMITTED', { id, amount: v.amount, events: v.event_ids.length });
  await notifyUsers(req, await usersWithLevel(req.tpool, FIN), {
    kind: 'finvoice_new', key: `finvoice:${id}:new`, title: `Nova fatura de ${p.name}: ${eur(v.amount)}`,
    body: `N.º ${v.number} · ${v.event_ids.length} evento(s)`, link: '#/freelancers',
  }, req.user.id);
  res.status(201).json({ ok: true, id });
}));

async function loadOwn(req, res) {
  const id = pid(req.params.id);
  const [[fi]] = id ? await req.tpool.execute('SELECT fi.*, p.user_id FROM freelancer_invoices fi JOIN people p ON p.id = fi.person_id WHERE fi.id = ?', [id]) : [[]];
  if (!fi) { res.status(404).json({ error: 'NOT_FOUND', message: 'Fatura não encontrada.' }); return null; }
  if (fi.user_id !== req.user.id && !isFin(req)) { forbid(res); return null; }
  if (!isFin(req) && fi.status !== 'em_analise') { bad(res, 'Esta fatura já foi tratada e não pode ser alterada.'); return null; }
  return fi;
}

router.put('/finvoices/:id', ah(async (req, res) => {
  const fi = await loadOwn(req, res); if (!fi) return;
  const [[p]] = await req.tpool.execute('SELECT id, type FROM people WHERE id = ?', [fi.person_id]);
  const { v, err } = await validate(req, req.body || {}, p);
  if (err) return bad(res, err);
  const conn = await req.tpool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('UPDATE freelancer_invoices SET number = ?, issue_date = ?, amount = ?, notes = ?, file_id = ? WHERE id = ?',
      [v.number, v.issue_date, v.amount, v.notes, v.file_id, fi.id]);
    await saveEvents(conn, fi.id, v.event_ids);
    await conn.commit();
  } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
  await audit(req, 'FREELANCER_INVOICE_UPDATED', { id: fi.id });
  res.json({ ok: true });
}));

router.delete('/finvoices/:id', ah(async (req, res) => {
  const fi = await loadOwn(req, res); if (!fi) return;
  if (fi.status === 'paga') return bad(res, 'Não é possível apagar uma fatura paga.');
  await req.tpool.execute('DELETE FROM freelancer_invoices WHERE id = ?', [fi.id]);
  await audit(req, 'FREELANCER_INVOICE_DELETED', { id: fi.id });
  res.json({ ok: true });
}));

// Estado: em análise / paga / recusada (Moderação e Admin)
router.post('/finvoices/:id/status', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  const b = req.body || {};
  if (!STATUS[b.status]) return bad(res, 'Estado inválido.');
  const [[fi]] = id ? await req.tpool.execute('SELECT fi.*, p.user_id FROM freelancer_invoices fi JOIN people p ON p.id = fi.person_id WHERE fi.id = ?', [id]) : [[]];
  if (!fi) return res.status(404).json({ error: 'NOT_FOUND' });
  const paidAt = b.status === 'paga' ? (validDate(b.paid_at) ? b.paid_at : todayLocal()) : null;
  const note = str(b.note, 500) || null;
  await req.tpool.execute('UPDATE freelancer_invoices SET status = ?, status_note = ?, paid_at = ?, decided_by = ?, decided_at = UTC_TIMESTAMP() WHERE id = ?',
    [b.status, note, paidAt, req.user.id, id]);
  await audit(req, 'FREELANCER_INVOICE_STATUS', { id, status: b.status });
  if (b.status !== fi.status) {
    await notifyUsers(req, [fi.user_id], {
      kind: `finvoice_${b.status}`, key: `finvoice:${id}:${b.status}`,
      title: b.status === 'paga' ? `Fatura paga ✔ ${eur(fi.amount)}` : b.status === 'recusada' ? `Fatura recusada: n.º ${fi.number}` : `Fatura em análise: n.º ${fi.number}`,
      body: note || `N.º ${fi.number}`, link: '#/faturas',
    }, req.user.id);
  }
  res.json({ ok: true });
}));

// Vista por evento: cada evento com os freelancers que lá trabalharam e o estado da faturação de cada um
router.get('/finvoices/by-event', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const to = validDate(req.query.to) ? req.query.to : todayLocal();
  const from = validDate(req.query.from) ? req.query.from : addMonths(to, -3);
  const [rows] = await req.tpool.execute(
    `SELECT e.id AS event_id, e.code, e.title, ${DF('e.start_at')} AS start_d, ${DF('e.end_at')} AS end_d, c.name AS client,
            p.id AS person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, p.type
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id JOIN people p ON p.id = a.person_id
       LEFT JOIN clients c ON c.id = e.client_id
      WHERE a.status = 'marcado' AND p.type IN ('freelancer','prestador') AND e.status <> 'cancelado'
        AND e.start_at < DATE_ADD(?, INTERVAL 1 DAY) AND e.end_at >= ?
      GROUP BY e.id, e.code, e.title, e.start_at, e.end_at, c.name, p.id, p.first_name, p.last_name, p.type
      ORDER BY e.start_at DESC, person LIMIT 3000`, [to, from]);
  const eventIds = [...new Set(rows.map((r) => r.event_id))];
  let links = [];
  if (eventIds.length) {
    [links] = await req.tpool.query(
      `SELECT fie.event_id, fi.id, fi.person_id, fi.number, fi.amount, fi.status, ${DF('fi.paid_at')} AS paid_at,
              (SELECT COUNT(*) FROM freelancer_invoice_events z WHERE z.invoice_id = fi.id) AS n_events
         FROM freelancer_invoice_events fie JOIN freelancer_invoices fi ON fi.id = fie.invoice_id WHERE fie.event_id IN (?)`, [eventIds]);
  }
  const events = [];
  for (const r of rows) {
    let ev = events.find((e) => e.id === r.event_id);
    if (!ev) { ev = { id: r.event_id, code: r.code, title: r.title, start_d: r.start_d, end_d: r.end_d, client: r.client, people: [] }; events.push(ev); }
    const inv = links.filter((l) => l.event_id === r.event_id && l.person_id === r.person_id && l.status !== 'recusada')
      .map((l) => ({ id: l.id, number: l.number, amount: num(l.amount), status: l.status, paid_at: l.paid_at, shared: num(l.n_events) > 1 }));
    const state = !inv.length ? 'sem_fatura' : inv.every((i) => i.status === 'paga') ? 'paga' : 'em_analise';
    ev.people.push({ id: r.person_id, name: r.person, type: r.type, invoices: inv, state });
  }
  res.json({ from, to, events });
}));

// Excel com todas as faturas (Moderação e Admin)
router.get('/finvoices/export.xlsx', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const where = []; const params = [];
  if (validDate(req.query.from) && validDate(req.query.to)) { where.push('fi.issue_date BETWEEN ? AND ?'); params.push(req.query.from, req.query.to); }
  const inv = await listInvoices(req.tpool, where, params);
  const fmt = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
  sendXlsx(res, `faturas_freelancers_${todayLocal()}.xlsx`, { sheets: [{
    name: 'Faturas', title: 'Faturas de freelancers e prestadores',
    subtitle: `${req.tenant.name}${req.query.from ? ` · ${fmt(req.query.from)} a ${fmt(req.query.to)}` : ''}`,
    columns: [{ header: 'Freelancer', type: 'text', total: 'label' }, { header: 'N.º fatura', type: 'text' }, { header: 'Data', type: 'date' }, { header: 'Valor', type: 'money', total: 'sum' },
      { header: 'Estado', type: 'status' }, { header: 'Pago em', type: 'date' }, { header: 'Eventos', type: 'text' }, { header: 'Notas', type: 'text' }],
    rows: inv.map((i) => [i.person, i.number, i.issue_date, i.amount, STATUS[i.status], i.paid_at, i.events.map((e) => `${e.code} ${e.title}`).join('; '), i.notes || '']),
  }] });
}));

module.exports = router;
