'use strict';
// API dos Dados base (por empresa): /api/meta, /api/r/:resource, /api/options/:resource
const express = require('express');
const E = require('../data-engine');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { checkTenant } = require('../notifications');

// Recursos com alertas de validade: verifica logo após guardar
const ALERT_RESOURCES = new Set(['vehicles', 'certificates']);
const refreshAlerts = (req) => {
  if (ALERT_RESOURCES.has(req.params.resource)) {
    checkTenant(req.tenant).catch((e) => console.error('[avcrew] Alertas:', e.message));
  }
};

const router = express.Router();
router.use(requireTenantAuth);

const can = (req, r, action) => req.user.role_level >= r.perms[action];

function loadResource(action) {
  return (req, res, next) => {
    const r = E.getResource(req.params.resource);
    if (!r) return res.status(404).json({ error: 'NOT_FOUND' });
    if (!can(req, r, action)) return res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' });
    req.resource = r;
    next();
  };
}

const parseId = (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: 'BAD_ID' }); return null; }
  return id;
};

const dbError = (err, res) => {
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'DUPLICATE', message: 'Já existe um registo com esse valor (ex.: matrícula).' }), true;
  if (err.code === 'ER_ROW_IS_REFERENCED_2') return res.status(409).json({ error: 'IN_USE', message: 'Este registo está a ser usado noutro sítio. Desactive-o em vez de apagar.' }), true;
  return false;
};

const audit = (req, action, id) =>
  tenantAudit(req.tpool, req, action, {
    userId: req.user.id, username: req.user.username,
    details: { resource: req.params.resource, id },
  });

// Metadados: que recursos o utilizador pode ver e como são os formulários
router.get('/meta', async (req, res, next) => {
  try {
    const resources = {};
    for (const [key, r] of Object.entries(E.RESOURCES)) {
      if (!can(req, r, 'view')) continue;
      resources[key] = { ...E.publicMeta(r, req.user.role_level), canEdit: can(req, r, 'edit'), canDelete: can(req, r, 'del') };
    }
    const [departments] = await req.tpool.query('SELECT id, code, name FROM departments WHERE is_active = 1 ORDER BY id');
    res.json({ resources, departments });
  } catch (err) { next(err); }
});

// Sugestões (ex.: capacidades já usadas) — exige poder ver Pessoas
router.get('/suggest/:name', async (req, res, next) => {
  try {
    if (req.user.role_level < E.RESOURCES.people.perms.view) return res.status(403).json({ error: 'FORBIDDEN' });
    const list = await E.suggest(req.tpool, req.params.name);
    if (!list) return res.status(404).json({ error: 'NOT_FOUND' });
    res.json({ items: list });
  } catch (err) { next(err); }
});

router.get('/options/:resource', loadResource('view'), async (req, res, next) => {
  try { res.json({ options: await E.options(req.tpool, req.resource) }); } catch (err) { next(err); }
});

router.get('/r/:resource', loadResource('view'), async (req, res, next) => {
  try {
    const filters = {};
    for (const [k, v] of Object.entries(req.query)) if (k.startsWith('f_') && typeof v === 'string') filters[k.slice(2)] = v;
    res.json(await E.list(req.tpool, req.resource, { q: req.query.q, page: req.query.page, filters, level: req.user.role_level }));
  } catch (err) { next(err); }
});

router.get('/r/:resource/:id', loadResource('view'), async (req, res, next) => {
  try {
    const id = parseId(req, res); if (!id) return;
    const row = await E.get(req.tpool, req.resource, id, req.user.role_level);
    if (!row) return res.status(404).json({ error: 'NOT_FOUND', message: 'Registo não encontrado.' });
    res.json({ record: row });
  } catch (err) { next(err); }
});

router.get('/r/:resource/:id/related', loadResource('view'), async (req, res, next) => {
  try {
    const id = parseId(req, res); if (!id) return;
    const out = await E.related(req.tpool, req.params.resource, id);
    res.json(out || { events: [] });
  } catch (err) { next(err); }
});

router.post('/r/:resource', loadResource('edit'), async (req, res, next) => {
  try {
    const data = await E.validate(req.tpool, req.resource, req.body || {}, { level: req.user.role_level });
    if (data.errors.length) return res.status(400).json({ error: 'VALIDATION', message: data.errors.join(' ') });
    const id = await E.create(req.tpool, req.resource, data, req.user.id);
    await audit(req, 'RECORD_CREATED', id);
    refreshAlerts(req);
    res.status(201).json({ ok: true, id });
  } catch (err) { if (!dbError(err, res)) next(err); }
});

router.put('/r/:resource/:id', loadResource('edit'), async (req, res, next) => {
  try {
    const id = parseId(req, res); if (!id) return;
    const exists = await E.get(req.tpool, req.resource, id);
    if (!exists) return res.status(404).json({ error: 'NOT_FOUND', message: 'Registo não encontrado.' });
    const data = await E.validate(req.tpool, req.resource, req.body || {}, { partialEncrypted: true, level: req.user.role_level });
    if (data.errors.length) return res.status(400).json({ error: 'VALIDATION', message: data.errors.join(' ') });
    await E.update(req.tpool, req.resource, id, data);
    await audit(req, 'RECORD_UPDATED', id);
    refreshAlerts(req);
    res.json({ ok: true });
  } catch (err) { if (!dbError(err, res)) next(err); }
});

router.delete('/r/:resource/:id', loadResource('del'), async (req, res, next) => {
  try {
    const id = parseId(req, res); if (!id) return;
    if (!(await E.remove(req.tpool, req.resource, id))) return res.status(404).json({ error: 'NOT_FOUND' });
    await audit(req, 'RECORD_DELETED', id);
    res.json({ ok: true });
  } catch (err) { if (!dbError(err, res)) next(err); }
});

module.exports = router;
