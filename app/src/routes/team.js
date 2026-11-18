'use strict';
// Equipa: férias e ausências, tarefas e instruções de serviço
const express = require('express');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { notifyUsers, usersWithLevel } = require('../notify');
const vac = require('../vacation');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const MANAGE = 50;
const isMgr = (req) => req.user.role_level >= MANAGE;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pid = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });
const forbid = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
const validDate = (s) => DATE_RE.test(s || '') && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const fmt = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
const audit = (req, action, details) => tenantAudit(req.tpool, req, action, { userId: req.user.id, username: req.user.username, details });
const D = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;

const ABS_KINDS = [['ferias', 'Férias'], ['folga', 'Folga'], ['baixa', 'Baixa médica'], ['formacao', 'Formação'], ['indisponivel', 'Indisponível'], ['outro', 'Outro']];
const kindLabel = (k) => (ABS_KINDS.find(([v]) => v === k) || [, k])[1];

async function myPerson(req) {
  const [[p]] = await req.tpool.execute("SELECT id, CONCAT_WS(' ', first_name, last_name) AS name FROM people WHERE user_id = ?", [req.user.id]);
  return p || null;
}

// Utilizadores activos (para atribuir tarefas)
router.get('/team/users', ah(async (req, res) => {
  if (!isMgr(req)) return res.json({ users: [{ id: req.user.id, name: req.user.full_name }] });
  const [users] = await req.tpool.query('SELECT id, full_name AS name FROM users WHERE is_active = 1 ORDER BY full_name');
  res.json({ users });
}));

// =================== FÉRIAS E AUSÊNCIAS ===================
router.get('/absences', ah(async (req, res) => {
  const me = await myPerson(req);
  const scope = isMgr(req) ? (req.query.scope || 'all') : 'mine';
  const where = []; const params = [];
  if (scope === 'mine') { where.push('a.person_id = ?'); params.push(me ? me.id : 0); }
  if (scope === 'pending') where.push("a.status = 'pedido'");
  if (validDate(req.query.from) && validDate(req.query.to)) { where.push('a.start_date <= ? AND a.end_date >= ?'); params.push(req.query.to, req.query.from); }
  else if (req.query.period !== 'all') where.push('a.end_date >= DATE_SUB(UTC_DATE(), INTERVAL 7 DAY)');
  const [rows] = await req.tpool.execute(
    `SELECT a.id, a.person_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person, a.kind, a.status, a.note, a.decision_note,
            ${D('a.start_date')} AS start_date, ${D('a.end_date')} AS end_date, DATEDIFF(a.end_date, a.start_date) + 1 AS days, a.half_day,
            du.full_name AS decided_by, a.decided_at, a.created_at
       FROM absences a JOIN people p ON p.id = a.person_id LEFT JOIN users du ON du.id = a.decided_by
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY a.status = 'pedido' DESC, a.start_date LIMIT 300`, params);
  const cfg = await vac.getConfig(req.tpool);
  for (const a of rows) a.workdays = Object.values(vac.absenceDays(a, cfg)).reduce((x, y) => x + y, 0);
  res.json({ absences: rows, kinds: ABS_KINDS, canManage: isMgr(req), myPersonId: me ? me.id : null });
}));

