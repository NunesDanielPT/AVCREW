'use strict';
const crypto = require('crypto');
const argon2 = require('argon2');
const { pool } = require('./db');

// Argon2id — algoritmo recomendado pela OWASP para passwords
const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

const hashPassword = (pw) => argon2.hash(pw, ARGON_OPTS);
const verifyPassword = async (hash, pw) => {
  try { return await argon2.verify(hash, pw); } catch { return false; }
};

// Hash falso usado quando o utilizador não existe, para o tempo de resposta ser igual
// (impede descobrir que usernames existem).
let dummyHash = null;
async function getDummyHash() {
  if (!dummyHash) dummyHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
  return dummyHash;
}

function validateNewPassword(pw, username) {
  const errors = [];
  if (typeof pw !== 'string') return ['Password inválida.'];
  if (pw.length < 12) errors.push('Mínimo de 12 caracteres.');
  if (pw.length > 128) errors.push('Máximo de 128 caracteres.');
  if (!/[a-z]/.test(pw)) errors.push('Pelo menos uma letra minúscula.');
  if (!/[A-Z]/.test(pw)) errors.push('Pelo menos uma letra maiúscula.');
  if (!/[0-9]/.test(pw)) errors.push('Pelo menos um número.');
  if (!/[^A-Za-z0-9]/.test(pw)) errors.push('Pelo menos um símbolo.');
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) {
    errors.push('Não pode conter o nome de utilizador.');
  }
  return errors;
}

function generatePassword(len = 20) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%&*?-_+='];
  const all = sets.join('');
  const chars = sets.map((s) => s[crypto.randomInt(s.length)]);
  while (chars.length < len) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

// ---- CSRF (token sincronizado guardado na sessão) ----
function issueCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = req.get('x-csrf-token') || '';
  const expected = req.session && req.session.csrfToken;
  if (!expected || sent.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected))) {
    return res.status(403).json({ error: 'CSRF_INVALID' });
  }
  next();
}

// ---- Auditoria ----
async function audit(req, action, { userId = null, username = null, details = null } = {}) {
  try {
    await pool.execute(
      'INSERT INTO audit_log (user_id, username, action, ip, user_agent, details) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, username, action, req ? req.ip : null,
       req ? String(req.get('user-agent') || '').slice(0, 255) : null,
       details ? JSON.stringify(details) : null]
    );
  } catch (err) {
    console.error('[avcrew] Falha ao escrever auditoria:', err.code || err.message);
  }
}

// ---- Autenticação / autorização ----
async function loadUser(id) {
  const [rows] = await pool.execute(
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password,
            r.code AS role_code, r.name AS role_name, r.level AS role_level
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?`, [id]);
  return rows[0] || null;
}

// O utilizador é relido da BD a cada pedido: se for desactivado ou mudar de perfil,
// o efeito é imediato.
async function requireAuth(req, res, next) {
  try {
    const uid = req.session && req.session.userId;
    if (!uid) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    const user = await loadUser(uid);
    if (!user || !user.is_active) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: 'UNAUTHENTICATED' });
    }
    req.user = user;
    const allowedWhilePending = ['/api/auth/change-password', '/api/auth/logout', '/api/me'];
    if (user.must_change_password && !allowedWhilePending.includes(req.originalUrl.split('?')[0])) {
      return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
    }
    next();
  } catch (err) { next(err); }
}

// Uso futuro: requireLevel(60) → só moderação para cima
const requireLevel = (min) => (req, res, next) =>
  req.user && req.user.role_level >= min ? next() : res.status(403).json({ error: 'FORBIDDEN' });

module.exports = {
  hashPassword, verifyPassword, getDummyHash, validateNewPassword, generatePassword,
  issueCsrfToken, csrfProtection, audit, loadUser, requireAuth, requireLevel,
};
