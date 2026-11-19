'use strict';
// Email de boas-vindas / acessos. O Admin edita os textos (sem HTML); o desenho é fixo e
// compatível com Gmail/Outlook. Variáveis: {nome} {empresa} {utilizador} {password} {link} {codigo}

const DEFAULT_WELCOME = {
  subject: 'Bem-vindo(a) à plataforma da {empresa}',
  accent: '#ff4d2e',
  heading: 'Olá {nome},',
  intro: 'Foi criada a sua conta na plataforma de organização de eventos da {empresa}. Aqui vai poder ver os serviços para que for escalado(a), confirmar a sua disponibilidade e consultar a informação de cada evento.',
  outro: 'Por segurança, no primeiro acesso ser-lhe-á pedido que escolha uma nova password. Se não estava à espera deste email, ignore-o.',
  signature: 'A equipa {empresa}',
  replyTo: '',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fill = (tpl, vars) => String(tpl || '').replace(/\{(nome|empresa|utilizador|password|link|codigo)\}/g, (_, k) => vars[k] ?? '');
const para = (txt) => esc(txt).split(/\n{2,}/).map((p) => p.replace(/\n/g, '<br>')).join('</p><p style="margin:0 0 14px">');

function sanitizeTemplate(t = {}) {
  const s = (v, max, def) => (typeof v === 'string' ? v.slice(0, max) : def);
  const accent = /^#[0-9a-fA-F]{6}$/.test(t.accent || '') ? t.accent : DEFAULT_WELCOME.accent;
  const replyTo = typeof t.replyTo === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t.replyTo.trim()) ? t.replyTo.trim() : '';
  return {
    subject: s(t.subject, 200, DEFAULT_WELCOME.subject),
    accent,
    heading: s(t.heading, 200, DEFAULT_WELCOME.heading),
    intro: s(t.intro, 3000, DEFAULT_WELCOME.intro),
    outro: s(t.outro, 3000, DEFAULT_WELCOME.outro),
    signature: s(t.signature, 300, DEFAULT_WELCOME.signature),
    replyTo,
  };
}