router.post('/absences', ah(async (req, res) => {
  const b = req.body || {};
  const me = await myPerson(req);
  let personId = pid(b.person_id) || (me && me.id);
  if (!personId) return bad(res, 'A sua conta não está ligada a uma ficha de pessoa.');
  const forOther = !me || personId !== me.id;
  if (forOther && !isMgr(req)) return forbid(res);
  if (!ABS_KINDS.some(([k]) => k === b.kind)) return bad(res, 'Tipo inválido.');
  if (!validDate(b.start_date) || !validDate(b.end_date)) return bad(res, 'Datas inválidas.');
  if (b.end_date < b.start_date) return bad(res, 'A data de fim tem de ser depois do início.');
  const [[p]] = await req.tpool.execute("SELECT id, user_id, type, CONCAT_WS(' ', first_name, last_name) AS name FROM people WHERE id = ?", [personId]);
  if (!p) return bad(res, 'Pessoa não encontrada.');
  const halfDay = b.half_day === true && b.start_date === b.end_date && ['ferias', 'folga', 'formacao', 'outro'].includes(b.kind);
  const span = (new Date(b.end_date) - new Date(b.start_date)) / 864e5;
  if (span > 366) return bad(res, 'Período demasiado longo (máximo 1 ano).');

  // Sobreposição com outra ausência activa da mesma pessoa
  const [[ov]] = await req.tpool.execute(
    "SELECT COUNT(*) AS n FROM absences WHERE person_id = ? AND status IN ('pedido','aprovado') AND start_date <= ? AND end_date >= ?",
    [personId, b.end_date, b.start_date]);
  if (ov.n) return bad(res, 'Já existe uma ausência (pedida ou aprovada) nesse período.');

  // Férias: só dias úteis e dentro do saldo disponível (funcionários)
  let vacationInfo = null;
  if (b.kind === 'ferias') {
    const cfg = await vac.getConfig(req.tpool);
    const by = vac.absenceDays({ start_date: b.start_date, end_date: b.end_date, half_day: halfDay }, cfg);
    const requested = Object.values(by).reduce((x, y) => x + y, 0);
    if (!requested) return bad(res, 'O período escolhido não tem dias úteis (fins de semana/feriados).');
    if (p.type === 'funcionario') {
      for (const [y, n] of Object.entries(by)) {
        const [bal] = await vac.balances(req.tpool, Number(y), [personId], cfg);
        if (bal && n > bal.available) {
          const msg = `${forOther ? p.name + ' só tem' : 'Só tem'} ${bal.available} dia(s) de férias disponíveis em ${y} e está a pedir ${n}.`;
          if (!(forOther && isMgr(req) && b.force === true)) return res.status(400).json({ error: 'VACATION_BALANCE', message: msg, available: bal.available, requested: n, canForce: forOther && isMgr(req) });
        }
      }
    }
    vacationInfo = { requested };
  }

  // Um responsável a registar para outra pessoa → fica logo aprovado
  const approved = forOther && isMgr(req);
  const [r] = await req.tpool.execute(
    `INSERT INTO absences (person_id, kind, start_date, end_date, half_day, status, note, decided_by, decided_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${approved ? 'UTC_TIMESTAMP()' : 'NULL'}, ?)`,
    [personId, b.kind, b.start_date, b.end_date, halfDay ? 1 : 0, approved ? 'aprovado' : 'pedido', str(b.note, 500) || null, approved ? req.user.id : null, req.user.id]);
  await audit(req, 'ABSENCE_CREATED', { id: r.insertId, person: personId, approved, forced: b.force === true, days: vacationInfo && vacationInfo.requested });

  // Escalas já marcadas no período (aviso)
  const [conflicts] = await req.tpool.execute(
    `SELECT e.code, e.title, DATE_FORMAT(s.start_at, '%d/%m %H:%i') AS start
       FROM assignments a JOIN services s ON s.id = a.service_id JOIN events e ON e.id = s.event_id
      WHERE a.person_id = ? AND a.status IN ('solicitado','marcado') AND DATE(s.start_at) <= ? AND DATE(s.end_at) >= ?`,
    [personId, b.end_date, b.start_date]);

  const label = `${kindLabel(b.kind)} de ${fmt(b.start_date)} a ${fmt(b.end_date)}${halfDay ? ' (meio dia)' : ''}${vacationInfo ? ` · ${vacationInfo.requested} dia(s) úteis` : ''}`;
  if (approved) {
    await notifyUsers(req, [p.user_id], { kind: 'absence_approved', key: `absence:${r.insertId}:approved`, title: `Ausência registada: ${kindLabel(b.kind)}`, body: label, link: '#/ausencias' }, req.user.id);
  } else {
    await notifyUsers(req, await usersWithLevel(req.tpool, MANAGE), {
      kind: 'absence_request', key: `absence:${r.insertId}:request`, title: `Pedido de ausência: ${p.name}`,
      body: `${label}${b.note ? ` — “${str(b.note, 200)}”` : ''}${conflicts.length ? ` ⚠ Tem ${conflicts.length} serviço(s) marcados nesse período.` : ''}`, link: '#/ausencias',
    }, req.user.id);
  }
  res.status(201).json({ ok: true, id: r.insertId, status: approved ? 'aprovado' : 'pedido', conflicts, days: vacationInfo && vacationInfo.requested });
}));

