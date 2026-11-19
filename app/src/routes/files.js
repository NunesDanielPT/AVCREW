'use strict';
// Ficheiros: documentos de eventos, documentos de registos (certificados) e de instruções de serviço
const express = require('express');
const F = require('../files');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const MANAGE = 50;
const CATEGORIES = [['projeto', 'Projeto'], ['ficha_tecnica', 'Ficha técnica'], ['rider', 'Rider'], ['planta', 'Planta / layout'], ['horario', 'Horário / alinhamento'], ['contrato', 'Contrato / orçamento'], ['outro', 'Outro']];
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pid = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

async function myPersonId(req) {
  const [[p]] = await req.tpool.execute('SELECT id FROM people WHERE user_id = ?', [req.user.id]);
  return p ? p.id : null;
}

// Departamentos em que a pessoa está escalada (solicitado/marcado) num evento; null = não está no evento
async function myEventDepartments(req, eventId) {
  const me = await myPersonId(req);
  if (!me) return null;
  const [rows] = await req.tpool.execute(
    `SELECT DISTINCT s.department_id FROM assignments a JOIN services s ON s.id = a.service_id
      WHERE s.event_id = ? AND a.person_id = ? AND a.status IN ('solicitado','marcado')`, [eventId, me]);
  return rows.length ? rows.map((r) => r.department_id) : null;
}

// Pode esta pessoa ver este ficheiro?
async function canSee(req, f) {
  if (req.user.role_level >= MANAGE) return true;
  if (req.user.finance && (f.scope === 'expense' || f.scope === 'invoice')) return true;
  if (f.scope === 'instruction') return true;
  if (f.scope === 'event') {
    if (f.visibility !== 'equipa') return false;
    const depts = await myEventDepartments(req, f.scope_id);
    if (!depts) return false;
    // Sem departamento = toda a equipa; com departamento = quem trabalha nesse departamento
    // (escalados num serviço "geral" também vêem tudo o que é da equipa)
    return !f.department_id || depts.includes(f.department_id) || depts.includes(null);
  }
  if (f.scope === 'expense') {
    if (f.uploaded_by === req.user.id) return true;
    const [[x]] = await req.tpool.execute(
      'SELECT 1 AS ok FROM expenses x JOIN people p ON p.id = x.person_id WHERE x.file_id = ? AND p.user_id = ?', [f.id, req.user.id]);
    return !!x;
  }
  if (f.scope === 'invoice') {
    if (f.uploaded_by === req.user.id) return true;
    const [[fi]] = await req.tpool.execute(
      'SELECT 1 AS ok FROM freelancer_invoices x JOIN people p ON p.id = x.person_id WHERE x.file_id = ? AND p.user_id = ?', [f.id, req.user.id]);
    if (fi) return true;
    const [[i]] = await req.tpool.execute(
      "SELECT 1 AS ok FROM invoices i JOIN people p ON p.id = i.person_id WHERE i.file_id = ? AND p.user_id = ? AND i.status <> 'rascunho'", [f.id, req.user.id]);
    return !!i;
  }
  if (f.scope === 'record') {
    const [[c]] = await req.tpool.execute(
      'SELECT 1 AS ok FROM certificates c JOIN people p ON p.id = c.person_id WHERE c.file_id = ? AND p.user_id = ?', [f.id, req.user.id]);
    return !!c;
  }
  return false;
}

router.get('/files-meta', (req, res) => res.json({ categories: CATEGORIES, maxMB: F.MAX_SIZE / 1048576, types: Object.keys(F.TYPES) }));

