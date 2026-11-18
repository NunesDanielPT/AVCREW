'use strict';
// Registo dos dispositivos para notificações no telemóvel (Web Push)
const express = require('express');
const crypto = require('crypto');
const { requireTenantAuth } = require('../middleware');
const { tenantAudit } = require('../security');
const W = require('../webpush');
const { clockPush } = require('../clock-push');

const router = express.Router();
router.use(requireTenantAuth);
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

router.get('/push/key', ah(async (req, res) => {
  const v = await W.vapid();
  const [[n]] = await req.tpool.execute('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', [req.user.id]);
  res.json({ publicKey: v.publicKey, devices: Number(n.n) });
}));

router.post('/push/subscribe', ah(async (req, res) => {
  const s = req.body || {};
  const endpoint = String(s.endpoint || '');
  const p256dh = String((s.keys && s.keys.p256dh) || '');
  const auth = String((s.keys && s.keys.auth) || '');
  if (!W.validEndpoint(endpoint)) return res.status(400).json({ error: 'VALIDATION', message: 'Serviço de notificações não suportado neste browser.' });
  if (W.unb64u(p256dh).length !== 65 || W.unb64u(auth).length < 16) return res.status(400).json({ error: 'VALIDATION', message: 'Chaves inválidas.' });
  const device = String(req.get('user-agent') || '').replace(/\s+/g, ' ').slice(0, 120);
  // O mesmo dispositivo pode passar para outra conta (ex.: telemóvel partilhado): fica com o último utilizador
  await req.tpool.execute(
    `INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth), device = VALUES(device), fail_count = 0`,
    [req.user.id, sha(endpoint), endpoint, p256dh, auth, device]);
  await tenantAudit(req.tpool, req, 'PUSH_SUBSCRIBED', { userId: req.user.id, username: req.user.username, details: { device: device.slice(0, 60) } });
  clockPush(req, req.user.id).catch(() => {});
  res.json({ ok: true });
}));

router.delete('/push/subscribe', ah(async (req, res) => {
  const endpoint = String((req.body && req.body.endpoint) || '');
  if (endpoint) await req.tpool.execute('DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?', [sha(endpoint), req.user.id]);
  res.json({ ok: true });
}));

router.post('/push/test', ah(async (req, res) => {
  const n = await W.sendToUsers(req.tpool, [req.user.id], {
    title: 'AVCREW — notificações activas ✔', body: 'Vai receber aqui os avisos de serviços, aprovações e o seu ponto.', link: '#/hoje', tag: 'avcrew-test',
  }, { force: true, urgency: 'high', ttl: 300 });
  res.json({ ok: true, sent: n });
}));

module.exports = router;
