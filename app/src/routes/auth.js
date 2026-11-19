'use strict';
// Autenticação dos utilizadores das EMPRESAS
const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { verifyPassword, getDummyHash, issueCsrfToken, tenantAudit, validateNewPassword, hashPassword } = require('../security');
const mailer = require('../mailer');
const { renderNotification } = require('../email-templates');
const { SESSION_KEEP, DEFAULT_KEEP } = require('../session-keep');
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
    // Duração da sessão escolhida pelo utilizador (Conta → Sessão)
    const keep = await sessionKeepPref(tpool, r.user.id);
    if (keep) { req.session.keepMin = keep; req.session.cookie.maxAge = keep * 60000; }
    res.json({ ok: true, mustChangePassword: !!r.user.must_change_password, csrfToken });
  } catch (err) { next(err); }
});

async function sessionKeepPref(db, userId) {
  try {
    const [[row]] = await db.execute("SELECT v FROM user_prefs WHERE user_id = ? AND k = 'session_keep'", [userId]);
    const m = row && row.v ? Number(JSON.parse(row.v).minutes) : 0;
    return SESSION_KEEP.includes(m) ? m : DEFAULT_KEEP;
  } catch { return DEFAULT_KEEP; }
}

// ---------- Demo pública: entrar com 1 clique, por papel ----------
const demoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'TOO_MANY_REQUESTS', message: 'Demasiados acessos à demo. Tente daqui a pouco.' },
});
router.get('/demo', async (req, res, next) => {
  try {
    const D = require('../demo');
    const c = await D.getConfig();
    const on = !!(c.enabled && c.tenantId && D.modelInfo().exists);
    res.json({ enabled: on, idleMin: c.idleMin || 20, roles: on ? D.ROLES.filter((r) => c.accounts && c.accounts[r.key]) : [] });
  } catch (err) { next(err); }
});
router.post('/demo', demoLimiter, async (req, res, next) => {
  try {
    const D = require('../demo');
    const c = await D.getConfig();
    const role = D.ROLES.find((r) => r.key === (req.body || {}).role);
    const uid = role && c.accounts ? Number(c.accounts[role.key]) : 0;
    if (!c.enabled || !c.tenantId || !uid) return res.status(404).json({ error: 'DEMO_OFF', message: 'A demo não está disponível de momento.' });
    const { getTenantById } = require('../tenants');
    const tenant = await getTenantById(Number(c.tenantId));
    if (!tenant || tenant.status !== 'active') return res.status(503).json({ error: 'DEMO_BUSY', message: 'A demo está a ser reposta. Tente daqui a 1 minuto.' });
    if (req.hostTenantSlug && req.hostTenantSlug !== tenant.slug) return res.status(400).json({ error: 'DEMO_HOST', message: 'Abra a demo a partir do site principal.' });
    const tpool = getTenantPool(tenant);
    const [[u]] = await tpool.execute('SELECT id, username, is_active FROM users WHERE id = ?', [uid]);
    if (!u || !u.is_active) return res.status(404).json({ error: 'DEMO_OFF', message: 'Esta conta da demo não está disponível.' });
    await tpool.execute('UPDATE users SET must_change_password = 0 WHERE id = ?', [u.id]);
    await tenantAudit(tpool, req, 'DEMO_LOGIN', { userId: u.id, username: u.username, details: { role: role.key } });
    const csrfToken = await startSession(req, { type: 'tenant', tenantId: tenant.id, userId: u.id, demo: true });
    req.session.keepMin = 120; req.session.cookie.maxAge = 120 * 60000; // 2 h sem uso
    res.json({ ok: true, csrfToken });
  } catch (err) { next(err); }
});

router.post('/logout', requireTenantAuth, async (req, res) => {
  await tenantAudit(req.tpool, req, 'LOGOUT', { userId: req.user.id, username: req.user.username });
  req.session.destroy(() => {
    res.clearCookie('avcrew_sid', { path: '/' });
    res.json({ ok: true });
  });
});

// Alterar password: quando há email configurado, pede um código de 6 dígitos enviado por email
// (excepto na 1.ª entrada com password temporária, que já veio por um canal seguro).
const codeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'TOO_MANY_REQUESTS', message: 'Demasiadas tentativas. Tente mais tarde.' } });
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const maskEmail = (e) => e.replace(/^(.)(.*)(@.*)$/, (m, a, b, c) => a + '•'.repeat(Math.min(6, b.length)) + c);

