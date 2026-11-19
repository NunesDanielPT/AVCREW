'use strict';
// Armazenamento de ficheiros em disco: /data/files/<empresa>/<uuid>
// O nome original nunca é usado no disco (evita path traversal e nomes perigosos).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = process.env.FILES_DIR || '/data/files';
const MAX_SIZE = parseInt(process.env.MAX_UPLOAD_MB || '25', 10) * 1024 * 1024;

// Tipos permitidos (extensão → MIME servido). Nada de HTML/SVG/JS/executáveis.
const TYPES = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  txt: 'text/plain', csv: 'text/csv', zip: 'application/zip', dwg: 'application/acad', dxf: 'application/dxf',
};
const INLINE = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp']);
// Assinaturas mínimas para confirmar que o conteúdo corresponde à extensão
const MAGIC = {
  pdf: [[0x25, 0x50, 0x44, 0x46]], png: [[0x89, 0x50, 0x4e, 0x47]], jpg: [[0xff, 0xd8]], jpeg: [[0xff, 0xd8]],
  webp: [[0x52, 0x49, 0x46, 0x46]], zip: [[0x50, 0x4b]], docx: [[0x50, 0x4b]], xlsx: [[0x50, 0x4b]], pptx: [[0x50, 0x4b]],
  odt: [[0x50, 0x4b]], ods: [[0x50, 0x4b]], doc: [[0xd0, 0xcf, 0x11, 0xe0]], xls: [[0xd0, 0xcf, 0x11, 0xe0]], ppt: [[0xd0, 0xcf, 0x11, 0xe0]],
};

const tenantDir = (tenantId) => path.join(ROOT, String(Number(tenantId)));
const filePath = (tenantId, uuid) => {
  if (!/^[0-9a-f-]{36}$/.test(uuid)) throw new Error('uuid inválido');
  return path.join(tenantDir(tenantId), uuid);
};

function cleanName(name) {
  const base = String(name || 'ficheiro').split(/[\\/]/).pop().replace(/[\u0000-\u001f"<>|:*?]/g, '_').trim().slice(0, 200);
  return base || 'ficheiro';
}
const extOf = (name) => (String(name).toLowerCase().match(/\.([a-z0-9]{1,8})$/) || [])[1] || '';

// Recebe o corpo do pedido (binário) e grava em disco, com limite de tamanho
function receive(req, tenantId, originalName) {
  return new Promise((resolve, reject) => {
    const ext = extOf(originalName);
    if (!TYPES[ext]) return reject(Object.assign(new Error(`Tipo de ficheiro não permitido (.${ext || '?'}).`), { status: 400 }));
    const declared = Number(req.get('content-length') || 0);
    if (declared > MAX_SIZE) return reject(Object.assign(new Error(`Ficheiro demasiado grande (máx. ${MAX_SIZE / 1048576} MB).`), { status: 413 }));
    fs.mkdirSync(tenantDir(tenantId), { recursive: true, mode: 0o750 });
    const uuid = crypto.randomUUID();
    const dest = filePath(tenantId, uuid);
    const out = fs.createWriteStream(dest, { flags: 'wx', mode: 0o640 });
    let size = 0;
    let head = Buffer.alloc(0);
    let failed = false;
    const fail = (err) => {
      if (failed) return; failed = true;
      req.unpipe(out); out.destroy(); fs.rm(dest, { force: true }, () => {});
      reject(err);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (head.length < 8) head = Buffer.concat([head, chunk.subarray(0, 8)]);
      if (size > MAX_SIZE) fail(Object.assign(new Error(`Ficheiro demasiado grande (máx. ${MAX_SIZE / 1048576} MB).`), { status: 413 }));
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => {
      if (failed) return;
      if (!size) return fail(Object.assign(new Error('Ficheiro vazio.'), { status: 400 }));
      const sig = MAGIC[ext];
      if (sig && !sig.some((s) => s.every((b, i) => head[i] === b))) {
        return fail(Object.assign(new Error('O conteúdo do ficheiro não corresponde ao tipo indicado.'), { status: 400 }));
      }
      resolve({ uuid, ext, mime: TYPES[ext], size, original: cleanName(originalName) });
    });
    req.pipe(out);
  });
}

function send(res, tenantId, f, download) {
  const p = filePath(tenantId, f.uuid);
  if (!fs.existsSync(p)) return res.status(404).json({ error: 'NOT_FOUND', message: 'Ficheiro em falta no servidor.' });
  const inline = !download && INLINE.has(f.ext);
  const encoded = encodeURIComponent(f.original_name).replace(/['()]/g, escape);
  res.set('Content-Type', TYPES[f.ext] || 'application/octet-stream');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${f.original_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encoded}`);
  res.set('X-Content-Type-Options', 'nosniff');
  // PDF: o visualizador do browser não funciona com 'sandbox'; os restantes ficam isolados
  // (o visualizador de PDF do Chrome abre o documento dentro de uma moldura: sem X-Frame-Options e com frame-ancestors 'self')
  if (f.ext === 'pdf') res.removeHeader('X-Frame-Options');
  res.set('Content-Security-Policy', `default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'${f.ext === 'pdf' ? "; object-src 'self'; frame-ancestors 'self'" : '; sandbox'}`);
  res.set('Cache-Control', 'private, max-age=300');
  fs.createReadStream(p).pipe(res);
}

// Lê um ficheiro para memória (exportações); devolve null se faltar
function read(tenantId, uuid) {
  try { return fs.readFileSync(filePath(tenantId, uuid)); } catch { return null; }
}

function remove(tenantId, uuid) {
  try { fs.rmSync(filePath(tenantId, uuid), { force: true }); } catch { /* ignorar */ }
}
function removeTenant(tenantId) {
  try { fs.rmSync(tenantDir(tenantId), { recursive: true, force: true }); } catch { /* ignorar */ }
}

module.exports = { TYPES, MAX_SIZE, receive, send, read, remove, removeTenant, extOf };
