'use strict';
// Dados de acesso de um utilizador: endereço de login, mensagem e envio por email
const cfg = require('./config');
const mailer = require('./mailer');
const { DEFAULT_WELCOME, renderWelcome } = require('./email-templates');
const { getSetting } = require('./platform');
const { getLogo } = require('./branding');

// Endereço de entrada: subdomínio (BASE_DOMAIN) > endereço público do painel/variável > endereço do pedido
async function loginInfo(req) {
  const slug = req.tenant.slug;
  if (cfg.baseDomain) return { link: `https://${slug}.${cfg.baseDomain}/login`, codigo: '' };
  const fromPanel = await getSetting('public_url', '');
  const origin = (fromPanel || cfg.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  return { link: `${origin}/login`, codigo: slug };
}

async function getWelcomeTemplate(db) {
  const [[row]] = await db.execute("SELECT v FROM settings WHERE k = 'welcome_email'");
  if (!row || !row.v) return { ...DEFAULT_WELCOME };
  try { return { ...DEFAULT_WELCOME, ...JSON.parse(row.v) }; } catch { return { ...DEFAULT_WELCOME }; }
}

async function buildAccessEmail(req, { name, username, password }) {
  const tpl = await getWelcomeTemplate(req.tpool);
  const info = await loginInfo(req);
  const logo = await getLogo(req.tpool).catch(() => null);
  const m = renderWelcome(tpl, {
    nome: name, empresa: req.tenant.name, utilizador: username, password, link: info.link, codigo: info.codigo,
  }, { logoSrc: logo ? 'cid:empresa-logo' : null });
  m.attachments = logo ? [{ filename: `logo.${logo.mime.split('/')[1]}`, content: logo.buffer, contentType: logo.mime, cid: 'empresa-logo' }] : [];
  return m;
}

// Envia; devolve { sent: true } ou { sent: false, reason }
async function sendAccessEmail(req, { to, name, username, password }) {
  if (!(await mailer.enabled())) return { sent: false, reason: 'O envio de email ainda não está configurado na plataforma.' };
  if (!to) return { sent: false, reason: 'Este utilizador não tem email.' };
  try {
    const m = await buildAccessEmail(req, { name, username, password });
    await mailer.sendMail({ to, subject: m.subject, html: m.html, text: m.text, fromName: req.tenant.name, replyTo: m.replyTo, attachments: m.attachments });
    return { sent: true };
  } catch (err) {
    console.error('[avcrew] Falha no envio de email:', err.code || err.message);
    return { sent: false, reason: 'Não foi possível enviar o email. Verifique a configuração SMTP.' };
  }
}

module.exports = { loginInfo, getWelcomeTemplate, buildAccessEmail, sendAccessEmail };
