'use strict';
const { pool } = require('./db');
const cfg = require('./config');
const { hashPassword, generatePassword, validateNewPassword, platformAudit } = require('./security');

// Cria a conta de Super Admin da plataforma se ainda não existir nenhuma.
async function ensureSuperadmin() {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM platform_admins');
  if (n > 0) return;

  let password = cfg.superadmin.password;
  let generated = false;
  if (!password || validateNewPassword(password).length) {
    if (password) console.warn('[avcrew] SUPERADMIN_PASSWORD não cumpre a política — a gerar uma aleatória.');
    password = generatePassword(20);
    generated = true;
  }

  await pool.execute(
    'INSERT INTO platform_admins (username, email, full_name, password_hash, must_change_password) VALUES (?, ?, ?, ?, 1)',
    [cfg.superadmin.username, cfg.superadmin.email, cfg.superadmin.fullName, await hashPassword(password)]);
  await platformAudit(null, 'SUPERADMIN_CREATED', { username: cfg.superadmin.username });

  console.log('============================================================');
  console.log('[avcrew] Conta SUPER ADMIN criada');
  console.log('[avcrew]   Entrar em: /admin/login');
  console.log(`[avcrew]   Utilizador: ${cfg.superadmin.username}`);
  if (generated) console.log(`[avcrew]   Password temporária: ${password}`);
  else console.log('[avcrew]   Password temporária: a definida em SUPERADMIN_PASSWORD');
  console.log('[avcrew]   Será obrigado a alterá-la no primeiro login.');
  console.log('============================================================');
}

module.exports = { ensureSuperadmin };
