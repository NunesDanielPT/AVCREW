'use strict';
// Envio de email (SMTP da plataforma). Se SMTP_HOST não estiver definido, o envio fica desligado
// e a interface mostra apenas a opção de copiar a mensagem.
const cfg = require('./config');

let transport = null;
function getTransport() {
  if (!cfg.smtp.host) return null;
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: cfg.smtp.host,
      port: cfg.smtp.port,
      secure: cfg.smtp.secure,
      auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined,
      requireTLS: !cfg.smtp.secure,
      tls: { minVersion: 'TLSv1.2' },
    });
  }
  return transport;
}

const enabled = () => !!cfg.smtp.host;

async function sendMail({ to, subject, html, text, fromName, replyTo }) {
  const t = getTransport();
  if (!t) throw Object.assign(new Error('SMTP não configurado'), { code: 'SMTP_DISABLED' });
  const safeName = String(fromName || 'AVCREW').replace(/["<>\r\n]/g, '').slice(0, 80);
  return t.sendMail({
    from: `"${safeName}" <${cfg.smtp.from}>`,
    to, subject: String(subject).replace(/[\r\n]+/g, ' ').slice(0, 200), html, text,
    replyTo: replyTo || undefined,
  });
}

module.exports = { enabled, sendMail };
