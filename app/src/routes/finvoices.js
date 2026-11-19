'use strict';
// Faturas enviadas pelos freelancers/prestadores (uma fatura pode cobrir vários eventos);
// Moderação e Admin marcam "Em análise", "Paga" ou "Recusada".
const express = require('express');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { notifyUsers, usersFinance, sendDirectEmail } = require('../notify');
const { decrypt } = require('../crypto');
const { todayLocal } = require('../localtime');
const { sendXlsx } = require('../xlsx');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const FIN = 60;
const isFin = (req) => req.user.role_level >= FIN || !!req.user.finance;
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
            u.full_name AS decided_by, fi.created_at, fi.emailed_at,
            (SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = fi.person_id) AS photo_v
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
  await notifyUsers(req, await usersFinance(req.tpool), {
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
  let emailed = null;
  if (b.email === true) emailed = await emailInvoice(req, id, str(b.message, 1500));
  if (b.status !== fi.status) {
    await notifyUsers(req, [fi.user_id], {
      email: !emailed || !emailed.ok,
      kind: `finvoice_${b.status}`, key: `finvoice:${id}:${b.status}`,
      title: b.status === 'paga' ? `Fatura paga ✔ ${eur(fi.amount)}` : b.status === 'recusada' ? `Fatura recusada: n.º ${fi.number}` : `Fatura em análise: n.º ${fi.number}`,
      body: note || `N.º ${fi.number}`, link: '#/faturas',
    }, req.user.id);
  }
  res.json({ ok: true, emailed });
}));

// ---------- Email ao freelancer com o estado da fatura (paga / em análise / recusada) ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
async function emailInvoice(req, id, message) {
  const [[fi]] = await req.tpool.execute(
    `SELECT fi.id, fi.number, fi.amount, fi.status, fi.status_note, ${DF('fi.paid_at')} AS paid_at, ${DF('fi.issue_date')} AS issue_date,
            p.first_name, COALESCE(NULLIF(p.email, ''), u.email) AS email
       FROM freelancer_invoices fi JOIN people p ON p.id = fi.person_id LEFT JOIN users u ON u.id = p.user_id WHERE fi.id = ?`, [id]);
  if (!fi) return { ok: false, message: 'Fatura não encontrada.' };
  if (!fi.email || !EMAIL_RE.test(fi.email)) return { ok: false, message: 'Esta pessoa não tem email registado.' };
  const d = (x) => (x ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : '');
  const T = {
    paga: { title: `Fatura n.º ${fi.number} paga`, body: `Olá ${fi.first_name},\n\nInformamos que a sua fatura n.º ${fi.number} de ${d(fi.issue_date)}, no valor de ${eur(fi.amount)}, foi paga${fi.paid_at ? ` em ${d(fi.paid_at)}` : ''}.` },
    em_analise: { title: `Fatura n.º ${fi.number} em análise`, body: `Olá ${fi.first_name},\n\nRecebemos a sua fatura n.º ${fi.number} de ${d(fi.issue_date)}, no valor de ${eur(fi.amount)}. Está em análise.` },
    recusada: { title: `Fatura n.º ${fi.number} recusada`, body: `Olá ${fi.first_name},\n\nA sua fatura n.º ${fi.number} de ${d(fi.issue_date)}, no valor de ${eur(fi.amount)}, não foi aceite.${fi.status_note ? `\nMotivo: ${fi.status_note}` : ''}\n\nPode corrigir e enviar de novo na plataforma.` },
  }[fi.status];
  const body = `${T.body}${message ? `\n\n${message}` : ''}\n\nObrigado,\n${req.tenant.name}`;
  try {
    await sendDirectEmail(req, fi.email, { title: T.title, body, link: '#/faturas', linkLabel: 'Ver as minhas faturas', replyTo: req.user.email || undefined });
  } catch (err) {
    return { ok: false, message: err.code === 'DEMO' ? 'Na demo não são enviados emails (numa conta real o freelancer recebia agora o aviso).' : err.code === 'SMTP_DISABLED' ? 'O envio de email não está configurado (Definições → Email).' : 'Não foi possível enviar o email. Tente mais tarde.' };
  }
  await req.tpool.execute('UPDATE freelancer_invoices SET emailed_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
  await audit(req, 'FREELANCER_INVOICE_EMAILED', { id, status: fi.status });
  return { ok: true, to: fi.email.replace(/^(.).*?(@.*)$/, '$1•••$2') };
}

router.post('/finvoices/:id/email', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  if (!id) return res.status(404).json({ error: 'NOT_FOUND' });
  const r = await emailInvoice(req, id, str((req.body || {}).message, 1500));
  if (!r.ok) return bad(res, r.message);
  res.json(r);
}));

