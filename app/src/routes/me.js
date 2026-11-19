'use strict';
// "A minha conta": perfil da própria pessoa, fotografia e sessões activas
const crypto = require('crypto');
const express = require('express');
const E = require('../data-engine');
const { pool } = require('../db');
const { tenantAudit } = require('../security');
const { destroySessions } = require('../auth-core');
const { requireTenantAuth } = require('../middleware');
const cfg = require('../config');
const { SESSION_KEEP } = require('../session-keep');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);

// Campos que cada pessoa pode alterar na sua própria ficha
const SELF_FIELDS = ['email', 'phone', 'birth_date', 'address', 'postal_code', 'city', 'country', 'emergency_contact', 'emergency_phone'];
const selfResource = { ...E.RESOURCES.people, fields: E.RESOURCES.people.fields.filter((f) => SELF_FIELDS.includes(f.name)), children: [] };
const MAX_PHOTO = 300 * 1024;

async function myPerson(req) {
  const [[p]] = await req.tpool.execute('SELECT id FROM people WHERE user_id = ?', [req.user.id]);
  return p ? p.id : null;
}

router.get('/me/profile', ah(async (req, res) => {
  const pid = await myPerson(req);
  if (!pid) return res.json({ linked: false });
  const rec = await E.get(req.tpool, E.RESOURCES.people, pid);
  const [[photo]] = await req.tpool.execute('SELECT UNIX_TIMESTAMP(updated_at) AS v FROM person_photos WHERE person_id = ?', [pid]);
  const [skills] = await req.tpool.execute('SELECT skill, rating FROM person_skills WHERE person_id = ? ORDER BY rating DESC, skill', [pid]);
  const [certificates] = await req.tpool.execute(
    `SELECT id, kind, name, issuer, DATE_FORMAT(expires_at, '%Y-%m-%d') AS expires_at, file_id FROM certificates
      WHERE person_id = ? AND is_active = 1 ORDER BY expires_at IS NULL, expires_at`, [pid]);
  const [equipment] = await req.tpool.execute(
    "SELECT name, serial, category, DATE_FORMAT(assigned_at, '%Y-%m-%d') AS assigned_at FROM equipment WHERE person_id = ? AND is_active = 1 ORDER BY name", [pid]);
  const profile = Object.fromEntries(SELF_FIELDS.map((k) => [k, rec[k] ?? null]));
  res.json({
    linked: true, personId: pid, profile, skills, certificates, equipment,
    type: rec.type, departments: rec.departments,
    photo: photo ? `/api/photos/${pid}?v=${photo.v}` : null,
    fields: selfResource.fields.map(({ through, pattern, transform, ...f }) => f),
  });
}));

