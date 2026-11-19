'use strict';
// Web Push sem dependências: cifragem RFC 8291 (aes128gcm) + autenticação VAPID RFC 8292 (ES256).
const crypto = require('crypto');
const cfg = require('./config');
const P = require('./platform');
const { encrypt, decrypt } = require('./crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// Só serviços de push conhecidos (impede usar o servidor para pedidos a endereços internos)
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
function validEndpoint(ep) {
  try {
    const u = new URL(ep);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.test(u.hostname) && ep.length <= 1000;
  } catch { return false; }
}

// ---------- Chaves VAPID da plataforma (geradas uma vez, privada cifrada) ----------
let VAPID = null;
const resetVapid = () => { VAPID = null; };
async function vapid() {
  if (VAPID) return VAPID;
  let s = await P.getSetting('vapid', null);
  if (!s || !s.publicKey || !s.privEnc) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = privateKey.export({ format: 'jwk' });
    const pub = publicKey.export({ format: 'jwk' });
    s = { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(pub.x), unb64u(pub.y)])), privEnc: encrypt(JSON.stringify(jwk)) };
    await P.setSetting('vapid', s, null);
    console.log('[avcrew] Chaves de notificações (VAPID) criadas.');
  }
  const key = crypto.createPrivateKey({ key: JSON.parse(decrypt(s.privEnc)), format: 'jwk' });
  VAPID = { publicKey: s.publicKey, key };
  return VAPID;
}

async function subject() {
  if (/^https:\/\//.test(cfg.publicUrl || '')) return cfg.publicUrl;
  const smtp = await P.getSmtp().catch(() => null);
  const from = smtp && /@/.test(smtp.from || '') ? String(smtp.from).replace(/^.*<([^>]+)>.*$/, '$1') : null;
  return `mailto:${from || 'notificacoes@avcrew.app'}`;
}

function vapidHeader(endpoint, v, sub) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: v.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.publicKey}`;
}

// ---------- Cifragem do conteúdo (RFC 8291) ----------
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
function encryptPayload(uaPublicB64, authB64, plaintext) {
  const uaPublic = unb64u(uaPublicB64); const authSecret = unb64u(authB64);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('chaves da subscrição inválidas');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const header = Buffer.alloc(21); salt.copy(header, 0); header.writeUInt32BE(4096, 16); header.writeUInt8(65, 20);
  return Buffer.concat([header, asPublic, ct]);
}

/**
 * Envia uma notificação a uma subscrição. Devolve { ok, gone } (gone = subscrição já não existe → apagar).
 * opts: { ttl, urgency: 'high'|'normal'|'low', topic } — topic substitui mensagens anteriores por entregar.
 */
async function send(sub, data, opts = {}) {
  if (!validEndpoint(sub.endpoint)) return { ok: false, gone: true };
  const v = await vapid();
  const body = encryptPayload(sub.p256dh, sub.auth, JSON.stringify(data));
  const headers = {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    TTL: String(opts.ttl ?? 86400), Urgency: opts.urgency || 'normal',
    Authorization: vapidHeader(sub.endpoint, v, await subject()),
  };
  if (opts.topic) headers.Topic = String(opts.topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  try {
    const r = await fetch(sub.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (r.status === 404 || r.status === 410) return { ok: false, gone: true };
    if (!r.ok) console.error(`[avcrew] Push recusado (${r.status}) por ${new URL(sub.endpoint).hostname}`);
    return { ok: r.ok, gone: false };
  } catch (err) {
    console.error('[avcrew] Push falhou:', err.name === 'TimeoutError' ? 'tempo esgotado' : (err.cause && err.cause.code) || err.message);
    return { ok: false, gone: false };
  }
}

// Envia para todos os dispositivos dos utilizadores indicados (numa empresa)
async function sendToUsers(tpool, userIds, data, opts = {}) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return 0;
  let subs;
  try {
    [subs] = await tpool.query(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.user_id,
              (SELECT v FROM user_prefs p WHERE p.user_id = s.user_id AND p.k = 'notify_push') AS pref
         FROM push_subscriptions s JOIN users u ON u.id = s.user_id
        WHERE s.user_id IN (?) AND u.is_active = 1`, [ids]);
  } catch (err) { if (err.code === 'ER_NO_SUCH_TABLE') return 0; throw err; }
  let sent = 0;
  for (const s of subs) {
    if (!opts.force) { try { if (s.pref && JSON.parse(s.pref).enabled === false) continue; } catch { /* sem preferência */ } }
    const r = await send(s, data, opts);
    if (r.ok) { sent++; await tpool.execute('UPDATE push_subscriptions SET fail_count = 0, last_ok_at = UTC_TIMESTAMP() WHERE id = ?', [s.id]); }
    else if (r.gone) await tpool.execute('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
    else await tpool.execute('UPDATE push_subscriptions SET fail_count = LEAST(fail_count + 1, 255) WHERE id = ?', [s.id]);
  }
  await tpool.execute('DELETE FROM push_subscriptions WHERE fail_count >= 20').catch(() => {});
  return sent;
}

module.exports = { resetVapid, vapid, send, sendToUsers, validEndpoint, encryptPayload, b64u, unb64u };