// Carregar: corpo binário; metadados na query (?scope=event&scopeId=1&name=rider.pdf&category=rider…)
router.post('/files', ah(async (req, res) => {
  const scope = ['event', 'record', 'instruction', 'expense', 'invoice'].includes(req.query.scope) ? req.query.scope : null;
  if (!scope) return res.status(400).json({ error: 'VALIDATION', message: 'Destino inválido.' });
  // Recibos de despesas: qualquer utilizador; documentos de faturação: Moderação e Admin; resto: responsáveis
  let need = scope === 'expense' ? 0 : scope === 'invoice' ? 60 : MANAGE;
  // Faturas: também os próprios freelancers/prestadores (para enviarem as suas)
  if (scope === 'invoice' && req.user.finance) need = 0;
  if (scope === 'invoice' && req.user.role_level < 60 && need) {
    const [[p]] = await req.tpool.execute("SELECT type FROM people WHERE user_id = ?", [req.user.id]);
    if (p && ['freelancer', 'prestador'].includes(p.type)) need = 0;
  }
  if (req.user.role_level < need) return res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
  const scopeId = ['record', 'expense', 'invoice'].includes(scope) ? null : pid(req.query.scopeId);
  if (scope === 'event') {
    const [[e]] = scopeId ? await req.tpool.execute('SELECT id FROM events WHERE id = ?', [scopeId]) : [[]];
    if (!e) return res.status(404).json({ error: 'NOT_FOUND', message: 'Evento não encontrado.' });
  }
  if (scope === 'instruction') {
    const [[i]] = scopeId ? await req.tpool.execute('SELECT id FROM instructions WHERE id = ?', [scopeId]) : [[]];
    if (!i) return res.status(404).json({ error: 'NOT_FOUND', message: 'Instrução não encontrada.' });
  }
  const category = CATEGORIES.some(([c]) => c === req.query.category) ? req.query.category : (scope === 'event' ? 'outro' : null);
  const dept = pid(req.query.department);
  if (dept) {
    const [[d]] = await req.tpool.execute('SELECT id FROM departments WHERE id = ?', [dept]);
    if (!d) return res.status(400).json({ error: 'VALIDATION', message: 'Departamento inválido.' });
  }
  const visibility = req.query.visibility === 'responsaveis' ? 'responsaveis' : 'equipa';

  let saved;
  try {
    saved = await F.receive(req, req.tenant.id, str(req.query.name, 255));
  } catch (err) {
    return res.status(err.status || 500).json({ error: 'UPLOAD_FAILED', message: err.message || 'Falha no carregamento.' });
  }
  const [r] = await req.tpool.execute(
    `INSERT INTO files (uuid, scope, scope_id, title, category, department_id, visibility, original_name, ext, mime, size, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [saved.uuid, scope, scopeId, str(req.query.title, 200) || null, category, dept, visibility, saved.original, saved.ext, saved.mime, saved.size, req.user.id]);
  await tenantAudit(req.tpool, req, 'FILE_UPLOADED', { userId: req.user.id, username: req.user.username, details: { id: r.insertId, scope, scopeId, name: saved.original } });
  res.status(201).json({ ok: true, id: r.insertId, original_name: saved.original, size: saved.size, ext: saved.ext });
}));

async function loadFile(req, res) {
  const id = pid(req.params.id);
  const [[f]] = id ? await req.tpool.execute('SELECT * FROM files WHERE id = ?', [id]) : [[]];
  if (!f) { res.status(404).json({ error: 'NOT_FOUND', message: 'Ficheiro não encontrado.' }); return null; }
  return f;
}

router.get('/files/:id', ah(async (req, res) => {
  const f = await loadFile(req, res); if (!f) return;
  if (!(await canSee(req, f))) return res.status(403).json({ error: 'FORBIDDEN', message: 'Sem acesso a este ficheiro.' });
  F.send(res, req.tenant.id, f, req.query.download === '1');
}));

router.put('/files/:id', ah(async (req, res) => {
  if (req.user.role_level < MANAGE) return res.status(403).json({ error: 'FORBIDDEN' });
  const f = await loadFile(req, res); if (!f) return;
  const b = req.body || {};
  const dept = b.department_id ? pid(b.department_id) : null;
  await req.tpool.execute('UPDATE files SET title = ?, category = ?, department_id = ?, visibility = ? WHERE id = ?', [
    str(b.title, 200) || null,
    CATEGORIES.some(([c]) => c === b.category) ? b.category : f.category,
    dept, b.visibility === 'responsaveis' ? 'responsaveis' : 'equipa', f.id]);
  res.json({ ok: true });
}));

router.delete('/files/:id', ah(async (req, res) => {
  if (req.user.role_level < MANAGE) return res.status(403).json({ error: 'FORBIDDEN' });
  const f = await loadFile(req, res); if (!f) return;
  await req.tpool.execute('DELETE FROM files WHERE id = ?', [f.id]);
  F.remove(req.tenant.id, f.uuid);
  await tenantAudit(req.tpool, req, 'FILE_DELETED', { userId: req.user.id, username: req.user.username, details: { id: f.id, name: f.original_name } });
  res.json({ ok: true });
}));

// Documentos de um evento (filtrados pelo que cada um pode ver)
router.get('/events/:id/files', ah(async (req, res) => {
  const eventId = pid(req.params.id);
  if (!eventId) return res.status(404).json({ error: 'NOT_FOUND' });
  const [rows] = await req.tpool.execute(
    `SELECT f.id, f.scope, f.scope_id, f.title, f.category, f.department_id, d.name AS department, f.visibility,
            f.original_name, f.ext, f.size, f.created_at, u.full_name AS uploaded_by
       FROM files f LEFT JOIN departments d ON d.id = f.department_id LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.scope = 'event' AND f.scope_id = ? ORDER BY f.category, f.created_at DESC`, [eventId]);
  const visible = [];
  for (const f of rows) if (await canSee(req, f)) visible.push(f);
  res.json({ files: visible, categories: CATEGORIES, canManage: req.user.role_level >= MANAGE });
}));

module.exports = router;
