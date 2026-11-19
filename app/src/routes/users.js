'use strict';
// Contas de acesso dentro de uma empresa.
// Regra: só se gerem contas com nível INFERIOR ao próprio (o Admin pode também gerir outros Admins).
const express = require('express');
const { hashPassword, verifyPassword, generatePassword, tenantAudit } = require('../security');
const mailer = require('../mailer');
const { loginInfo, sendAccessEmail } = require('../access-mail');
const { destroySessions } = require('../auth-core');
const { requireTenantAuth } = require('../middleware');

const router = express.Router();
router.use(requireTenantAuth);
router.use((req, res, next) =>
  req.user.role_level >= 50 ? next() : res.status(403).json({ error: 'FORBIDDEN', message: 'Sem permissão.' }));

const ADMIN_LEVEL = 80;
const canManageLevel = (me, level) => level < me.role_level || (me.role_level >= ADMIN_LEVEL && level === me.role_level);
// O grupo Financeiro vê dados sensíveis (valores, faturas): só Moderação/Admin o atribuem ou gerem
const canAssign = (me, role) => canManageLevel(me, role.level) && (role.code !== 'financeiro' || me.role_level >= 60);
const USERNAME_RE = /^[a-z0-9._-]{3,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const audit = (req, action, details) =>
  tenantAudit(req.tpool, req, action, { userId: req.user.id, username: req.user.username, details });

async function getRole(db, code) {
  const [[role]] = await db.execute('SELECT id, code, name, level FROM roles WHERE code = ?', [code]);
  return role || null;
}

router.get('/roles', async (req, res, next) => {
  try {
    const [roles] = await req.tpool.query('SELECT code, name, level FROM roles ORDER BY level DESC');
    res.json({
      roles: roles.filter((r) => canAssign(req.user, r)),
      smtpEnabled: await mailer.enabled(),
      access: { ...(await loginInfo(req)), empresa: req.tenant.name },
    });
  } catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await req.tpool.query(
      `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password, u.last_login_at,
              u.locked_until, r.code AS role_code, r.name AS role_name, r.level AS role_level,
              p.id AS person_id, p.type AS person_type,
              (SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = p.id) AS photo_v
         FROM users u JOIN roles r ON r.id = u.role_id
         LEFT JOIN people p ON p.user_id = u.id
        ORDER BY r.level DESC, u.full_name`);
    res.json({
      users: rows.map((u) => ({ ...u, canManage: u.id !== req.user.id && canAssign(req.user, { code: u.role_code, level: u.role_level }) })),
    });
  } catch (err) { next(err); }
});

