'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const cfg = require('../config');
const {
  verifyPassword, getDummyHash, hashPassword, validateNewPassword,
  issueCsrfToken, audit, requireAuth,
} = require('../security');

const router = express.Router();
const GENERIC_FAIL = { error: 'INVALID_CREDENTIALS', message: 'Utilizador ou password incorrectos.' };

// Máx. 10 tentativas de login por IP a cada 15 min (além do bloqueio por conta)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'TOO_MANY_REQUESTS', message: 'Demasiadas tentativas. Tente novamente mais tarde.' },
});

router.get('/csrf', (req, res) => {
  res.json({ csrfToken: issueCsrfToken(req) });
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!username || !password || username.length > 64 || password.length > 128) {
      return res.status(400).json(GENERIC_FAIL);
    }

    const [rows] = await pool.execute(
      'SELECT id, username, password_hash, is_active, must_change_password, failed_attempts, locked_until FROM users WHERE username = ?',
      [username]);
    const user = rows[0];

    if (!user) {
      await verifyPassword(await getDummyHash(), password); // tempo constante
      await audit(req, 'LOGIN_FAILED', { username, details: { reason: 'unknown_user' } });
      return res.status(401).json(GENERIC_FAIL);
    }

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      await audit(req, 'LOGIN_BLOCKED', { userId: user.id, username });
      return res.status(423).json({ error: 'ACCOUNT_LOCKED', message: 'Conta temporariamente bloqueada. Tente mais tarde.' });
    }

    const ok = await verifyPassword(user.password_hash, password);
    if (!ok || !user.is_active) {
      const attempts = user.failed_attempts + 1;
      const lock = attempts >= cfg.maxFailedAttempts;
      await pool.execute(
        `UPDATE users SET failed_attempts = ?, locked_until = ${lock ? 'DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)' : 'NULL'} WHERE id = ?`,
        lock ? [0, cfg.lockMinutes, user.id] : [attempts, user.id]);
      await audit(req, lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        { userId: user.id, username, details: { reason: !user.is_active ? 'inactive' : 'bad_password', attempts } });
      return res.status(401).json(GENERIC_FAIL);
    }

    // Novo ID de sessão no login → impede session fixation
    req.session.regenerate(async (err) => {
      if (err) return next(err);
      req.session.userId = user.id;
      req.session.createdAt = Date.now();
      const csrfToken = issueCsrfToken(req);
      await pool.execute(
        'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(), last_login_ip = ? WHERE id = ?',
        [req.ip, user.id]);
      await audit(req, 'LOGIN_SUCCESS', { userId: user.id, username });
      req.session.save((e) => {
        if (e) return next(e);
        res.json({ ok: true, mustChangePassword: !!user.must_change_password, csrfToken });
      });
    });
  } catch (err) { next(err); }
});

router.post('/logout', requireAuth, async (req, res) => {
  await audit(req, 'LOGOUT', { userId: req.user.id, username: req.user.username });
  req.session.destroy(() => {
    res.clearCookie('avcrew_sid', { path: '/' });
    res.json({ ok: true });
  });
});

router.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const [[row]] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!row || !(await verifyPassword(row.password_hash, String(currentPassword || '')))) {
      await audit(req, 'PASSWORD_CHANGE_FAILED', { userId: req.user.id, username: req.user.username });
      return res.status(400).json({ error: 'BAD_CURRENT_PASSWORD', message: 'A password actual está incorrecta.' });
    }
    const errors = validateNewPassword(newPassword, req.user.username);
    if (errors.length) return res.status(400).json({ error: 'WEAK_PASSWORD', message: errors.join(' ') });
    if (await verifyPassword(row.password_hash, newPassword)) {
      return res.status(400).json({ error: 'SAME_PASSWORD', message: 'A nova password tem de ser diferente da actual.' });
    }

    const hash = await hashPassword(newPassword);
    await pool.execute(
      'UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = UTC_TIMESTAMP() WHERE id = ?',
      [hash, req.user.id]);
    // Termina todas as outras sessões deste utilizador
    await pool.execute(
      "DELETE FROM sessions WHERE session_id <> ? AND JSON_EXTRACT(data, '$.userId') = ?",
      [req.sessionID, req.user.id]);
    await audit(req, 'PASSWORD_CHANGED', { userId: req.user.id, username: req.user.username });

    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = req.user.id;
      req.session.createdAt = Date.now();
      const csrfToken = issueCsrfToken(req);
      req.session.save(() => res.json({ ok: true, csrfToken }));
    });
  } catch (err) { next(err); }
});

module.exports = router;