router.put('/me/profile', ah(async (req, res) => {
  const pid = await myPerson(req);
  if (!pid) return res.status(400).json({ error: 'NOT_LINKED', message: 'A sua conta não está ligada a uma ficha de pessoa.' });
  const data = await E.validate(req.tpool, selfResource, req.body || {});
  if (data.errors.length) return res.status(400).json({ error: 'VALIDATION', message: data.errors.join(' ') });
  const cols = Object.keys(data.values);
  await req.tpool.execute(`UPDATE people SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => data.values[c]), pid]);
  await tenantAudit(req.tpool, req, 'PROFILE_UPDATED', { userId: req.user.id, username: req.user.username });
  res.json({ ok: true });
}));

// Fotografia: recebida já reduzida pelo browser (JPEG/PNG em base64, máx. 300 KB)
router.post('/me/photo', ah(async (req, res) => {
  const pid = await myPerson(req);
  if (!pid) return res.status(400).json({ error: 'NOT_LINKED', message: 'A sua conta não está ligada a uma ficha de pessoa.' });
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body && req.body.dataUrl) || ''));
  if (!m) return res.status(400).json({ error: 'BAD_IMAGE', message: 'Imagem inválida (use JPG ou PNG).' });
  const buf = Buffer.from(m[2], 'base64');
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!(m[1] === 'image/jpeg' ? isJpeg : isPng)) return res.status(400).json({ error: 'BAD_IMAGE', message: 'O ficheiro não é uma imagem válida.' });
  if (buf.length > MAX_PHOTO) return res.status(400).json({ error: 'TOO_BIG', message: 'Imagem demasiado grande.' });
  await req.tpool.execute(
    'INSERT INTO person_photos (person_id, mime, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data)',
    [pid, m[1], buf]);
  res.json({ ok: true });
}));

router.delete('/me/photo', ah(async (req, res) => {
  const pid = await myPerson(req);
  if (pid) await req.tpool.execute('DELETE FROM person_photos WHERE person_id = ?', [pid]);
  res.json({ ok: true });
}));

// Fotografias são visíveis para quem tem sessão na mesma empresa
router.get('/photos/:id', ah(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).end();
  const [[p]] = await req.tpool.execute('SELECT mime, data FROM person_photos WHERE person_id = ?', [id]);
  if (!p) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('Content-Security-Policy', "default-src 'none'");
  res.type(p.mime).send(p.data);
}));

// ---------- Preferências (ex.: widgets do painel) ----------
const WIDGET_IDS = ['welcome', 'shortcuts', 'counters', 'my_services', 'upcoming_events', 'pending', 'understaffed', 'declined', 'birthdays', 'alerts', 'tips', 'my_tasks', 'absences', 'instructions', 'clock', 'approvals', 'vacation'];
const PREFS = {
  dashboard: (v) => {
    if (!v || !Array.isArray(v.widgets)) return null;
    const widgets = [...new Set(v.widgets.filter((w) => typeof w === 'string' && WIDGET_IDS.includes(w)))].slice(0, 20);
    const wide = Array.isArray(v.wide) ? [...new Set(v.wide.filter((w) => widgets.includes(w)))] : [];
    return { widgets, wide };
  },
  notify_email: (v) => (v && typeof v.enabled === 'boolean' ? { enabled: v.enabled } : null),
  notify_push: (v) => (v && typeof v.enabled === 'boolean' ? { enabled: v.enabled } : null),
  session_keep: (v) => (v && SESSION_KEEP.includes(Number(v.minutes)) ? { minutes: Number(v.minutes) } : null),
};

router.get('/me/prefs/:key', ah(async (req, res) => {
  if (!PREFS[req.params.key]) return res.status(404).json({ error: 'NOT_FOUND' });
  const [[row]] = await req.tpool.execute('SELECT v FROM user_prefs WHERE user_id = ? AND k = ?', [req.user.id, req.params.key]);
  let value = null;
  try { value = row && row.v ? JSON.parse(row.v) : null; } catch { value = null; }
  res.json({ value });
}));

router.put('/me/prefs/:key', ah(async (req, res) => {
  const clean = PREFS[req.params.key];
  if (!clean) return res.status(404).json({ error: 'NOT_FOUND' });
  if (req.body && req.body.value === null) {
    await req.tpool.execute('DELETE FROM user_prefs WHERE user_id = ? AND k = ?', [req.user.id, req.params.key]);
    if (req.params.key === 'session_keep') { delete req.session.keepMin; req.session.cookie.maxAge = cfg.sessionIdleMinutes * 60000; }
    return res.json({ ok: true, value: null });
  }
  const value = clean(req.body && req.body.value);
  if (!value) return res.status(400).json({ error: 'VALIDATION', message: 'Valor inválido.' });
  await req.tpool.execute(
    'INSERT INTO user_prefs (user_id, k, v) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)',
    [req.user.id, req.params.key, JSON.stringify(value)]);
  // Aplica já à sessão actual
  if (req.params.key === 'session_keep') { req.session.keepMin = value.minutes; req.session.cookie.maxAge = value.minutes * 60000; }
  res.json({ ok: true, value });
}));

// ---------- Sessões activas ----------
const sidHash = (sid) => crypto.createHash('sha256').update(sid).digest('hex').slice(0, 16);

router.get('/me/sessions', ah(async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT session_id, expires, data FROM sessions
      WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.auth.type')) = 'tenant'
        AND JSON_EXTRACT(data, '$.auth.tenantId') = ? AND JSON_EXTRACT(data, '$.auth.userId') = ?
        AND expires > UNIX_TIMESTAMP()`, [req.tenant.id, req.user.id]);
  const sessions = rows.map((r) => {
    let d = {};
    try { d = JSON.parse(r.data); } catch { /* ignorar */ }
    return {
      id: sidHash(r.session_id), current: r.session_id === req.sessionID,
      startedAt: d.createdAt ? new Date(d.createdAt).toISOString() : null,
      expiresAt: new Date(r.expires * 1000).toISOString(),
      ip: d.meta ? d.meta.ip : null, ua: d.meta ? d.meta.ua : null,
    };
  }).sort((a, b) => (b.current - a.current) || String(b.startedAt).localeCompare(String(a.startedAt)));
  res.json({ sessions });
}));

router.post('/me/sessions/logout-others', ah(async (req, res) => {
  await destroySessions({ type: 'tenant', tenantId: req.tenant.id, userId: req.user.id, exceptSessionId: req.sessionID });
  await tenantAudit(req.tpool, req, 'SESSIONS_REVOKED', { userId: req.user.id, username: req.user.username });
  res.json({ ok: true });
}));

module.exports = router;
