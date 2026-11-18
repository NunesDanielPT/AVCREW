'use strict';
// Alertas automáticos de validade (por empresa). Correm ao arrancar, de hora a hora e após guardar.
// Cada alerta tem uma chave estável por utilizador → nunca repete (nem na plataforma nem por email).
const { pool } = require('./db');
const { getTenantPool } = require('./tenants');
const { notifyUsers, usersWithLevel } = require('./notify');

const DAYS_BEFORE = 30;
const fmt = (d) => d.toISOString().slice(0, 10).split('-').reverse().join('/');
const iso = (d) => d.toISOString().slice(0, 10);
const managers = (tp) => usersWithLevel(tp, 60); // Moderação e Admin

const RULES = [
  {
    kind: 'vehicle_inspection',
    sql: `SELECT id, CONCAT_WS(' · ', name, plate) AS label, inspection_due AS due FROM vehicles
           WHERE is_active = 1 AND inspection_due IS NOT NULL AND inspection_due <= DATE_ADD(UTC_DATE(), INTERVAL ${DAYS_BEFORE} DAY)`,
    recipients: (tp) => managers(tp),
    build: (r, expired) => ({
      key: `vehicle:${r.id}:inspection:${iso(r.due)}:${expired ? 'expired' : 'soon'}`,
      title: expired ? `Inspeção expirada: ${r.label}` : `Inspeção a terminar: ${r.label}`,
      body: `${expired ? 'A inspeção expirou a' : 'A inspeção é válida até'} ${fmt(r.due)}.`,
      link: `#/dados/vehicles/${r.id}`,
    }),
  },
  {
    kind: 'vehicle_insurance',
    sql: `SELECT id, CONCAT_WS(' · ', name, plate) AS label, insurance_due AS due, insurer_name FROM vehicles
           WHERE is_active = 1 AND insurance_due IS NOT NULL AND insurance_due <= DATE_ADD(UTC_DATE(), INTERVAL ${DAYS_BEFORE} DAY)`,
    recipients: (tp) => managers(tp),
    build: (r, expired) => ({
      key: `vehicle:${r.id}:insurance:${iso(r.due)}:${expired ? 'expired' : 'soon'}`,
      title: expired ? `Seguro expirado: ${r.label}` : `Seguro a terminar: ${r.label}`,
      body: `${expired ? 'O seguro expirou a' : 'O seguro é válido até'} ${fmt(r.due)}${r.insurer_name ? ` (${r.insurer_name})` : ''}.`,
      link: `#/dados/vehicles/${r.id}`,
    }),
  },
  {
    kind: 'certificate_expiry',
    sql: `SELECT c.id, c.name AS label, c.expires_at AS due, p.user_id, CONCAT_WS(' ', p.first_name, p.last_name) AS person
            FROM certificates c JOIN people p ON p.id = c.person_id
           WHERE c.is_active = 1 AND p.is_active = 1 AND c.expires_at IS NOT NULL
             AND c.expires_at <= DATE_ADD(UTC_DATE(), INTERVAL ${DAYS_BEFORE} DAY)`,
    // O próprio e os responsáveis
    recipients: async (tp, r) => [...(await managers(tp)), r.user_id].filter(Boolean),
    build: (r, expired) => ({
      key: `certificate:${r.id}:${iso(r.due)}:${expired ? 'expired' : 'soon'}`,
      title: expired ? `Certificado expirado: ${r.label} (${r.person})` : `Certificado a terminar: ${r.label} (${r.person})`,
      body: `${expired ? 'Expirou a' : 'Válido até'} ${fmt(r.due)}.`,
      link: `#/dados/certificates/${r.id}`,
    }),
  },
];

async function checkTenant(tenant) {
  const tp = getTenantPool(tenant);
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  for (const rule of RULES) {
    let items;
    try { [items] = await tp.query(rule.sql); } catch (err) { if (err.code === 'ER_NO_SUCH_TABLE') continue; throw err; }
    for (const it of items) {
      const due = it.due instanceof Date ? it.due : new Date(String(it.due) + 'T00:00:00Z');
      const n = rule.build({ ...it, due }, due < today);
      const users = await rule.recipients(tp, it);
      await notifyUsers({ tpool: tp, tenant }, users, { ...n, kind: rule.kind, stable: true });
    }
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