// ---------- Freelancers/prestadores: lista e ficha financeira ----------
const COND_COLS = 'p.rate_type, p.hourly_rate, p.daily_rate, p.overtime_rate, p.day_hours, p.km_rate, p.weekly_hours, p.work_schedule, p.conditions_note';
const nn = (v) => (v === null || v === undefined ? null : num(v));
const condOut = (p) => ({
  rate_type: p.rate_type, hourly_rate: nn(p.hourly_rate), daily_rate: nn(p.daily_rate),
  overtime_rate: nn(p.overtime_rate), day_hours: nn(p.day_hours),
  km_rate: nn(p.km_rate), weekly_hours: nn(p.weekly_hours),
  work_schedule: p.work_schedule || '', conditions_note: p.conditions_note || '',
});
const PHOTO_V = '(SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = p.id) AS photo_v';

router.get('/finvoices/people', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const [rows] = await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type, p.company_name, p.is_active, ${PHOTO_V},
            (SELECT COUNT(*) FROM freelancer_invoices fi WHERE fi.person_id = p.id) AS n_invoices,
            (SELECT COALESCE(SUM(fi.amount), 0) FROM freelancer_invoices fi WHERE fi.person_id = p.id AND fi.status = 'em_analise') AS em_analise,
            (SELECT COALESCE(SUM(fi.amount), 0) FROM freelancer_invoices fi WHERE fi.person_id = p.id AND fi.status = 'paga') AS paga,
            (SELECT ${DF('MAX(fi.issue_date)')} FROM freelancer_invoices fi WHERE fi.person_id = p.id) AS last_invoice
       FROM people p WHERE p.type IN ('freelancer','prestador') ORDER BY p.is_active DESC, p.first_name, p.last_name`);
  res.json({ people: rows.map((r) => ({ ...r, n_invoices: num(r.n_invoices), em_analise: num(r.em_analise), paga: num(r.paga) })) });
}));

router.get('/finvoices/person/:id', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[p]] = id ? await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type, p.company_name, p.email, p.phone, p.nif_enc, p.iban_enc, p.is_active, ${PHOTO_V}, ${COND_COLS}
       FROM people p WHERE p.id = ?`, [id]) : [[]];
  if (!p) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pessoa não encontrada.' });
  const invoices = await listInvoices(req.tpool, ['fi.person_id = ?'], [id]);
  // Eventos dos últimos 12 meses em que trabalhou e que ainda não estão em nenhuma fatura (aceite ou em análise)
  const [pending] = await req.tpool.execute(
    `SELECT e.id, e.code, e.title, ${DF('MIN(s.start_at)')} AS start_d, ${DF('MAX(s.end_at)')} AS end_d
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
      WHERE a.person_id = ? AND a.status = 'marcado' AND e.status <> 'cancelado' AND s.start_at >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH) AND s.start_at < CURDATE()
        AND NOT EXISTS (SELECT 1 FROM freelancer_invoice_events fie JOIN freelancer_invoices fi ON fi.id = fie.invoice_id
                         WHERE fie.event_id = e.id AND fi.person_id = ? AND fi.status <> 'recusada')
      GROUP BY e.id, e.code, e.title ORDER BY MIN(s.start_at) DESC LIMIT 100`, [id, id]);
  const sum = (st) => invoices.filter((i) => i.status === st).reduce((s, i) => s + i.amount, 0);
  const dec = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };
  const { nif_enc, iban_enc, ...rest } = p;
  await audit(req, 'FINANCE_PERSON_VIEWED', { person: id });
  res.json({
    person: { ...rest, ...condOut(p), nif: dec(nif_enc), iban: dec(iban_enc) },
    invoices, pendingEvents: pending,
    totals: { em_analise: sum('em_analise'), paga: sum('paga'), recusada: sum('recusada'), count: invoices.length },
  });
}));

