'use strict';
// Painel do SUPER ADMIN (plataforma): autenticação e gestão das empresas
const express = require('express');
const rateLimit = require('express-rate-limit');
const cfg = require('../config');
const { pool } = require('../db');
const { verifyPassword, issueCsrfToken, platformAudit } = require('../security');
const { attemptLogin, markLoginSuccess, startSession, changePassword, destroySessions } = require('../auth-core');
const T = require('../tenants');
const { requirePlatformAdmin } = require('../middleware');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'TOO_MANY_REQUESTS', message: 'Demasiadas tentativas. Tente novamente mais tarde.' },
});

const adminAudit = (req) => (action, o = {}) =>
  platformAudit(req, action, { adminId: o.userId ?? (req.admin && req.admin.id), username: o.username, tenantId: o.tenantId, details: o.details });

// ---------- Autenticação ----------
router.post('/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const audit = adminAudit(req);
    const r = await attemptLogin({ db: pool, table: 'platform_admins', username, password, audit });
    if (!r.ok) return res.status(r.status).json(r.body);

    await markLoginSuccess(pool, 'platform_admins', r.user.id, req.ip);
    await audit('LOGIN_SUCCESS', { userId: r.user.id, username });
    const csrfToken = await startSession(req, { type: 'platform', adminId: r.user.id });
    res.json({ ok: true, mustChangePassword: !!r.user.must_change_password, csrfToken });
  } catch (err) { next(err); }
});

router.post('/auth/logout', requirePlatformAdmin, async (req, res) => {
  await adminAudit(req)('LOGOUT', { username: req.admin.username });
  req.session.destroy(() => {
    res.clearCookie('avcrew_sid', { path: '/' });
    res.json({ ok: true });
  });
});

router.post('/auth/change-password', requirePlatformAdmin, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const r = await changePassword({
      db: pool, table: 'platform_admins', user: req.admin, currentPassword, newPassword, audit: adminAudit(req),
    });
    if (!r.ok) return res.status(r.status).json(r.body);
    await destroySessions({ type: 'platform', exceptSessionId: req.sessionID });
    const csrfToken = await startSession(req, { type: 'platform', adminId: req.admin.id });
    res.json({ ok: true, csrfToken });
  } catch (err) { next(err); }
});

router.get('/me', requirePlatformAdmin, (req, res) => {
  const a = req.admin;
  res.json({
    id: a.id, username: a.username, fullName: a.full_name, email: a.email,
    role: { code: 'superadmin', name: 'Super Admin', level: 100 },
    mustChangePassword: !!a.must_change_password,
    baseDomain: cfg.baseDomain || null,
    csrfToken: issueCsrfToken(req),
  });
});

// ---------- Empresas ----------
router.use('/tenants', requirePlatformAdmin);

router.get('/tenants', async (req, res, next) => {
  try { res.json({ tenants: await T.listTenants(), baseDomain: cfg.baseDomain || null }); } catch (err) { next(err); }
});

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/tenants', async (req, res, next) => {
  try {
    const b = req.body || {};
    const name = str(b.name, 150);
    const slug = T.normalizeSlug(b.slug);
    const nif = str(b.nif, 20);
    const contactEmail = str(b.contactEmail, 190).toLowerCase();
    const admin = {
      fullName: str(b.adminFullName, 150),
      username: str(b.adminUsername, 64).toLowerCase(),
      email: str(b.adminEmail, 190).toLowerCase(),
    };

    const errs = [];
    if (name.length < 2) errs.push('Indique o nome da empresa.');
    const slugErr = T.validateSlug(slug); if (slugErr) errs.push(slugErr);
    if (nif && !/^[0-9A-Za-z]{5,20}$/.test(nif)) errs.push('NIF inválido.');
    if (contactEmail && !EMAIL_RE.test(contactEmail)) errs.push('Email de contacto inválido.');
    if (admin.fullName.length < 2) errs.push('Indique o nome do administrador da empresa.');
    if (!/^[a-z0-9._-]{3,64}$/.test(admin.username)) errs.push('Utilizador do administrador: 3–64 caracteres (letras, números, . _ -).');
    if (admin.email && !EMAIL_RE.test(admin.email)) errs.push('Email do administrador inválido.');
    if (errs.length) return res.status(400).json({ error: 'VALIDATION', message: errs.join(' ') });

    if (await T.getTenantBySlug(slug)) {
      return res.status(409).json({ error: 'SLUG_TAKEN', message: 'Já existe uma empresa com esse código.' });
    }

    const { id, tempPassword } = await T.createTenant({ name, slug, nif, contactEmail, admin }, req.admin.id);
    await adminAudit(req)('TENANT_CREATED', { username: req.admin.username, tenantId: id, details: { slug, name } });
    res.status(201).json({
      ok: true, id, slug,
      loginUrl: cfg.baseDomain ? `https://${slug}.${cfg.baseDomain}/login` : null,
      admin: { username: admin.username, tempPassword },
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'SLUG_TAKEN', message: 'Já existe uma empresa com esse código.' });
    next(err);
  }
});

async function loadTenant(req, res) {
  const id = parseInt(req.params.id, 10);
  const t = Number.isInteger(id) ? await T.getTenantById(id) : null;
  if (!t || t.status === 'deleted' || t.status === 'provisioning') {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Empresa não encontrada.' });
    return null;
  }
  return t;
}

router.post('/tenants/:id/status', async (req, res, next) => {
  try {
    const t = await loadTenant(req, res); if (!t) return;
    const status = req.body && req.body.status;
    if (!['active', 'suspended'].includes(status)) return res.status(400).json({ error: 'VALIDATION' });
    await T.setTenantStatus(t, status);
    await adminAudit(req)(status === 'suspended' ? 'TENANT_SUSPENDED' : 'TENANT_ACTIVATED',
      { username: req.admin.username, tenantId: t.id, details: { slug: t.slug } });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/tenants/:id/export', async (req, res, next) => {
  try {
    const t = await loadTenant(req, res); if (!t) return;
    const payload = await T.exportTenant(t);
    await adminAudit(req)('TENANT_EXPORTED', { username: req.admin.username, tenantId: t.id, details: { slug: t.slug } });
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Disposition', `attachment; filename="avcrew_${t.slug}_${stamp}.json"`);
    res.set('Cache-Control', 'no-store');
    res.type('application/json').send(JSON.stringify(payload, null, 2));
  } catch (err) { next(err); }
});

// Apagar exige escrever o código da empresa E a password do Super Admin
router.post('/tenants/:id/delete', async (req, res, next) => {
  try {
    const t = await loadTenant(req, res); if (!t) return;
    const { confirmSlug, password } = req.body || {};
    if (confirmSlug !== t.slug) {
      return res.status(400).json({ error: 'CONFIRM_MISMATCH', message: 'O código escrito não corresponde ao da empresa.' });
    }
    const [[row]] = await pool.execute('SELECT password_hash FROM platform_admins WHERE id = ?', [req.admin.id]);
    if (!row || !(await verifyPassword(row.password_hash, String(password || '')))) {
      await adminAudit(req)('TENANT_DELETE_DENIED', { username: req.admin.username, tenantId: t.id });
      return res.status(400).json({ error: 'BAD_PASSWORD', message: 'Password incorrecta.' });
    }
    await T.deleteTenant(t);
    await adminAudit(req)('TENANT_DELETED', { username: req.admin.username, tenantId: t.id, details: { slug: t.slug, name: t.name, db: t.db_name } });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
