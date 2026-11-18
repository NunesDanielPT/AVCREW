'use strict';
const { pool } = require('./db');
const cfg = require('./config');
const { hashPassword, generatePassword, validateNewPassword, audit } = require('./security');

// Cria a conta de Super Admin se ainda não existir nenhuma.
// A password inicial é temporária: o sistema obriga a alterá-la no 1.º login.
async function ensureSuperadmin() {
  const [[{ n }]] = await pool.query(
    "SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'superadmin'");
  if (n > 0) return;

  const [[role]] = await pool.query("SELECT id FROM roles WHERE code = 'superadmin'");
  let password = cfg.superadmin.password;
  let generated = false;
  if (!password || validateNewPassword(password).length) {
    if (password) console.warn('[avcrew] SUPERADMIN_PASSWORD não cumpre a política — a gerar uma aleatória.');
    password = generatePassword(20);
    generated = true;
  }

  const hash = await hashPassword(password);
  await pool.execute(
    `INSERT INTO users (username, email, full_name, password_hash, role_id, must_change_password)
     VALUES (?, ?, ?, ?, ?, 1)`,
    [cfg.superadmin.username, cfg.superadmin.email, cfg.superadmin.fullName, hash, role.id]);
  await audit(null, 'SUPERADMIN_CREATED', { username: cfg.superadmin.username });

  console.log('============================================================');
  console.log('[avcrew] Conta SUPER ADMIN criada');
  console.log(`[avcrew]   Utilizador: ${cfg.superadmin.username}`);
  if (generated) console.log(`[avcrew]   Password temporária: ${password}`);
  else console.log('[avcrew]   Password temporária: a definida em SUPERADMIN_PASSWORD');
  console.log('[avcrew]   Será obrigado a alterá-la no primeiro login.');
  console.log('============================================================');
}

module.exports = { ensureSuperadmin };
