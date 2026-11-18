'use strict';
// Alertas automáticos (por empresa). Corre ao arrancar, de hora a hora, e logo após
// guardar uma viatura. Cada alerta tem uma ref_key única por utilizador → nunca duplica.
// Para acrescentar alertas (certificados, formações, aniversários…): nova entrada em RULES.
const { pool } = require('./db');
const { getTenantPool } = require('./tenants');

const DAYS_BEFORE = 30;
const fmt = (d) => d.toISOString().slice(0, 10).split('-').reverse().join('/');
const iso = (d) => d.toISOString().slice(0, 10);

const RULES = [
  {
    kind: 'vehicle_inspection',
    minLevel: 60, // Moderação e Admin
    sql: `SELECT id, CONCAT_WS(' · ', name, plate) AS label, inspection_due AS due FROM vehicles
           WHERE is_active = 1 AND inspection_due IS NOT NULL
             AND inspection_due <= DATE_ADD(UTC_DATE(), INTERVAL ${DAYS_BEFORE} DAY)`,
    build: (r, expired) => ({
      key: `vehicle:${r.id}:inspection:${iso(r.due)}:${expired ? 'expired' : 'soon'}`,
      title: expired ? `Inspeção expirada: ${r.label}` : `Inspeção a terminar: ${r.label}`,
      body: `${expired ? 'A inspeção expirou a' : 'A inspeção é válida até'} ${fmt(r.due)}.`,
      link: `#/dados/vehicles/${r.id}`,
    }),
  },
  {
    kind: 'vehicle_insurance',
    minLevel: 60,
    sql: `SELECT id, CONCAT_WS(' · ', name, plate) AS label, insurance_due AS due, insurer_name FROM vehicles
           WHERE is_active = 1 AND insurance_due IS NOT NULL
             AND insurance_due <= DATE_ADD(UTC_DATE(), INTERVAL ${DAYS_BEFORE} DAY)`,
    build: (r, expired) => ({
      key: `vehicle:${r.id}:insurance:${iso(r.due)}:${expired ? 'expired' : 'soon'}`,
      title: expired ? `Seguro expirado: ${r.label}` : `Seguro a terminar: ${r.label}`,
      body: `${expired ? 'O seguro expirou a' : 'O seguro é válido até'} ${fmt(r.due)}${r.insurer_name ? ` (${r.insurer_name})` : ''}.`,
      link: `#/dados/vehicles/${r.id}`,
    }),
  },
];

async function checkTenant(tenant) {
  const tp = getTenantPool(tenant);
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  for (const rule of RULES) {
    const [items] = await tp.query(rule.sql);
    if (!items.length) continue;
    const [users] = await tp.query(
      'SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1 AND r.level >= ?', [rule.minLevel]);
    if (!users.length) continue;
    const rows = [];
    for (const it of items) {
      const due = it.due instanceof Date ? it.due : new Date(String(it.due) + 'T00:00:00Z');
      const n = rule.build({ ...it, due }, due < today);
      for (const u of users) rows.push([u.id, rule.kind, n.key.slice(0, 160), n.title.slice(0, 200), n.body.slice(0, 500), n.link]);
    }
    await tp.query('INSERT IGNORE INTO notifications (user_id, kind, ref_key, title, body, link) VALUES ?', [rows]);
  }
}

async function checkAll() {
  const [tenants] = await pool.query("SELECT * FROM tenants WHERE status = 'active'");
  for (const t of tenants) {
    try { await checkTenant(t); } catch (err) {
      console.error(`[avcrew] Alertas: falha na empresa #${t.id}:`, err.code || err.message);
    }
  }
}

function startScheduler() {
  checkAll().catch((e) => console.error('[avcrew] Alertas:', e.message));
  setInterval(() => checkAll().catch((e) => console.error('[avcrew] Alertas:', e.message)), 60 * 60 * 1000).unref();
}

module.exports = { checkTenant, startScheduler };