// =================== SALDO DE FÉRIAS ===================
const yearOf = (v) => { const y = Number(v); return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : new Date().getUTCFullYear(); };

// O meu saldo (ou de uma pessoa, para responsáveis)
router.get('/vacation', ah(async (req, res) => {
  const year = yearOf(req.query.year);
  const me = await myPerson(req);
  const personId = isMgr(req) && pid(req.query.person) ? pid(req.query.person) : (me && me.id);
  if (!personId) return res.json({ year, applies: false });
  const cfg = await vac.getConfig(req.tpool);
  const [bal] = await vac.balances(req.tpool, year, [personId], cfg);
  res.json({ year, applies: !!bal, balance: bal || null, holidays: [...vac.holidays(year, cfg).entries()].map(([date, name]) => ({ date, name })) });
}));

// Contar dias úteis de um período (pré-visualização no formulário)
router.get('/vacation/count', ah(async (req, res) => {
  if (!validDate(req.query.from) || !validDate(req.query.to) || req.query.to < req.query.from) return res.json({ days: 0, byYear: {} });
  const cfg = await vac.getConfig(req.tpool);
  const byYear = vac.absenceDays({ start_date: req.query.from, end_date: req.query.to, half_day: req.query.half === '1' }, cfg);
  res.json({ days: Object.values(byYear).reduce((x, y) => x + y, 0), byYear });
}));

// Saldos de toda a equipa (funcionários)
router.get('/vacation/team', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const year = yearOf(req.query.year);
  const cfg = await vac.getConfig(req.tpool);
  const rows = (await vac.balances(req.tpool, year, null, cfg)).filter((r) => r.active || r.used || r.pending);
  res.json({ year, rows, config: cfg, canEdit: req.user.role_level >= 60, canConfig: req.user.role_level >= 80 });
}));

// Atribuir dias de férias de uma pessoa num ano (Moderação e Admin)
router.put('/vacation/allowance', ah(async (req, res) => {
  if (req.user.role_level < 60) return forbid(res);
  const b = req.body || {};
  const personId = pid(b.person_id); const year = yearOf(b.year);
  const [[p]] = personId ? await req.tpool.execute("SELECT id, user_id, type, CONCAT_WS(' ', first_name, last_name) AS name FROM people WHERE id = ?", [personId]) : [[]];
  if (!p || p.type !== 'funcionario') return bad(res, 'Só funcionários têm saldo de férias.');
  const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')));
  const days = numOrNull(b.days); const carried = numOrNull(b.carried) || 0;
  if (days !== null && (!Number.isFinite(days) || days < 0 || days > 60)) return bad(res, 'Dias de férias inválidos (0 a 60).');
  if (!Number.isFinite(carried) || carried < 0 || carried > 60) return bad(res, 'Dias transitados inválidos (0 a 60).');
  await req.tpool.execute(
    `INSERT INTO vacation_allowances (person_id, year, days, carried, note, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE days = VALUES(days), carried = VALUES(carried), note = VALUES(note), updated_by = VALUES(updated_by)`,
    [personId, year, days === null ? null : Math.round(days * 2) / 2, Math.round(carried * 2) / 2, str(b.note, 300) || null, req.user.id]);
  await audit(req, 'VACATION_ALLOWANCE_SET', { person: personId, year, days, carried });
  const [bal] = await vac.balances(req.tpool, year, [personId]);
  await notifyUsers(req, [p.user_id], { kind: 'vacation_allowance', key: `vac:${personId}:${year}:${bal.total}`, title: `Férias ${year}: ${bal.total} dia(s)`, body: `Disponíveis: ${bal.available}`, link: '#/ausencias', email: false }, req.user.id);
  res.json({ ok: true, balance: bal });
}));

