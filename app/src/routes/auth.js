'use strict';
// Autenticação dos utilizadores das EMPRESAS
const express = require('express');
const rateLimit = require('express-rate-limit');
const { verifyPassword, getDummyHash, issueCsrfToken, tenantAudit } = require('../security');
const { attemptLogin, markLoginSuccess, startSession, changePassword, destroySessions } = require('../auth-core');
const { getTenantBySlug, getTenantPool, normalizeSlug } = require('../tenants');
const { requireTenantAuth } = require('../middleware');
const { logoVersion } = require('../branding');

const router = express.Router();
const FAIL = { error: 'INVALID_CREDENTIALS', message: 'Empresa, utilizador ou password incorrectos.' };

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'TOO_MANY_REQUESTS', message: 'Demasiadas tentativas. Tente novamente mais tarde.' },
});

// Diz à página de login se a empresa já é conhecida pelo endereço (subdomínio)
router.get('/context', async (req, res, next) => {
  try {
    let tenant = null;
    if (req.hostTenantSlug) {
      const t = await getTenantBySlug(req.hostTenantSlug);
      if (t && t.status === 'active') {
        const lv = await logoVersion(getTenantPool(t)).catch(() => null);
        tenant = { name: t.name, slug: t.slug, logo: lv ? `/api/auth/logo?v=${lv}` : null };
      }
    }
    res.json({ tenant, hostHasTenant: !!req.hostTenantSlug });
  } catch (err) { next(err); }
});

router.get('/csrf', (req, res) => res.json({ csrfToken: issueCsrfToken(req) }));

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const slug = req.hostTenantSlug || normalizeSlug(req.body.company);
    const username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    const tenant = slug && slug.length <= 40 ? await getTenantBySlug(slug) : null;
    if (!tenant || tenant.status !== 'active') {
      await verifyPassword(await getDummyHash(), password || 'x'); // tempo constante
      return res.status(401).json(FAIL);
    }

    const tpool = getTenantPool(tenant);
    const audit = (action, o) => tenantAudit(tpool, req, action, o);
    const r = await attemptLogin({ db: tpool, table: 'users', username, password, audit });
    if (!r.ok) return res.status(r.status).json(r.status === 401 || r.status === 400 ? FAIL : r.body);

    await markLoginSuccess(tpool, 'users', r.user.id, req.ip);
    await audit('LOGIN_SUCCESS', { userId: r.user.id, username });
    const csrfToken = await startSession(req, { type: 'tenant', tenantId: tenant.id, userId: r.user.id });
    res.json({ ok: true, mustChangePassword: !!r.user.must_change_password, csrfToken });
  } catch (err) { next(err); }
});

router.post('/logout', requireTenantAuth, async (req, res) => {
  await tenantAudit(req.tpool, req, 'LOGOUT', { userId: req.user.id, username: req.user.username });
  req.session.destroy(() => {
    res.clearCookie('avcrew_sid', { path: '/' });
    res.json({ ok: true });
  });
});

router.post('/change-password', requireTenantAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const r = await changePassword({
      db: req.tpool, table: 'users', user: req.user, currentPassword, newPassword,
      audit: (action, o) => tenantAudit(req.tpool, req, action, o),
    });
    if (!r.ok) return res.status(r.status).json(r.body);
    await destroySessions({ type: 'tenant', tenantId: req.tenant.id, userId: req.user.id, exceptSessionId: req.sessionID });
    const csrfToken = await startSession(req, { type: 'tenant', tenantId: req.tenant.id, userId: req.user.id });
    res.json({ ok: true, csrfToken });
  } catch (err) { next(err); }
});

module.exports = router;