// ---------- Pessoas & condições acordadas (Moderação, Admin e Financeiro) ----------
router.get('/finance/people', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const [rows] = await req.tpool.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.type, p.company_name, p.is_active, ${PHOTO_V}, ${COND_COLS},
            (SELECT GROUP_CONCAT(d.name ORDER BY d.name SEPARATOR ', ') FROM person_departments pd JOIN departments d ON d.id = pd.department_id WHERE pd.person_id = p.id) AS departments
       FROM people p ORDER BY p.is_active DESC, p.first_name, p.last_name`);
  res.json({ people: rows.map((p) => ({ id: p.id, name: p.name, type: p.type, company_name: p.company_name, is_active: !!p.is_active, photo_v: p.photo_v, departments: p.departments, ...condOut(p) })) });
}));

const decOrNull = (v, max) => {
  if (v === null || v === undefined || v === '') return { v: null };
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= max ? { v: Math.round(n * 1000) / 1000 } : { err: true };
};
router.put('/finance/people/:id/conditions', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[p]] = id ? await req.tpool.execute('SELECT id, user_id FROM people WHERE id = ?', [id]) : [[]];
  if (!p) return res.status(404).json({ error: 'NOT_FOUND' });
  // Ninguém altera as próprias condições (excepto o Admin)
  if (p.user_id === req.user.id && req.user.role_level < 80) return bad(res, 'Não pode alterar as suas próprias condições.');
  const b = req.body || {};
  const rateType = ['hora', 'dia'].includes(b.rate_type) ? b.rate_type : null;
  if (!rateType) return bad(res, 'Forma de pagamento inválida.');
  const LBL = { hourly_rate: 'Valor por hora', daily_rate: 'Valor por dia', overtime_rate: 'Valor da hora extra', day_hours: 'Horas incluídas no dia', km_rate: 'Valor por km', weekly_hours: 'Horas semanais' };
  const lim = { hourly_rate: 9999, daily_rate: 99999, overtime_rate: 9999, day_hours: 24, km_rate: 99, weekly_hours: 80 };
  const vals = {};
  for (const [k, max] of Object.entries(lim)) {
    const r = decOrNull(b[k], max);
    if (r.err) return bad(res, `${LBL[k]}: valor inválido.`);
    vals[k] = r.v;
  }
  await req.tpool.execute(
    `UPDATE people SET rate_type = ?, hourly_rate = ?, daily_rate = ?, overtime_rate = ?, day_hours = ?, km_rate = ?, weekly_hours = ?,
            work_schedule = ?, conditions_note = ? WHERE id = ?`,
    [rateType, vals.hourly_rate, vals.daily_rate, vals.overtime_rate, vals.day_hours, vals.km_rate, vals.weekly_hours,
      str(b.work_schedule, 150) || null, str(b.conditions_note, 1000) || null, id]);
  await audit(req, 'PERSON_CONDITIONS_UPDATED', { person: id });
  res.json({ ok: true });
}));

// Vista por evento: cada evento com os freelancers que lá trabalharam e o estado da faturação de cada um
router.get('/finvoices/by-event', ah(async (req, res) => {
  if (!isFin(req)) return forbid(res);
  const to = validDate(req.query.to) ? req.query.to : todayLocal();
  const from = validDate(req.query.from) ? req.query.from : addMonths(to, -3);
  const [rows] = await req.tpool.execute(
    `SELECT e.id AS event_id, e.code, e.title, ${DF('e.start_at')} AS start_d, ${DF('e.end_at')} AS end_d, c.name AS client,
            p.id AS person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, p.type,
            (SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = p.id) AS photo_v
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
    ev.people.push({ id: r.person_id, name: r.person, type: r.type, photo_v: r.photo_v, invoices: inv, state });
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
