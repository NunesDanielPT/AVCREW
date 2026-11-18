'use strict';
// Envio de email. Configuração: painel do Super Admin (prioridade) ou variáveis SMTP_*.
// Sem configuração, o envio fica desligado e a interface mostra apenas "Copiar mensagem".
const { getSmtp } = require('./platform');

let transport = null;
let transportKey = '';

async function getTransport() {
  const s = await getSmtp();
  if (!s.host) return null;
  const key = JSON.stringify([s.host, s.port, s.secure, s.user, s.pass]);
  if (!transport || key !== transportKey) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: s.host, port: s.port, secure: s.secure,
      auth: s.user ? { user: s.user, pass: s.pass } : undefined,
      requireTLS: !s.secure,
      tls: { minVersion: 'TLSv1.2' },
      connectionTimeout: 15000,
    });
    transportKey = key;
  }
  return { t: transport, from: s.from };
}

const enabled = async () => !!(await getSmtp()).host;

async function sendMail({ to, subject, html, text, fromName, replyTo, attachments }) {
  const tr = await getTransport();
  if (!tr) throw Object.assign(new Error('SMTP não configurado'), { code: 'SMTP_DISABLED' });
  const safeName = String(fromName || 'AVCREW').replace(/["<>\r\n]/g, '').slice(0, 80);
  return tr.t.sendMail({
    from: `"${safeName}" <${tr.from}>`,
    to, subject: String(subject).replace(/[\r\n]+/g, ' ').slice(0, 200), html, text,
    replyTo: replyTo || undefined,
    attachments: attachments && attachments.length ? attachments : undefined,
  });
}

module.exports = { enabled, sendMail };
