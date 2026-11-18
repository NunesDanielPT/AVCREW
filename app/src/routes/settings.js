'use strict';
// Definições da empresa — só Admin
const express = require('express');
const mailer = require('../mailer');
const { DEFAULT_WELCOME, sanitizeTemplate, renderWelcome } = require('../email-templates');
const { getWelcomeTemplate, loginInfo, sendAccessEmail } = require('../access-mail');
const { tenantAudit } = require('../security');
const { requireTenantAuth } = require('../middleware');
const { parseLogo, getLogo, sendLogo } = require('../branding');

const router = express.Router();
router.use(requireTenantAuth);
router.use((req, res, next) => (req.user.role_level >= 80 ? next() : res.status(403).json({ error: 'FORBIDDEN', message: 'Só o Admin da empresa.' })));

const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const example = async (req) => ({ nome: 'Ana Silva', empresa: req.tenant.name, utilizador: 'ana.silva', password: 'Exemplo#2026ab', ...(await loginInfo(req)) });

router.get('/welcome-email', ah(async (req, res) => {
  res.json({
    template: await getWelcomeTemplate(req.tpool), defaults: DEFAULT_WELCOME,
    smtpEnabled: await mailer.enabled(), variables: ['{nome}', '{empresa}', '{utilizador}', '{password}', '{link}', '{codigo}'],
  });
}));

router.put('/welcome-email', ah(async (req, res) => {
  const t = sanitizeTemplate((req.body && req.body.template) || {});
  await req.tpool.execute(
    "INSERT INTO settings (k, v, updated_by) VALUES ('welcome_email', ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by)",
    [JSON.stringify(t), req.user.id]);
  await tenantAudit(req.tpool, req, 'SETTINGS_WELCOME_EMAIL', { userId: req.user.id, username: req.user.username });
  res.json({ ok: true, template: t });
}));

router.delete('/welcome-email', ah(async (req, res) => {
  await req.tpool.execute("DELETE FROM settings WHERE k = 'welcome_email'");
  res.json({ ok: true, template: DEFAULT_WELCOME });
}));

// ---------- Logotipo da empresa ----------
router.get('/logo', ah(async (req, res) => sendLogo(res, await getLogo(req.tpool))));

router.post('/logo', ah(async (req, res) => {
  const l = parseLogo(req.body && req.body.dataUrl);
  if (l.error) return res.status(400).json({ error: 'BAD_IMAGE', message: l.error });
  await req.tpool.execute(
    "INSERT INTO settings (k, v, updated_by) VALUES ('logo', ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by)",
    [JSON.stringify({ mime: l.mime, b64: l.b64 }), req.user.id]);
  await tenantAudit(req.tpool, req, 'SETTINGS_LOGO', { userId: req.user.id, username: req.user.username });
  res.json({ ok: true });
}));

router.delete('/logo', ah(async (req, res) => {
  await req.tpool.execute("DELETE FROM settings WHERE k = 'logo'");
  await tenantAudit(req.tpool, req, 'SETTINGS_LOGO_REMOVED', { userId: req.user.id, username: req.user.username });
  res.json({ ok: true });
}));

// Pré-visualização (aberta num iframe da própria plataforma). CSP própria: sem scripts.
router.get('/welcome-email/preview', ah(async (req, res) => {
  const logo = await getLogo(req.tpool);
  const m = renderWelcome(await getWelcomeTemplate(req.tpool), await example(req), { logoSrc: logo ? `data:${logo.mime};base64,${logo.b64}` : null });
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Cache-Control', 'no-store');
  res.type('html').send(m.html);
}));

// Envia um exemplo para o email do próprio Admin
router.post('/welcome-email/test', ah(async (req, res) => {
  const r = await sendAccessEmail(req, { to: req.user.email, name: req.user.full_name, username: req.user.username, password: 'Exemplo#2026ab' });
  if (!r.sent) return res.status(400).json({ error: 'EMAIL_NOT_SENT', message: r.reason });
  res.json({ ok: true, to: req.user.email });
}));

module.exports = router;