function renderWelcome(tplIn, vars, opts = {}) {
  const t = sanitizeTemplate(tplIn);
  const v = Object.fromEntries(Object.entries(vars).map(([k, val]) => [k, String(val ?? '')]));
  const subject = fill(t.subject, v);
  const row = (k, val, mono) => `<tr><td style="padding:6px 0;color:#6b7280;font-size:14px;width:150px">${esc(k)}</td>
    <td style="padding:6px 0;font-size:15px;font-weight:600;${mono ? 'font-family:Consolas,Menlo,monospace;letter-spacing:.5px;' : ''}color:#111827">${esc(val)}</td></tr>`;

  const html = `<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
  <tr><td style="height:4px;background:${t.accent};line-height:4px;font-size:0">&nbsp;</td></tr>
  <tr><td style="padding:24px 32px 8px">
    ${opts.logoSrc
      ? `<img src="${esc(opts.logoSrc)}" alt="${esc(v.empresa)}" style="display:block;max-height:56px;max-width:240px;height:auto;border:0">`
      : `<span style="font-size:20px;font-weight:800;color:#111827">${esc(v.empresa)}</span>`}
  </td></tr>
  <tr><td style="padding:32px 32px 8px;color:#111827;font-size:15px;line-height:1.6">
    <h1 style="margin:0 0 16px;font-size:21px;color:#111827">${esc(fill(t.heading, v))}</h1>
    <p style="margin:0 0 14px">${para(fill(t.intro, v))}</p>
  </td></tr>
  <tr><td style="padding:8px 32px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:14px 18px">
      ${row('Endereço', v.link)}${v.codigo ? row('Código da empresa', v.codigo) : ''}${row('Utilizador', v.utilizador)}${row('Password temporária', v.password, true)}
    </table>
  </td></tr>
  <tr><td align="center" style="padding:24px 32px 8px">
    <a href="${esc(v.link)}" style="display:inline-block;background:${t.accent};color:#ffffff;text-decoration:none;font-weight:700;padding:13px 28px;border-radius:9px;font-size:15px">Entrar na plataforma</a>
  </td></tr>
  <tr><td style="padding:16px 32px 28px;color:#374151;font-size:14px;line-height:1.6">
    <p style="margin:0 0 14px">${para(fill(t.outro, v))}</p>
    <p style="margin:0;color:#111827;font-weight:600">${esc(fill(t.signature, v))}</p>
  </td></tr>
  <tr><td style="background:#111418;padding:18px 32px;border-radius:0 0 14px 14px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:middle">
        <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#ff4d2e;vertical-align:middle"></span>
        <span style="color:#ffffff;font-size:15px;font-weight:800;letter-spacing:1.5px;vertical-align:middle;margin-left:6px">AV<span style="color:#ff4d2e">CREW</span></span>
        <div style="color:#9ca3af;font-size:12px;margin-top:4px">Gestão de equipas e eventos audiovisuais</div>
      </td>
      <td style="vertical-align:middle;text-align:right;color:#6b7280;font-size:11px">Enviado através da plataforma AVCREW.<br>Não partilhe a sua password com ninguém.</td>
    </tr></table>
  </td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    fill(t.heading, v), '', fill(t.intro, v), '',
    `Endereço: ${v.link}`, v.codigo ? `Código da empresa: ${v.codigo}` : null,
    `Utilizador: ${v.utilizador}`, `Password temporária: ${v.password}`, '',
    fill(t.outro, v), '', fill(t.signature, v), '',
    '—', 'Enviado através da AVCREW · Gestão de equipas e eventos audiovisuais',
  ].filter((x) => x !== null).join('\n');

  return { subject, html, text, replyTo: t.replyTo };
}

// Email de notificação (pedido de serviço, ausência aprovada, validade a terminar…)
function renderNotification({ empresa, title, body, link, accent, logoSrc, footerNote, linkLabel }) {
  const a = /^#[0-9a-fA-F]{6}$/.test(accent || '') ? accent : DEFAULT_WELCOME.accent;
  const html = `<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
  <tr><td style="height:4px;background:${a};line-height:4px;font-size:0">&nbsp;</td></tr>
  <tr><td style="padding:22px 32px 6px">${logoSrc
    ? `<img src="${esc(logoSrc)}" alt="${esc(empresa)}" style="display:block;max-height:48px;max-width:220px;height:auto;border:0">`
    : `<span style="font-size:18px;font-weight:800;color:#111827">${esc(empresa)}</span>`}</td></tr>
  <tr><td style="padding:18px 32px 8px;color:#111827;font-size:15px;line-height:1.6">
    <h1 style="margin:0 0 10px;font-size:19px">${esc(title)}</h1>
    <p style="margin:0">${para(body || '')}</p>
  </td></tr>
  ${link ? `<tr><td style="padding:16px 32px 26px"><a href="${esc(link)}" style="display:inline-block;background:${a};color:#ffffff;text-decoration:none;font-weight:700;padding:11px 22px;border-radius:9px;font-size:14px">${esc(linkLabel || 'Abrir na plataforma')}</a></td></tr>` : '<tr><td style="padding:10px"></td></tr>'}
  <tr><td style="background:#111418;padding:16px 32px">
    <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#ff4d2e;vertical-align:middle"></span>
    <span style="color:#ffffff;font-size:14px;font-weight:800;letter-spacing:1.5px;vertical-align:middle;margin-left:6px">AV<span style="color:#ff4d2e">CREW</span></span>
    <span style="color:#9ca3af;font-size:12px;margin-left:8px;vertical-align:middle">Gestão de equipas e eventos audiovisuais</span>
    <div style="color:#6b7280;font-size:11px;margin-top:6px">${esc(footerNote || 'Recebe este email porque tem as notificações por email activas. Pode desligá-las em “A minha conta”.')}</div>
  </td></tr>
</table></td></tr></table></body></html>`;
  const text = `${title}\n\n${body || ''}${link ? `\n\nAbrir: ${link}` : ''}\n\n—\nEnviado através da AVCREW · Gestão de equipas e eventos audiovisuais`;
  return { subject: `${title} — ${empresa}`.slice(0, 200), html, text };
}

module.exports = { DEFAULT_WELCOME, sanitizeTemplate, renderWelcome, renderNotification };
