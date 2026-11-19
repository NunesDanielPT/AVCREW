'use strict';
// Notificações: guarda na plataforma (sino) e, se possível, envia por email.
// ctx = { tpool, tenant, protocol?, get? } (um pedido Express serve).
const mailer = require('./mailer');
const { renderNotification } = require('./email-templates');
const { getLogo } = require('./branding');
const { getWelcomeTemplate, loginInfo } = require('./access-mail');
const webpush = require('./webpush');

/**
 * @param {object} ctx
 * @param {number[]} userIds
 * @param {{kind:string,key:string,title:string,body?:string,link?:string,stable?:boolean,email?:boolean}} n
 *   stable=true → a mesma key nunca repete (alertas de validade); senão cada envio é novo.
 * @param {number} [exceptUserId] quem fez a acção (não se notifica a si próprio)
 */
async function notifyUsers(ctx, userIds, n, exceptUserId) {
  const ids = [...new Set((userIds || []).filter((u) => u && u !== exceptUserId))];
  if (!ids.length) return [];
  const key = (n.stable ? n.key : `${n.key}:${Date.now()}`).slice(0, 160);
  const fresh = [];
  for (const uid of ids) {
    const [r] = await ctx.tpool.execute(
      'INSERT IGNORE INTO notifications (user_id, kind, ref_key, title, body, link) VALUES (?, ?, ?, ?, ?, ?)',
      [uid, n.kind, key, n.title.slice(0, 200), (n.body || '').slice(0, 500), n.link || null]);
    if (r.affectedRows) fresh.push(uid);
  }
  if (fresh.length && n.push !== false) {
    webpush.sendToUsers(ctx.tpool, fresh, { title: n.title.slice(0, 120), body: (n.body || '').slice(0, 240), link: n.link || '#/painel', tag: `avcrew-${n.kind}` },
      { urgency: /request|booked|cancel|removed|rejected|alert|due|expir/.test(n.kind) ? 'high' : 'normal' })
      .catch((e) => console.error('[avcrew] Push de notificação:', e.code || e.message));
  }
  if (fresh.length && n.email !== false) {
    sendEmails(ctx, fresh, n).catch((e) => console.error('[avcrew] Email de notificação:', e.code || e.message));
  }
  return fresh;
}

async function sendEmails(ctx, userIds, n) {
  if (!(await mailer.enabled())) return;
  if (ctx.tenant && await require('./demo').isDemoTenant(ctx.tenant.id)) return; // a demo nunca envia emails
  const [users] = await ctx.tpool.query(
    `SELECT u.id, u.email,
            (SELECT v FROM user_prefs p WHERE p.user_id = u.id AND p.k = 'notify_email') AS pref
       FROM users u WHERE u.id IN (?) AND u.is_active = 1 AND u.email IS NOT NULL`, [userIds]);
  const targets = users.filter((u) => { try { return !u.pref || JSON.parse(u.pref).enabled !== false; } catch { return true; } });
  if (!targets.length) return;
  const [tpl, logo, info] = await Promise.all([
    getWelcomeTemplate(ctx.tpool).catch(() => ({})),
    getLogo(ctx.tpool).catch(() => null),
    loginInfo({ tenant: ctx.tenant, protocol: ctx.protocol || 'http', get: ctx.get || (() => '') }).catch(() => null),
  ]);
  const appUrl = info && /^https?:\/\/[^/]+/.test(info.link) ? info.link.replace(/\/login$/, '/app') : null;
  const m = renderNotification({
    empresa: ctx.tenant.name, title: n.title, body: n.body, accent: tpl.accent,
    link: appUrl ? `${appUrl}${n.link && n.link.startsWith('#') ? n.link : ''}` : null,
    logoSrc: logo ? 'cid:empresa-logo' : null,
  });
  const attachments = logo ? [{ filename: `logo.${logo.mime.split('/')[1]}`, content: logo.buffer, contentType: logo.mime, cid: 'empresa-logo' }] : [];
  for (const u of targets) {
    try {
      await mailer.sendMail({ to: u.email, subject: m.subject, html: m.html, text: m.text, fromName: ctx.tenant.name, replyTo: tpl.replyTo, attachments });
    } catch (err) {
      console.error(`[avcrew] Falha a enviar notificação para o utilizador #${u.id}:`, err.code || err.message);
    }
  }
}

// Email directo a um endereço (ex.: "a sua fatura foi paga"), com o logótipo e o rodapé AVCREW.
// Não depende das preferências de notificação: é uma comunicação enviada de propósito por um responsável.
async function sendDirectEmail(ctx, to, n) {
  if (ctx.tenant && await require('./demo').isDemoTenant(ctx.tenant.id)) { const e = new Error('Na demo não são enviados emails.'); e.code = 'DEMO'; throw e; }
  if (!(await mailer.enabled())) { const e = new Error('SMTP não configurado'); e.code = 'SMTP_DISABLED'; throw e; }
  const [tpl, logo, info] = await Promise.all([
    getWelcomeTemplate(ctx.tpool).catch(() => ({})),
    getLogo(ctx.tpool).catch(() => null),
    loginInfo({ tenant: ctx.tenant, protocol: ctx.protocol || 'http', get: ctx.get || (() => '') }).catch(() => null),
  ]);
  const appUrl = info && /^https?:\/\/[^/]+/.test(info.link) ? info.link.replace(/\/login$/, '/app') : null;
  const m = renderNotification({
    empresa: ctx.tenant.name, title: n.title, body: n.body, accent: tpl.accent,
    link: appUrl && n.link ? `${appUrl}${n.link}` : null, linkLabel: n.linkLabel,
    logoSrc: logo ? 'cid:empresa-logo' : null,
    footerNote: `Mensagem enviada por ${ctx.tenant.name} através da plataforma.`,
  });
  const attachments = logo ? [{ filename: `logo.${logo.mime.split('/')[1]}`, content: logo.buffer, contentType: logo.mime, cid: 'empresa-logo' }] : [];
  await mailer.sendMail({ to, subject: m.subject, html: m.html, text: m.text, fromName: ctx.tenant.name, replyTo: n.replyTo || tpl.replyTo, attachments });
}

// Utilizadores activos com nível mínimo (ex.: responsáveis que aprovam ausências)
async function usersWithLevel(tpool, minLevel) {
  const [rows] = await tpool.execute(
    'SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1 AND r.level >= ?', [minLevel]);
  return rows.map((r) => r.id);
}

// Quem trata das finanças: Moderação/Admin e o grupo "Financeiro"
async function usersFinance(tpool) {
  const [rows] = await tpool.execute(
    "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1 AND (r.level >= 60 OR r.code = 'financeiro')");
  return rows.map((r) => r.id);
}

module.exports = { notifyUsers, usersWithLevel, usersFinance, sendDirectEmail };
