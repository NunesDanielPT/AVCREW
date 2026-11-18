'use strict';
// Notificação fixa no telemóvel enquanto há um trabalho/condução a decorrer (actualiza o tempo)
const W = require('./webpush');
const { pool } = require('./db');
const { nowLocal } = require('./localtime');

const ACT = { evento: '🎤 Em evento', viagem: '🧳 Em viagem', conducao: '🚐 A conduzir', trabalho: '🏢 A trabalhar' };
const hm = (min) => `${Math.floor(min / 60)}h${String(Math.floor(min % 60)).padStart(2, '0')}`;
const toMs = (s) => new Date(String(s).replace(' ', 'T') + 'Z').getTime();

async function openEntry(tpool, userId) {
  const [[o]] = await tpool.execute(
    `SELECT te.id, DATE_FORMAT(te.start_at, '%Y-%m-%d %H:%i:%s') AS start_at, te.activity, e.code AS event_code, e.title AS event_title, v.name AS vehicle
       FROM time_entries te JOIN people p ON p.id = te.person_id
       LEFT JOIN events e ON e.id = te.event_id LEFT JOIN vehicles v ON v.id = te.vehicle_id
      WHERE p.user_id = ? AND te.kind = 'ponto' AND te.end_at IS NULL ORDER BY te.start_at DESC LIMIT 1`, [userId]);
  return o || null;
}

function payload(o) {
  if (!o) return { type: 'clock-stop', tag: 'avcrew-clock' };
  const mins = Math.max(0, (toMs(nowLocal()) - toMs(o.start_at)) / 60000);
  return {
    type: 'clock', tag: 'avcrew-clock', link: '#/hoje', sticky: true, silent: true,
    title: `${ACT[o.activity] || '⏱ A trabalhar'} · ${hm(mins)}`,
    body: [`Desde ${o.start_at.slice(11, 16)}`, o.event_code ? `${o.event_code} ${o.event_title}` : '', o.vehicle || ''].filter(Boolean).join(' · '),
    startedAt: o.start_at, elapsedMin: Math.round(mins),
  };
}

// Envia o estado actual do ponto a todos os dispositivos da pessoa (início, fim, mudança)
async function clockPush(ctx, userId) {
  const o = await openEntry(ctx.tpool, userId);
  return W.sendToUsers(ctx.tpool, [userId], payload(o), { topic: `clock-${userId}`, ttl: o ? 3600 : 600, urgency: 'normal', force: true });
}

// De 10 em 10 minutos actualiza o tempo nas notificações; aviso se o ponto ficar aberto mais de 12 h
async function tick() {
  const T = require('./tenants');
  const [tenants] = await pool.query("SELECT * FROM tenants WHERE status = 'active'");
  for (const t of tenants) {
    try {
      const tp = T.getTenantPool(t);
      const [open] = await tp.query(
        `SELECT DISTINCT p.user_id FROM time_entries te JOIN people p ON p.id = te.person_id
           JOIN push_subscriptions s ON s.user_id = p.user_id
          WHERE te.kind = 'ponto' AND te.end_at IS NULL AND p.user_id IS NOT NULL`);
      for (const r of open) {
        const o = await openEntry(tp, r.user_id);
        if (!o) continue;
        const p = payload(o);
        if (p.elapsedMin >= 12 * 60 && p.elapsedMin < 12 * 60 + 10) {
          await W.sendToUsers(tp, [r.user_id], { title: 'Esqueceu-se de terminar o trabalho?', body: `Está a contar há ${hm(p.elapsedMin)}. Abra a app e carregue em "Terminar" (pode corrigir a hora).`, link: '#/hoje', tag: 'avcrew-clock-alert' }, { urgency: 'high' });
        }
        await W.sendToUsers(tp, [r.user_id], p, { topic: `clock-${r.user_id}`, ttl: 900, urgency: 'low', force: true });
      }
    } catch (err) {
      if (err.code !== 'ER_NO_SUCH_TABLE') console.error(`[avcrew] Push do ponto (empresa #${t.id}):`, err.code || err.message);
    }
  }
}
function startClockTicker() {
  setInterval(() => tick().catch((e) => console.error('[avcrew] Push do ponto:', e.message)), 10 * 60 * 1000).unref();
}

module.exports = { clockPush, startClockTicker, payload };
