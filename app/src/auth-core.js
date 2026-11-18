'use strict';
// Lógica de login / alteração de password partilhada entre Super Admin e empresas.
const cfg = require('./config');
const { pool } = require('./db');
const { verifyPassword, getDummyHash, hashPassword, validateNewPassword, issueCsrfToken } = require('./security');

const TABLES = new Set(['users', 'platform_admins']);
const GENERIC_FAIL = { error: 'INVALID_CREDENTIALS', message: 'Credenciais incorrectas.' };

/**
 * @param {object} o
 * @param {import('mysql2/promise').Pool} o.db  pool onde está a tabela
 * @param {'users'|'platform_admins'} o.table
 * @param {(action:string, extra:object)=>Promise<void>} o.audit
 */
async function attemptLogin({ db, table, username, password, audit }) {
  if (!TABLES.has(table)) throw new Error('Tabela inválida');
  if (!username || !password || username.length > 64 || password.length > 128) {
    return { ok: false, status: 400, body: GENERIC_FAIL };
  }

  const [rows] = await db.execute(
    `SELECT id, username, password_hash, is_active, must_change_password, failed_attempts, locked_until
       FROM ${table} WHERE username = ?`, [username]);
  const user = rows[0];

  if (!user) {
    await verifyPassword(await getDummyHash(), password);
    await audit('LOGIN_FAILED', { username, details: { reason: 'unknown_user' } });
    return { ok: false, status: 401, body: GENERIC_FAIL };
  }

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    await audit('LOGIN_BLOCKED', { userId: user.id, username });
    return { ok: false, status: 423, body: { error: 'ACCOUNT_LOCKED', message: 'Conta temporariamente bloqueada. Tente mais tarde.' } };
  }

  const ok = await verifyPassword(user.password_hash, password);
  if (!ok || !user.is_active) {
    const attempts = user.failed_attempts + 1;
    const lock = attempts >= cfg.maxFailedAttempts;
    if (lock) {
      await db.execute(
        `UPDATE ${table} SET failed_attempts = 0, locked_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE) WHERE id = ?`,
        [cfg.lockMinutes, user.id]);
    } else {
      await db.execute(`UPDATE ${table} SET failed_attempts = ? WHERE id = ?`, [attempts, user.id]);
    }
    await audit(lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
      { userId: user.id, username, details: { reason: !user.is_active ? 'inactive' : 'bad_password', attempts } });
    return { ok: false, status: 401, body: GENERIC_FAIL };
  }

  return { ok: true, user };
}

async function markLoginSuccess(db, table, userId, ip) {
  if (!TABLES.has(table)) throw new Error('Tabela inválida');
  await db.execute(
    `UPDATE ${table} SET failed_attempts = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(), last_login_ip = ? WHERE id = ?`,
    [ip, userId]);
}

// Regenera o ID de sessão (impede session fixation) e guarda a identidade
function startSession(req, auth) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.auth = auth;
      req.session.createdAt = Date.now();
      // Informação para a lista de "sessões activas"
      req.session.meta = { ip: req.ip, ua: String(req.get('user-agent') || '').slice(0, 200) };
      const csrfToken = issueCsrfToken(req);
      req.session.save((e) => (e ? reject(e) : resolve(csrfToken)));
    });
  });
}

async function changePassword({ db, table, user, currentPassword, newPassword, audit }) {
  if (!TABLES.has(table)) throw new Error('Tabela inválida');
  const [[row]] = await db.execute(`SELECT password_hash FROM ${table} WHERE id = ?`, [user.id]);
  if (!row || !(await verifyPassword(row.password_hash, String(currentPassword || '')))) {
    await audit('PASSWORD_CHANGE_FAILED', { userId: user.id, username: user.username });
    return { ok: false, status: 400, body: { error: 'BAD_CURRENT_PASSWORD', message: 'A password actual está incorrecta.' } };
  }
  const errors = validateNewPassword(newPassword, user.username);
  if (errors.length) return { ok: false, status: 400, body: { error: 'WEAK_PASSWORD', message: errors.join(' ') } };
  if (await verifyPassword(row.password_hash, newPassword)) {
    return { ok: false, status: 400, body: { error: 'SAME_PASSWORD', message: 'A nova password tem de ser diferente da actual.' } };
  }
  await db.execute(
    `UPDATE ${table} SET password_hash = ?, must_change_password = 0, password_changed_at = UTC_TIMESTAMP() WHERE id = ?`,
    [await hashPassword(newPassword), user.id]);
  await audit('PASSWORD_CHANGED', { userId: user.id, username: user.username });
  return { ok: true };
}

// Termina as sessões que correspondem a um filtro (ex.: todas as de uma empresa)
async function destroySessions({ type, tenantId = null, userId = null, exceptSessionId = '' }) {
  const conds = ["JSON_UNQUOTE(JSON_EXTRACT(data, '$.auth.type')) = ?"];
  const params = [type];
  if (tenantId !== null) { conds.push("JSON_EXTRACT(data, '$.auth.tenantId') = ?"); params.push(tenantId); }
  if (userId !== null) { conds.push("JSON_EXTRACT(data, '$.auth.userId') = ?"); params.push(userId); }
  conds.push('session_id <> ?'); params.push(exceptSessionId);
  await pool.execute(`DELETE FROM sessions WHERE ${conds.join(' AND ')}`, params);
}

module.exports = { attemptLogin, markLoginSuccess, startSession, changePassword, destroySessions, GENERIC_FAIL };