// Regras de férias da empresa (Admin)
router.put('/vacation/settings', ah(async (req, res) => {
  if (req.user.role_level < 80) return forbid(res);
  const b = req.body || {};
  const def = Number(String(b.default_days ?? 22).replace(',', '.'));
  if (!Number.isFinite(def) || def < 0 || def > 60) return bad(res, 'Dias por omissão inválidos.');
  const municipal = str(b.municipal, 5);
  if (municipal && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(municipal)) return bad(res, 'Feriado municipal: use o formato MM-DD (ex.: 06-13).');
  const cfg = { default_days: def, carnaval: b.carnaval === true, municipal, municipal_name: str(b.municipal_name, 60) };
  await req.tpool.execute("INSERT INTO settings (k, v, updated_by) VALUES ('vacation', ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by)",
    [JSON.stringify(cfg), req.user.id]);
  await audit(req, 'VACATION_SETTINGS', cfg);
  res.json({ ok: true, config: cfg });
}));

async function loadAbsence(req, res) {
  const id = pid(req.params.id);
  const [[a]] = id ? await req.tpool.execute(
    `SELECT a.*, ${D('a.start_date')} AS sd, ${D('a.end_date')} AS ed, p.user_id FROM absences a JOIN people p ON p.id = a.person_id WHERE a.id = ?`, [id]) : [[]];
  if (!a) { res.status(404).json({ error: 'NOT_FOUND', message: 'Ausência não encontrada.' }); return null; }
  return a;
}

router.post('/absences/:id/decide', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const a = await loadAbsence(req, res); if (!a) return;
  if (a.user_id === req.user.id && req.user.role_level < 80) return bad(res, 'Não pode aprovar as suas próprias ausências.');
  if (a.status !== 'pedido') return bad(res, 'Este pedido já foi decidido.');
  const approve = req.body && req.body.approve === true;
  const note = str(req.body && req.body.note, 500) || null;
  await req.tpool.execute('UPDATE absences SET status = ?, decision_note = ?, decided_by = ?, decided_at = UTC_TIMESTAMP() WHERE id = ?',
    [approve ? 'aprovado' : 'rejeitado', note, req.user.id, a.id]);
  await audit(req, approve ? 'ABSENCE_APPROVED' : 'ABSENCE_REJECTED', { id: a.id });
  await notifyUsers(req, [a.user_id], {
    kind: approve ? 'absence_approved' : 'absence_rejected', key: `absence:${a.id}:${approve ? 'approved' : 'rejected'}`,
    title: `${kindLabel(a.kind)} ${approve ? 'aprovadas' : 'recusadas'}`.replace('Férias aprovadas', 'Férias aprovadas ✔'),
    body: `${fmt(a.sd)} a ${fmt(a.ed)}${note ? ` — “${note}”` : ''}`, link: '#/ausencias',
  }, req.user.id);
  res.json({ ok: true });
}));

router.post('/absences/:id/cancel', ah(async (req, res) => {
  const a = await loadAbsence(req, res); if (!a) return;
  const own = a.user_id === req.user.id;
  if (!own && !isMgr(req)) return forbid(res);
  if (!['pedido', 'aprovado'].includes(a.status)) return bad(res, 'Esta ausência já não está activa.');
  await req.tpool.execute("UPDATE absences SET status = 'cancelado' WHERE id = ?", [a.id]);
  await audit(req, 'ABSENCE_CANCELLED', { id: a.id });
  if (!own) await notifyUsers(req, [a.user_id], { kind: 'absence_cancelled', key: `absence:${a.id}:cancelled`, title: `Ausência cancelada: ${kindLabel(a.kind)}`, body: `${fmt(a.sd)} a ${fmt(a.ed)}`, link: '#/ausencias' }, req.user.id);
  res.json({ ok: true });
}));

// =================== TAREFAS ===================
const PRIORITIES = ['baixa', 'normal', 'alta'];
const TSTATUS = ['aberta', 'em_curso', 'concluida'];