async function finishPasswordChange(req, res) {
  await destroySessions({ type: 'tenant', tenantId: req.tenant.id, userId: req.user.id, exceptSessionId: req.sessionID });
  const csrfToken = await startSession(req, { type: 'tenant', tenantId: req.tenant.id, userId: req.user.id });
  res.json({ ok: true, csrfToken });
}

router.post('/change-password', requireTenantAuth, codeLimiter, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const emailConfirm = !req.user.must_change_password && req.user.email && (await mailer.enabled());
    if (emailConfirm) {
      const [[row]] = await req.tpool.execute('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
      if (!row || !(await verifyPassword(row.password_hash, String(currentPassword || '')))) {
        await tenantAudit(req.tpool, req, 'PASSWORD_CHANGE_FAILED', { userId: req.user.id, username: req.user.username });
        return res.status(400).json({ error: 'BAD_CURRENT_PASSWORD', message: 'A password actual está incorrecta.' });
      }
      const errors = validateNewPassword(newPassword, req.user.username);
      if (errors.length) return res.status(400).json({ error: 'WEAK_PASSWORD', message: errors.join(' ') });
      if (await verifyPassword(row.password_hash, newPassword)) return res.status(400).json({ error: 'SAME_PASSWORD', message: 'A nova password tem de ser diferente da actual.' });
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      req.session.pwChange = { userId: req.user.id, hash: await hashPassword(newPassword), code: sha(code), exp: Date.now() + 10 * 60000, tries: 0 };
      try {
        const m = renderNotification({ empresa: req.tenant.name, title: `Código para alterar a password: ${code}`,
          body: `Recebemos um pedido para alterar a password da sua conta (${req.user.username}). Introduza o código ${code} na aplicação. É válido durante 10 minutos.\n\nSe não foi você, ignore este email e avise o administrador da empresa.` });
        await mailer.sendMail({ to: req.user.email, subject: `${req.tenant.name}: código ${code} para alterar a password`, html: m.html, text: m.text, fromName: req.tenant.name });
      } catch (err) {
        console.error('[avcrew] Falha no email do código de password:', err.code || err.message);
        delete req.session.pwChange;
        return res.status(502).json({ error: 'EMAIL_FAILED', message: 'Não foi possível enviar o email com o código. Tente mais tarde ou peça ao administrador.' });
      }
      await tenantAudit(req.tpool, req, 'PASSWORD_CHANGE_CODE_SENT', { userId: req.user.id, username: req.user.username });
      return res.json({ ok: true, needCode: true, email: maskEmail(req.user.email) });
    }
    const r = await changePassword({
      db: req.tpool, table: 'users', user: req.user, currentPassword, newPassword,
      audit: (action, o) => tenantAudit(req.tpool, req, action, o),
    });
    if (!r.ok) return res.status(r.status).json(r.body);
    await finishPasswordChange(req, res);
  } catch (err) { next(err); }
});

router.post('/change-password/confirm', requireTenantAuth, codeLimiter, async (req, res, next) => {
  try {
    const pc = req.session.pwChange;
    if (!pc || pc.userId !== req.user.id || Date.now() > pc.exp) {
      delete req.session.pwChange;
      return res.status(400).json({ error: 'CODE_EXPIRED', message: 'O código expirou. Volte a pedir a alteração.' });
    }
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
    const a = Buffer.from(sha(code)); const b = Buffer.from(pc.code);
    if (code.length !== 6 || !crypto.timingSafeEqual(a, b)) {
      pc.tries += 1;
      if (pc.tries >= 5) delete req.session.pwChange;
      await tenantAudit(req.tpool, req, 'PASSWORD_CHANGE_CODE_FAILED', { userId: req.user.id, username: req.user.username });
      return res.status(400).json({ error: 'BAD_CODE', message: pc.tries >= 5 ? 'Demasiadas tentativas. Volte a pedir a alteração.' : 'Código incorrecto.' });
    }
    await req.tpool.execute('UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = UTC_TIMESTAMP() WHERE id = ?', [pc.hash, req.user.id]);
    delete req.session.pwChange;
    await tenantAudit(req.tpool, req, 'PASSWORD_CHANGED', { userId: req.user.id, username: req.user.username, details: { emailConfirmed: true } });
    await finishPasswordChange(req, res);
  } catch (err) { next(err); }
});

module.exports = router;