// Pessoas da base de dados que ainda não têm conta (para "dar acesso")
router.get('/candidates', async (req, res, next) => {
  try {
    const [rows] = await req.tpool.query(
      `SELECT id, type, CONCAT_WS(' ', first_name, last_name) AS name, email
         FROM people WHERE user_id IS NULL AND is_active = 1 ORDER BY last_name, first_name LIMIT 2000`);
    res.json({ people: rows });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const fullName = str(b.fullName, 150);
    const username = str(b.username, 64).toLowerCase();
    const email = str(b.email, 190).toLowerCase() || null;
    const personId = b.personId ? Number(b.personId) : null;
    const role = await getRole(req.tpool, String(b.roleCode || ''));

    const errs = [];
    if (fullName.length < 2) errs.push('Indique o nome.');
    if (!USERNAME_RE.test(username)) errs.push('Utilizador: 3–64 caracteres (letras minúsculas, números, . _ -).');
    if (email && !EMAIL_RE.test(email)) errs.push('Email inválido.');
    if (!role) errs.push('Escolha um perfil.');
    else if (!canAssign(req.user, role)) errs.push('Não pode atribuir esse perfil.');
    if (personId !== null && (!Number.isInteger(personId) || personId <= 0)) errs.push('Pessoa inválida.');
    if (errs.length) return res.status(400).json({ error: 'VALIDATION', message: errs.join(' ') });

    if (personId) {
      const [[p]] = await req.tpool.execute('SELECT id, user_id FROM people WHERE id = ?', [personId]);
      if (!p) return res.status(400).json({ error: 'VALIDATION', message: 'Pessoa não encontrada.' });
      if (p.user_id) return res.status(409).json({ error: 'HAS_ACCOUNT', message: 'Essa pessoa já tem conta.' });
    }

    const tempPassword = generatePassword(16);
    const conn = await req.tpool.getConnection();
    let newId;
    try {
      await conn.beginTransaction();
      const [r] = await conn.execute(
        `INSERT INTO users (username, email, full_name, password_hash, role_id, must_change_password, created_by)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
        [username, email, fullName, await hashPassword(tempPassword), role.id, req.user.id]);
      newId = r.insertId;
      if (personId) await conn.execute('UPDATE people SET user_id = ? WHERE id = ? AND user_id IS NULL', [newId, personId]);
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'DUPLICATE', message: 'Esse utilizador ou email já existe.' });
      throw err;
    } finally { conn.release(); }

    await audit(req, 'USER_CREATED', { id: newId, username, role: role.code });
    let emailResult = null;
    if (b.sendEmail) {
      emailResult = await sendAccessEmail(req, { to: email, name: fullName, username, password: tempPassword });
      if (emailResult.sent) await audit(req, 'USER_ACCESS_EMAILED', { id: newId });
    }
    res.status(201).json({ ok: true, id: newId, username, fullName, email, tempPassword, emailResult });
  } catch (err) { next(err); }
});

async function loadTarget(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: 'BAD_ID' }); return null; }
  const [[u]] = await req.tpool.execute(
    `SELECT u.id, u.username, u.full_name, u.email, u.password_hash, u.must_change_password, r.level AS role_level, r.code AS role_code
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`, [id]);
  if (!u) { res.status(404).json({ error: 'NOT_FOUND' }); return null; }
  if (u.id === req.user.id || !canAssign(req.user, { code: u.role_code, level: u.role_level })) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Não pode gerir esta conta.' }); return null;
  }
  return u;
}

router.put('/:id', async (req, res, next) => {
  try {
    const u = await loadTarget(req, res); if (!u) return;
    const b = req.body || {};
    const sets = []; const params = []; const details = { id: u.id };
    if (b.roleCode !== undefined) {
      const role = await getRole(req.tpool, String(b.roleCode));
      if (!role || !canAssign(req.user, role)) return res.status(400).json({ error: 'VALIDATION', message: 'Perfil inválido.' });
      sets.push('role_id = ?'); params.push(role.id); details.role = role.code;
    }
    if (b.isActive !== undefined) {
      sets.push('is_active = ?'); params.push(b.isActive ? 1 : 0); details.active = !!b.isActive;
    }
    if (b.unlock) { sets.push('locked_until = NULL, failed_attempts = 0'); details.unlock = true; }
    if (!sets.length) return res.json({ ok: true });
    await req.tpool.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, u.id]);
    if (b.isActive === false || b.roleCode !== undefined) {
      await destroySessions({ type: 'tenant', tenantId: req.tenant.id, userId: u.id });
    }
    await audit(req, 'USER_UPDATED', details);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.post('/:id/reset-password', async (req, res, next) => {
  try {
    const u = await loadTarget(req, res); if (!u) return;
    const tempPassword = generatePassword(16);
    await req.tpool.execute(
      'UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?',
      [await hashPassword(tempPassword), u.id]);
    await destroySessions({ type: 'tenant', tenantId: req.tenant.id, userId: u.id });
    await audit(req, 'USER_PASSWORD_RESET', { id: u.id });
    let emailResult = null;
    if (req.body && req.body.sendEmail) {
      emailResult = await sendAccessEmail(req, { to: u.email, name: u.full_name, username: u.username, password: tempPassword });
      if (emailResult.sent) await audit(req, 'USER_ACCESS_EMAILED', { id: u.id });
    }
    res.json({ ok: true, username: u.username, fullName: u.full_name, email: u.email, tempPassword, emailResult });
  } catch (err) { next(err); }
});

// Envia por email os acessos que acabaram de ser mostrados no ecrã.
// Só funciona com a password temporária ACTUAL (ainda não usada) — não permite enviar outra coisa.
router.post('/:id/send-access', async (req, res, next) => {
  try {
    const u = await loadTarget(req, res); if (!u) return;
    const password = String((req.body && req.body.password) || '');
    if (!u.must_change_password || !(await verifyPassword(u.password_hash, password))) {
      return res.status(400).json({ error: 'NOT_TEMP', message: 'A password temporária já foi usada ou não corresponde. Gere uma nova password.' });
    }
    const r = await sendAccessEmail(req, { to: u.email, name: u.full_name, username: u.username, password });
    if (!r.sent) return res.status(400).json({ error: 'EMAIL_NOT_SENT', message: r.reason });
    await audit(req, 'USER_ACCESS_EMAILED', { id: u.id });
    res.json({ ok: true, to: u.email });
  } catch (err) { next(err); }
});

module.exports = router;