router.get('/tasks', ah(async (req, res) => {
  const where = []; const params = [];
  const scope = req.query.scope || 'mine';
  if (scope === 'mine') { where.push('(t.assignee_id = ? OR (t.assignee_id IS NULL AND t.created_by = ?))'); params.push(req.user.id, req.user.id); }
  else if (scope === 'created') { where.push('t.created_by = ?'); params.push(req.user.id); }
  else if (scope === 'event') {
    const ev = pid(req.query.eventId);
    if (!ev) return bad(res, 'Evento inválido.');
    if (!isMgr(req)) { where.push('(t.assignee_id = ? OR t.created_by = ?)'); params.push(req.user.id, req.user.id); }
    where.push('t.event_id = ?'); params.push(ev);
  } else if (!isMgr(req)) return forbid(res);
  if (req.query.status === 'open') where.push("t.status <> 'concluida'");
  else if (TSTATUS.includes(req.query.status)) { where.push('t.status = ?'); params.push(req.query.status); }
  const [rows] = await req.tpool.execute(
    `SELECT t.id, t.title, t.description, t.status, t.priority, ${D('t.due_date')} AS due_date, t.assignee_id, au.full_name AS assignee,
            t.event_id, e.code AS event_code, e.title AS event_title, t.created_by, cu.full_name AS creator, t.completed_at, t.created_at
       FROM tasks t LEFT JOIN users au ON au.id = t.assignee_id LEFT JOIN users cu ON cu.id = t.created_by LEFT JOIN events e ON e.id = t.event_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.status = 'concluida', FIELD(t.priority, 'alta', 'normal', 'baixa'), t.due_date IS NULL, t.due_date, t.id DESC LIMIT 300`, params);
  res.json({ tasks: rows, canManage: isMgr(req), me: req.user.id });
}));

async function validateTask(req, b, existing) {
  const v = {
    title: str(b.title, 200),
    description: str(b.description, 5000) || null,
    priority: PRIORITIES.includes(b.priority) ? b.priority : 'normal',
    due_date: b.due_date ? (validDate(b.due_date) ? b.due_date : 'X') : null,
    assignee_id: b.assignee_id ? pid(b.assignee_id) : null,
    event_id: b.event_id ? pid(b.event_id) : null,
  };
  if (v.title.length < 2) return { err: 'Indique a tarefa.' };
  if (v.due_date === 'X') return { err: 'Data limite inválida.' };
  if (v.assignee_id && v.assignee_id !== req.user.id && !isMgr(req)) return { err: 'Só os responsáveis atribuem tarefas a outras pessoas.' };
  if (v.assignee_id) {
    const [[u]] = await req.tpool.execute('SELECT id FROM users WHERE id = ? AND is_active = 1', [v.assignee_id]);
    if (!u) return { err: 'Pessoa inválida.' };
  }
  if (v.event_id) {
    const [[e]] = await req.tpool.execute('SELECT id FROM events WHERE id = ?', [v.event_id]);
    if (!e) return { err: 'Evento inválido.' };
    if (!isMgr(req) && !existing) return { err: 'Só os responsáveis criam tarefas de eventos.' };
  }
  return { v };
}

