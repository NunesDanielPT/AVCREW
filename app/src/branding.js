'use strict';
// Logotipo de cada empresa (guardado na tabela settings da própria empresa)
const MAX_LOGO = 300 * 1024;
const MIMES = { 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8], 'image/webp': [0x52, 0x49, 0x46, 0x46] };

function parseLogo(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Imagem inválida (use PNG, JPG ou WEBP).' };
  const buf = Buffer.from(m[2], 'base64');
  if (!MIMES[m[1]].every((b, i) => buf[i] === b)) return { error: 'O ficheiro não é uma imagem válida.' };
  if (buf.length > MAX_LOGO) return { error: 'Imagem demasiado grande (máx. 300 KB).' };
  return { mime: m[1], b64: m[2], size: buf.length };
}

async function getLogo(db) {
  const [[row]] = await db.execute("SELECT v, UNIX_TIMESTAMP(updated_at) AS ver FROM settings WHERE k = 'logo'");
  if (!row || !row.v) return null;
  try {
    const o = JSON.parse(row.v);
    return { mime: o.mime, buffer: Buffer.from(o.b64, 'base64'), b64: o.b64, version: row.ver };
  } catch { return null; }
}

async function logoVersion(db) {
  const [[row]] = await db.execute("SELECT UNIX_TIMESTAMP(updated_at) AS ver FROM settings WHERE k = 'logo' AND v IS NOT NULL");
  return row ? row.ver : null;
}

function sendLogo(res, logo) {
  if (!logo) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('Content-Security-Policy', "default-src 'none'");
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(logo.mime).send(logo.buffer);
}

module.exports = { parseLogo, getLogo, logoVersion, sendLogo };