router.post('/tasks', ah(async (req, res) => {
  const { v, err } = await validateTask(req, req.body || {});
  if (err) return bad(res, err);
  const [r] = await req.tpool.execute(
    'INSERT INTO tasks (title, description, priority, due_date, assignee_id, event_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [v.title, v.description, v.priority, v.due_date, v.assignee_id, v.event_id, req.user.id]);
  await audit(req, 'TASK_CREATED', { id: r.insertId });
  if (v.assignee_id) {
    await notifyUsers(req, [v.assignee_id], {
      kind: 'task_assigned', key: `task:${r.insertId}:assigned`, title: `Nova tarefa: ${v.title}`,
      body: `${v.due_date ? `Até ${fmt(v.due_date)}. ` : ''}Atribuída por ${req.user.full_name}.`, link: '#/tarefas',
    }, req.user.id);
  }
  res.status(201).json({ ok: true, id: r.insertId });
}));

async function loadTask(req, res) {
  const id = pid(req.params.id);
  const [[t]] = id ? await req.tpool.execute('SELECT * FROM tasks WHERE id = ?', [id]) : [[]];
  if (!t) { res.status(404).json({ error: 'NOT_FOUND', message: 'Tarefa não encontrada.' }); return null; }
  return t;
}

router.put('/tasks/:id', ah(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  const isCreator = t.created_by === req.user.id;
  const isAssignee = t.assignee_id === req.user.id;
  const b = req.body || {};
  // O responsável pela tarefa só muda o estado; quem criou (ou um responsável) edita tudo
  if (!(isCreator || isMgr(req))) {
    if (!isAssignee || Object.keys(b).some((k) => k !== 'status')) return forbid(res);
  }
  if (b.status !== undefined && !TSTATUS.includes(b.status)) return bad(res, 'Estado inválido.');
  if (Object.keys(b).length === 1 && b.status) {
    await req.tpool.execute(`UPDATE tasks SET status = ?, completed_at = ${b.status === 'concluida' ? 'UTC_TIMESTAMP()' : 'NULL'} WHERE id = ?`, [b.status, t.id]);
    if (b.status === 'concluida' && t.created_by && t.created_by !== req.user.id) {
      await notifyUsers(req, [t.created_by], { kind: 'task_done', key: `task:${t.id}:done`, title: `Tarefa concluída: ${t.title}`, body: `Por ${req.user.full_name}.`, link: '#/tarefas', email: false }, req.user.id);
    }
    return res.json({ ok: true });
  }
  const { v, err } = await validateTask(req, { ...t, due_date: t.due_date ? new Date(t.due_date).toISOString().slice(0, 10) : null, ...b }, t);
  if (err) return bad(res, err);
  const status = TSTATUS.includes(b.status) ? b.status : t.status;
  await req.tpool.execute(
    `UPDATE tasks SET title = ?, description = ?, priority = ?, due_date = ?, assignee_id = ?, event_id = ?, status = ?,
            completed_at = ${status === 'concluida' ? 'COALESCE(completed_at, UTC_TIMESTAMP())' : 'NULL'} WHERE id = ?`,
    [v.title, v.description, v.priority, v.due_date, v.assignee_id, v.event_id, status, t.id]);
  if (v.assignee_id && v.assignee_id !== t.assignee_id) {
    await notifyUsers(req, [v.assignee_id], { kind: 'task_assigned', key: `task:${t.id}:assigned`, title: `Nova tarefa: ${v.title}`, body: `Atribuída por ${req.user.full_name}.`, link: '#/tarefas' }, req.user.id);
  }
  await audit(req, 'TASK_UPDATED', { id: t.id });
  res.json({ ok: true });
}));

router.delete('/tasks/:id', ah(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  if (t.created_by !== req.user.id && !isMgr(req)) return forbid(res);
  await req.tpool.execute('DELETE FROM tasks WHERE id = ?', [t.id]);
  await audit(req, 'TASK_DELETED', { id: t.id });
  res.json({ ok: true });
}));

// =================== INSTRUÇÕES DE SERVIÇO ===================
// Quem deve ler: departamento NULL = todos; senão quem pertence a esse departamento
async function targetUsers(tpool, deptId) {
  const [rows] = deptId
    ? await tpool.execute(
      `SELECT DISTINCT u.id, u.full_name FROM users u JOIN people p ON p.user_id = u.id JOIN person_departments pd ON pd.person_id = p.id
        WHERE u.is_active = 1 AND pd.department_id = ? ORDER BY u.full_name`, [deptId])
    : await tpool.query('SELECT id, full_name FROM users WHERE is_active = 1 ORDER BY full_name');
  return rows;
}

router.get('/instructions', ah(async (req, res) => {
  const me = await myPerson(req);
  const [myDepts] = me ? await req.tpool.execute('SELECT department_id FROM person_departments WHERE person_id = ?', [me.id]) : [[]];
  const deptIds = myDepts.map((d) => d.department_id);
  const [rows] = await req.tpool.execute(
    `SELECT i.id, i.title, i.body, i.department_id, d.name AS department, i.created_at, i.updated_at, u.full_name AS author,
            (SELECT acked_at FROM instruction_acks k WHERE k.instruction_id = i.id AND k.user_id = ?) AS my_ack,
            (SELECT COUNT(*) FROM instruction_acks k WHERE k.instruction_id = i.id) AS acks
       FROM instructions i LEFT JOIN departments d ON d.id = i.department_id LEFT JOIN users u ON u.id = i.created_by
      WHERE i.is_active = 1 ORDER BY i.created_at DESC`, [req.user.id]);
  const list = isMgr(req) ? rows : rows.filter((i) => !i.department_id || deptIds.includes(i.department_id));
  const [files] = list.length ? await req.tpool.query(
    "SELECT id, scope_id, original_name, ext, size FROM files WHERE scope = 'instruction' AND scope_id IN (?)", [list.map((i) => i.id)]) : [[]];
  for (const i of list) {
    i.files = files.filter((f) => f.scope_id === i.id);
    if (isMgr(req)) i.target = (await targetUsers(req.tpool, i.department_id)).length;
  }
  res.json({ instructions: list, canManage: isMgr(req) });
}));

async function validateInstruction(req, b) {
  const v = { title: str(b.title, 200), body: str(b.body, 20000) || null, department_id: b.department_id ? pid(b.department_id) : null };
  if (v.title.length < 3) return { err: 'Indique o título.' };
  if (v.department_id) {
    const [[d]] = await req.tpool.execute('SELECT id FROM departments WHERE id = ?', [v.department_id]);
    if (!d) return { err: 'Departamento inválido.' };
  }
  return { v };
}

router.post('/instructions', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const { v, err } = await validateInstruction(req, req.body || {});
  if (err) return bad(res, err);
  const [r] = await req.tpool.execute('INSERT INTO instructions (title, body, department_id, created_by) VALUES (?, ?, ?, ?)', [v.title, v.body, v.department_id, req.user.id]);
  await audit(req, 'INSTRUCTION_CREATED', { id: r.insertId });
  const targets = await targetUsers(req.tpool, v.department_id);
  await notifyUsers(req, targets.map((u) => u.id), {
    kind: 'instruction_new', key: `instruction:${r.insertId}:new`, title: `Nova instrução de serviço: ${v.title}`,
    body: 'Leia e confirme a leitura na plataforma.', link: '#/instrucoes',
  }, req.user.id);
  res.status(201).json({ ok: true, id: r.insertId });
}));

router.put('/instructions/:id', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const id = pid(req.params.id);
  const { v, err } = await validateInstruction(req, req.body || {});
  if (err) return bad(res, err);
  const [r] = await req.tpool.execute('UPDATE instructions SET title = ?, body = ?, department_id = ? WHERE id = ?', [v.title, v.body, v.department_id, id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'NOT_FOUND' });
  // Alteração relevante → todos têm de voltar a confirmar
  if (req.body && req.body.resetAcks) await req.tpool.execute('DELETE FROM instruction_acks WHERE instruction_id = ?', [id]);
  await audit(req, 'INSTRUCTION_UPDATED', { id, resetAcks: !!(req.body && req.body.resetAcks) });
  res.json({ ok: true });
}));

router.delete('/instructions/:id', ah(async (req, res) => {
  if (req.user.role_level < 60) return forbid(res);
  const id = pid(req.params.id);
  await req.tpool.execute('UPDATE instructions SET is_active = 0 WHERE id = ?', [id]);
  await audit(req, 'INSTRUCTION_ARCHIVED', { id });
  res.json({ ok: true });
}));

router.post('/instructions/:id/ack', ah(async (req, res) => {
  const id = pid(req.params.id);
  const [[i]] = id ? await req.tpool.execute('SELECT id FROM instructions WHERE id = ? AND is_active = 1', [id]) : [[]];
  if (!i) return res.status(404).json({ error: 'NOT_FOUND' });
  await req.tpool.execute('INSERT IGNORE INTO instruction_acks (instruction_id, user_id) VALUES (?, ?)', [id, req.user.id]);
  await audit(req, 'INSTRUCTION_ACKED', { id });
  res.json({ ok: true });
}));

router.get('/instructions/:id/acks', ah(async (req, res) => {
  if (!isMgr(req)) return forbid(res);
  const id = pid(req.params.id);
  const [[i]] = id ? await req.tpool.execute('SELECT id, department_id FROM instructions WHERE id = ?', [id]) : [[]];
  if (!i) return res.status(404).json({ error: 'NOT_FOUND' });
  const targets = await targetUsers(req.tpool, i.department_id);
  const [acks] = await req.tpool.execute('SELECT user_id, acked_at FROM instruction_acks WHERE instruction_id = ?', [id]);
  const map = new Map(acks.map((a) => [a.user_id, a.acked_at]));
  res.json({ people: targets.map((u) => ({ id: u.id, name: u.full_name, acked_at: map.get(u.id) || null })) });
}));

module.exports = router;
