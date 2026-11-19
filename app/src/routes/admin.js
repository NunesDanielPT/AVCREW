'use strict';
// Painel do SUPER ADMIN (plataforma): autenticação e gestão das empresas
const express = require('express');
const rateLimit = require('express-rate-limit');
const cfg = require('../config');
const { pool } = require('../db');
const { verifyPassword, issueCsrfToken, platformAudit, hashPassword, generatePassword, tenantAudit } = require('../security');
const P = require('../platform');
const mailer = require('../mailer');
const { sendAccessEmail } = require('../access-mail');
const { attemptLogin, markLoginSuccess, startSession, changePassword, destroySessions } = require('../auth-core');
const T = require('../tenants');
const { requirePlatformAdmin } = require('../middleware');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'TOO_MANY_REQUESTS', message: 'Demasiadas tentativas. Tente novamente mais tarde.' },
});

const adminAudit = (req) => (action, o = {}) =>
  platformAudit(req, action, { adminId: o.userId ?? (req.admin && req.admin.id), username: o.username, tenantId: o.tenantId, details: o.details });

// ---------- Autenticação ----------
router.post('/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const audit = adminAudit(req);
    const r = await attemptLogin({ db: pool, table: 'platform_admins', username, password, audit });
    if (!r.ok) return res.status(r.status).json(r.body);

    await markLoginSuccess(pool, 'platform_admins', r.user.id, req.ip);
    await audit('LOGIN_SUCCESS', { userId: r.user.id, username });
    const csrfToken = await startSession(req, { type: 'platform', adminId: r.user.id });
    res.json({ ok: true, mustChangePassword: !!r.user.must_change_password, csrfToken });
  } catch (err) { next(err); }
});

router.post('/auth/logout', requirePlatformAdmin, async (req, res) => {
  await adminAudit(req)('LOGOUT', { username: req.admin.username });
  req.session.destroy(() => {
    res.clearCookie('avcrew_sid', { path: '/' });
    res.json({ ok: true });
  });
});

router.post('/auth/change-password', requirePlatformAdmin, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const r = await changePassword({
      db: pool, table: 'platform_admins', user: req.admin, currentPassword, newPassword, audit: adminAudit(req),
    });
    if (!r.ok) return res.status(r.status).json(r.body);
    await destroySessions({ type: 'platform', exceptSessionId: req.sessionID });
    const csrfToken = await startSession(req, { type: 'platform', adminId: req.admin.id });
    res.json({ ok: true, csrfToken });
  } catch (err) { next(err); }
});

router.get('/me', requirePlatformAdmin, (req, res) => {
  const a = req.admin;
  res.json({
    id: a.id, username: a.username, fullName: a.full_name, email: a.email,
    role: { code: 'superadmin', name: 'Super Admin', level: 100 },
    mustChangePassword: !!a.must_change_password,
    baseDomain: cfg.baseDomain || null,
    csrfToken: issueCsrfToken(req),
  });
});

// ---------- Empresas ----------
router.use('/tenants', requirePlatformAdmin);

router.get('/tenants', async (req, res, next) => {
  try { res.json({ tenants: await T.listTenants(), baseDomain: cfg.baseDomain || null }); } catch (err) { next(err); }
});

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/tenants', async (req, res, next) => {
  try {
    const b = req.body || {};
    const name = str(b.name, 150);
    const slug = T.normalizeSlug(b.slug);
    const nif = str(b.nif, 20);
    const contactEmail = str(b.contactEmail, 190).toLowerCase();
    const admin = {
      fullName: str(b.adminFullName, 150),
      username: str(b.adminUsername, 64).toLowerCase(),
      email: str(b.adminEmail, 190).toLowerCase(),
    };

    const errs = [];
    if (name.length < 2) errs.push('Indique o nome da empresa.');
    const slugErr = T.validateSlug(slug); if (slugErr) errs.push(slugErr);
    if (nif && !/^[0-9A-Za-z]{5,20}$/.test(nif)) errs.push('NIF inválido.');
    if (contactEmail && !EMAIL_RE.test(contactEmail)) errs.push('Email de contacto inválido.');
    if (admin.fullName.length < 2) errs.push('Indique o nome do administrador da empresa.');
    if (!/^[a-z0-9._-]{3,64}$/.test(admin.username)) errs.push('Utilizador do administrador: 3–64 caracteres (letras, números, . _ -).');
    if (admin.email && !EMAIL_RE.test(admin.email)) errs.push('Email do administrador inválido.');
    if (errs.length) return res.status(400).json({ error: 'VALIDATION', message: errs.join(' ') });

    if (await T.getTenantBySlug(slug)) {
      return res.status(409).json({ error: 'SLUG_TAKEN', message: 'Já existe uma empresa com esse código.' });
    }

    const { id, tempPassword } = await T.createTenant({ name, slug, nif, contactEmail, admin }, req.admin.id);
    await adminAudit(req)('TENANT_CREATED', { username: req.admin.username, tenantId: id, details: { slug, name } });
    let emailResult = null;
    if (b.sendEmail && admin.email) {
      const t = await T.getTenantById(id);
      emailResult = await sendAccessEmail(tenantReq(req, t), { to: admin.email, name: admin.fullName, username: admin.username, password: tempPassword });
    }
    res.status(201).json({
      ok: true, id, slug,
      loginUrl: cfg.baseDomain ? `https://${slug}.${cfg.baseDomain}/login` : null,
      admin: { username: admin.username, email: admin.email, tempPassword },
      emailResult,
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'SLUG_TAKEN', message: 'Já existe uma empresa com esse código.' });
    next(err);
  }
});

async function loadTenant(req, res) {
  const id = parseInt(req.params.id, 10);
  const t = Number.isInteger(id) ? await T.getTenantById(id) : null;
  if (!t || t.status === 'deleted' || t.status === 'provisioning') {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Empresa não encontrada.' });
    return null;
  }
  return t;
}

router.post('/tenants/:id/status', async (req, res, next) => {
  try {
    const t = await loadTenant(req, res); if (!t) return;
    const status = req.body && req.body.status;
    if (!['active', 'suspended'].includes(status)) return res.status(400).json({ error: 'VALIDATION' });
    await T.setTenantStatus(t, status);
    await adminAudit(req)(status === 'suspended' ? 'TENANT_SUSPENDED' : 'TENANT_ACTIVATED',
      { username: req.admin.username, tenantId: t.id, details: { slug: t.slug } });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/tenants/:id/export', async (req, res, next) => {
  try {
    const t = await loadTenant(req, res); if (!t) return;
    const payload = await T.exportTenant(t);
    await adminAudit(req)('TENANT_EXPORTED', { username: req.admin.username, tenantId: t.id, details: { slug: t.slug } });
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Disposition', `attachment; filename="avcrew_${t.slug}_${stamp}.json"`);
    res.set('Cache-Control', 'no-store');
    res.type('application/json').send(JSON.stringify(payload, null, 2));
  } catch (err) { next(err); }
});

// Apagar exige escrever o código da empresa E a password do Super Admin
router.post('/tenants/:id/delete', async (req, res, next) => {
  try {
    const t = await loadTenant(req, res); if (!t) return;
    const { confirmSlug, password } = req.body || {};
    if (confirmSlug !== t.slug) {
      return res.status(400).json({ error: 'CONFIRM_MISMATCH', message: 'O código escrito não corresponde ao da empresa.' });
    }
    const [[row]] = await pool.execute('SELECT password_hash FROM platform_admins WHERE id = ?', [req.admin.id]);
    if (!row || !(await verifyPassword(row.password_hash, String(password || '')))) {
      await adminAudit(req)('TENANT_DELETE_DENIED', { username: req.admin.username, tenantId: t.id });
      return res.status(400).json({ error: 'BAD_PASSWORD', message: 'Password incorrecta.' });
    }
    await T.deleteTenant(t);
    await adminAudit(req)('TENANT_DELETED', { username: req.admin.username, tenantId: t.id, details: { slug: t.slug, name: t.name, db: t.db_name } });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// =====================================================================
//  Gestão avançada (Super Admin)
// =====================================================================
const ah = (fn) => (req, res, next) => fn(req, res).catch(next);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 100;

// Pedido "simulado" de empresa, para reutilizar o envio de acessos por email
const tenantReq = (req, t) => ({ tenant: t, tpool: T.getTenantPool(t), protocol: req.protocol, get: (h) => req.get(h), ip: req.ip });

// ---------- Editar dados da empresa ----------
router.put('/tenants/:id', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  const b = req.body || {};
  const name = str(b.name, 150);
  const nif = str(b.nif, 20);
  const contactEmail = str(b.contactEmail, 190).toLowerCase();
  const errs = [];
  if (name.length < 2) errs.push('Indique o nome da empresa.');
  if (nif && !/^[0-9A-Za-z]{5,20}$/.test(nif)) errs.push('NIF inválido.');
  if (contactEmail && !EMAIL_RE.test(contactEmail)) errs.push('Email de contacto inválido.');
  if (errs.length) return res.status(400).json({ error: 'VALIDATION', message: errs.join(' ') });
  await pool.execute('UPDATE tenants SET name = ?, nif = ?, contact_email = ? WHERE id = ?', [name, nif || null, contactEmail || null, t.id]);
  await adminAudit(req)('TENANT_UPDATED', { username: req.admin.username, tenantId: t.id, details: { name } });
  res.json({ ok: true });
}));

// ---------- Contas de uma empresa ----------
router.get('/tenants/:id/users', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  const [rows] = await T.getTenantPool(t).query(
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password, u.last_login_at, u.locked_until,
            r.name AS role_name, r.level AS role_level
       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY r.level DESC, u.full_name`);
  res.json({ users: rows, smtpEnabled: await mailer.enabled() });
}));

// Perfis e pessoas sem conta (para o formulário de nova conta)
router.get('/tenants/:id/user-options', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  const tp = T.getTenantPool(t);
  const [roles] = await tp.query('SELECT code, name, level FROM roles ORDER BY level DESC');
  const [people] = await tp.query(
    "SELECT id, CONCAT_WS(' ', first_name, last_name) AS name, email, type FROM people WHERE user_id IS NULL AND is_active = 1 ORDER BY first_name, last_name LIMIT 1000");
  res.json({ roles, people, smtpEnabled: await mailer.enabled() });
}));

// Criar conta numa empresa (qualquer perfil, incluindo Admin)
router.post('/tenants/:id/users', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  const tp = T.getTenantPool(t);
  const b = req.body || {};
  const fullName = str(b.fullName, 150);
  const username = str(b.username, 64).toLowerCase();
  const email = str(b.email, 190).toLowerCase() || null;
  const personId = b.personId ? Number(b.personId) : null;
  const [[role]] = await tp.execute('SELECT id, code, level FROM roles WHERE code = ?', [String(b.roleCode || '')]);
  const errs = [];
  if (fullName.length < 2) errs.push('Indique o nome.');
  if (!/^[a-z0-9._-]{3,64}$/.test(username)) errs.push('Utilizador: 3–64 caracteres (letras minúsculas, números, . _ -).');
  if (email && !EMAIL_RE.test(email)) errs.push('Email inválido.');
  if (!role) errs.push('Escolha um perfil.');
  if (personId !== null && (!Number.isInteger(personId) || personId <= 0)) errs.push('Pessoa inválida.');
  if (errs.length) return res.status(400).json({ error: 'VALIDATION', message: errs.join(' ') });
  if (personId) {
    const [[p]] = await tp.execute('SELECT id, user_id FROM people WHERE id = ?', [personId]);
    if (!p) return res.status(400).json({ error: 'VALIDATION', message: 'Pessoa não encontrada.' });
    if (p.user_id) return res.status(409).json({ error: 'HAS_ACCOUNT', message: 'Essa pessoa já tem conta.' });
  }
  const tempPassword = generatePassword(16);
  const conn = await tp.getConnection();
  let newId;
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      'INSERT INTO users (username, email, full_name, password_hash, role_id, must_change_password) VALUES (?, ?, ?, ?, ?, 1)',
      [username, email, fullName, await hashPassword(tempPassword), role.id]);
    newId = r.insertId;
    if (personId) await conn.execute('UPDATE people SET user_id = ? WHERE id = ? AND user_id IS NULL', [newId, personId]);
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'DUPLICATE', message: 'Esse utilizador ou email já existe nesta empresa.' });
    throw err;
  } finally { conn.release(); }
  await adminAudit(req)('TENANT_USER_CREATED', { username: req.admin.username, tenantId: t.id, details: { user: username, role: role.code } });
  await tenantAudit(tp, req, 'SUPERADMIN_USER_CREATED', { username: `superadmin:${req.admin.username}`, details: { id: newId, user: username, role: role.code } });
  let emailResult = null;
  if (b.sendEmail) emailResult = await sendAccessEmail(tenantReq(req, t), { to: email, name: fullName, username, password: tempPassword });
  res.status(201).json({ ok: true, id: newId, username, email, tempPassword, emailResult, company: t.slug });
}));

async function loadTenantUser(req, res) {
  const t = await loadTenant(req, res); if (!t) return null;
  const uid = Number(req.params.uid);
  if (!Number.isInteger(uid) || uid <= 0) { res.status(400).json({ error: 'BAD_ID' }); return null; }
  const tp = T.getTenantPool(t);
  const [[u]] = await tp.execute('SELECT id, username, full_name, email FROM users WHERE id = ?', [uid]);
  if (!u) { res.status(404).json({ error: 'NOT_FOUND', message: 'Utilizador não encontrado.' }); return null; }
  return { t, tp, u };
}

router.put('/tenants/:id/users/:uid', ah(async (req, res) => {
  const x = await loadTenantUser(req, res); if (!x) return;
  const b = req.body || {};
  const sets = []; const params = [];
  if (b.isActive !== undefined) { sets.push('is_active = ?'); params.push(b.isActive ? 1 : 0); }
  if (b.unlock) sets.push('locked_until = NULL, failed_attempts = 0');
  if (!sets.length) return res.json({ ok: true });
  await x.tp.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, x.u.id]);
  if (b.isActive === false) await destroySessions({ type: 'tenant', tenantId: x.t.id, userId: x.u.id });
  await adminAudit(req)('TENANT_USER_UPDATED', { username: req.admin.username, tenantId: x.t.id, details: { user: x.u.username, ...b } });
  await tenantAudit(x.tp, req, 'SUPERADMIN_USER_UPDATED', { username: `superadmin:${req.admin.username}`, details: { user: x.u.username, ...b } });
  res.json({ ok: true });
}));

router.post('/tenants/:id/users/:uid/reset-password', ah(async (req, res) => {
  const x = await loadTenantUser(req, res); if (!x) return;
  const tempPassword = generatePassword(16);
  await x.tp.execute(
    'UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?',
    [await hashPassword(tempPassword), x.u.id]);
  await destroySessions({ type: 'tenant', tenantId: x.t.id, userId: x.u.id });
  await adminAudit(req)('TENANT_USER_PASSWORD_RESET', { username: req.admin.username, tenantId: x.t.id, details: { user: x.u.username } });
  await tenantAudit(x.tp, req, 'SUPERADMIN_PASSWORD_RESET', { username: `superadmin:${req.admin.username}`, details: { user: x.u.username } });
  let emailResult = null;
  if (req.body && req.body.sendEmail) {
    emailResult = await sendAccessEmail(tenantReq(req, x.t), { to: x.u.email, name: x.u.full_name, username: x.u.username, password: tempPassword });
  }
  res.json({ ok: true, username: x.u.username, email: x.u.email, tempPassword, emailResult });
}));

// ---------- Dados de demonstração ----------
router.post('/tenants/:id/demo-data', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  if (t.status !== 'active') return res.status(400).json({ error: 'VALIDATION', message: 'A empresa tem de estar activa.' });
  let counts;
  try {
    counts = await require('../demo-data').generate(T.getTenantPool(t));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: 'DEMO', message: err.message });
    throw err;
  }
  await adminAudit(req)('TENANT_DEMO_CREATED', { username: req.admin.username, tenantId: t.id, details: counts });
  require('../notifications').checkTenant(t).catch(() => {});
  res.json({ ok: true, counts });
}));

router.delete('/tenants/:id/demo-data', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  const counts = await require('../demo-data').remove(T.getTenantPool(t));
  await adminAudit(req)('TENANT_DEMO_REMOVED', { username: req.admin.username, tenantId: t.id, details: counts });
  res.json({ ok: true, counts });
}));

router.get('/tenants/:id/demo-data', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  res.json({ hasDemo: await require('../demo-data').hasDemo(T.getTenantPool(t)) });
}));

// ---------- Registos (por dia; guardados N dias) ----------
async function logsFrom(db, table, req, extraCols) {
  const day = DAY_RE.test(req.query.day || '') ? req.query.day : null;
  const q = str(req.query.q, 100);
  const where = []; const params = [];
  if (day) { where.push('created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(`${day} 00:00:00`, `${day} 00:00:00`); }
  if (q) { const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`; where.push('(username LIKE ? OR action LIKE ? OR ip LIKE ?)'); params.push(like, like, like); }
  if (req.query.onlyFailures === '1') where.push("(action LIKE '%FAILED%' OR action LIKE '%LOCKED%' OR action LIKE '%BLOCKED%' OR action LIKE '%DENIED%')");
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM \`${table}\` ${whereSql}`, params);
  const [rows] = await db.query(
    `SELECT id, ${extraCols} username, action, ip, user_agent, details, created_at FROM \`${table}\` ${whereSql}
      ORDER BY id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params);
  const [days] = await db.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS n,
            SUM(action LIKE '%FAILED%' OR action LIKE '%LOCKED%' OR action LIKE '%BLOCKED%' OR action LIKE '%DENIED%') AS failures
       FROM \`${table}\` GROUP BY day ORDER BY day DESC LIMIT 60`);
  return { rows, total, page, pageSize: PAGE, days, retentionDays: await P.retentionDays() };
}

router.get('/tenants/:id/logs', ah(async (req, res) => {
  const t = await loadTenant(req, res); if (!t) return;
  res.json(await logsFrom(T.getTenantPool(t), 'audit_log', req, 'user_id,'));
}));

router.get('/logs', requirePlatformAdmin, ah(async (req, res) => {
  const out = await logsFrom(pool, 'platform_audit', req, 'admin_id, tenant_id,');
  const [tenants] = await pool.query('SELECT id, name FROM tenants');
  out.tenantNames = Object.fromEntries(tenants.map((x) => [x.id, x.name]));
  res.json(out);
}));

// ---------- Definições da plataforma ----------
router.get('/settings', requirePlatformAdmin, ah(async (req, res) => {
  const s = await P.getSmtp();
  const panel = (await P.getSetting('smtp', null)) || null;
  res.json({
    migrated: P.isPlatformMigrated(),
    smtp: { source: s.source, host: s.host, port: s.port, secure: s.secure, user: s.user, from: s.from, hasPass: !!s.pass, fromPanel: !!panel },
    retentionDays: await P.retentionDays(),
    publicUrl: await P.getSetting('public_url', '') || '',
    envPublicUrl: cfg.publicUrl || '',
    baseDomain: cfg.baseDomain || '',
  });
}));

router.put('/settings', requirePlatformAdmin, ah(async (req, res) => {
  if (!P.isPlatformMigrated()) return res.status(409).json({ error: 'NOT_MIGRATED', message: 'Falta dar uma permissão na base de dados (ver instruções no ecrã).' });
  const b = req.body || {};
  if (b.smtp) {
    const h = String(b.smtp.host || '').trim();
    if (h && !/^[a-zA-Z0-9.-]{3,190}$/.test(h)) return res.status(400).json({ error: 'VALIDATION', message: 'Servidor SMTP inválido.' });
    if (b.smtp.from && !EMAIL_RE.test(String(b.smtp.from).trim())) return res.status(400).json({ error: 'VALIDATION', message: 'Remetente inválido.' });
    await P.saveSmtp(b.smtp, req.admin.id);
  }
  if (b.retentionDays !== undefined) {
    const d = parseInt(b.retentionDays, 10);
    if (!Number.isInteger(d) || d < 1 || d > 365) return res.status(400).json({ error: 'VALIDATION', message: 'Dias de registo: entre 1 e 365.' });
    await P.setSetting('audit_retention_days', d, req.admin.id);
  }
  if (b.publicUrl !== undefined) {
    const u = String(b.publicUrl || '').trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\/[^\s/]+(:\d+)?$/.test(u)) return res.status(400).json({ error: 'VALIDATION', message: 'Endereço público inválido (ex.: http://192.168.0.47:8090).' });
    await P.setSetting('public_url', u, req.admin.id);
  }
  await adminAudit(req)('PLATFORM_SETTINGS_UPDATED', { username: req.admin.username, details: { smtp: !!b.smtp, retention: b.retentionDays, publicUrl: b.publicUrl !== undefined } });
  res.json({ ok: true });
}));

router.post('/settings/test-email', requirePlatformAdmin, ah(async (req, res) => {
  const to = str(req.body && req.body.to, 190).toLowerCase() || req.admin.email;
  if (!to || !EMAIL_RE.test(to)) return res.status(400).json({ error: 'VALIDATION', message: 'Indique um email válido.' });
  try {
    await mailer.sendMail({
      to, fromName: 'AVCREW', subject: 'AVCREW — teste de email',
      text: 'Este é um email de teste da plataforma AVCREW. Se o recebeu, o envio está a funcionar.',
      html: '<p style="font-family:Arial,sans-serif">Este é um email de teste da plataforma <b>AVCREW</b>. Se o recebeu, o envio está a funcionar. ✔</p>',
    });
  } catch (err) {
    console.error('[avcrew] Teste de email falhou:', err.code || err.message);
    return res.status(400).json({ error: 'EMAIL_FAILED', message: `Falhou: ${err.code === 'SMTP_DISABLED' ? 'SMTP não configurado' : (err.response || err.code || err.message || 'erro desconhecido').toString().slice(0, 200)}` });
  }
  await adminAudit(req)('PLATFORM_TEST_EMAIL', { username: req.admin.username, details: { to } });
  res.json({ ok: true, to });
}));

// ---------- A minha conta (Super Admin) ----------
router.put('/me', requirePlatformAdmin, ah(async (req, res) => {
  const fullName = str(req.body && req.body.fullName, 150);
  const email = str(req.body && req.body.email, 190).toLowerCase();
  if (fullName.length < 2) return res.status(400).json({ error: 'VALIDATION', message: 'Indique o nome.' });
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'VALIDATION', message: 'Email inválido.' });
  await pool.execute('UPDATE platform_admins SET full_name = ?, email = ? WHERE id = ?', [fullName, email || null, req.admin.id]);
  await adminAudit(req)('SUPERADMIN_PROFILE_UPDATED', { username: req.admin.username });
  res.json({ ok: true });
}));

// =====================================================================
//  Cópias de segurança e espaço ocupado
// =====================================================================
const BK = require('../backup');
router.use('/backups', requirePlatformAdmin);
router.use('/storage', requirePlatformAdmin);

// Acções sensíveis pedem de novo a password do Super Admin
async function confirmAdmin(req, res) {
  const [[row]] = await pool.execute('SELECT password_hash FROM platform_admins WHERE id = ?', [req.admin.id]);
  if (!row || !(await verifyPassword(row.password_hash, String((req.body || {}).adminPassword || '')))) {
    await adminAudit(req)('BACKUP_DENIED', { username: req.admin.username });
    res.status(400).json({ error: 'BAD_PASSWORD', message: 'A sua password de Super Admin está incorrecta.' });
    return false;
  }
  return true;
}
const bkErr = (res, err) => res.status(err.status || 400).json({ error: 'BACKUP', message: err.userMessage || err.message });

router.get('/storage', ah(async (req, res) => { res.json(await BK.storage()); }));

router.get('/backups', ah(async (req, res) => {
  res.json({ backups: await BK.listBackups(), job: BK.jobState() });
}));

router.post('/backups', ah(async (req, res) => {
  if (!(await confirmAdmin(req, res))) return;
  const b = req.body || {};
  const tenantId = b.tenantId ? parseInt(b.tenantId, 10) : null;
  try {
    const job = BK.createBackup({ tenantId, password: b.password, adminId: req.admin.id });
    await adminAudit(req)('BACKUP_STARTED', { username: req.admin.username, tenantId, details: { scope: tenantId ? 'empresa' : 'todas' } });
    res.status(202).json({ ok: true, job });
  } catch (err) { bkErr(res, err); }
}));

router.post('/backups/upload', ah(async (req, res) => {
  try {
    const r = await BK.receiveUpload(req, String(req.query.name || ''));
    await adminAudit(req)('BACKUP_UPLOADED', { username: req.admin.username, details: { name: r.name, size: r.size } });
    res.status(201).json({ ok: true, ...r });
  } catch (err) { bkErr(res, err); }
}));

router.get('/backups/:name/download', ah(async (req, res) => {
  let file;
  try { file = BK.backupPath(req.params.name); } catch (err) { return bkErr(res, err); }
  if (!require('fs').existsSync(file)) return res.status(404).json({ error: 'NOT_FOUND', message: 'Cópia não encontrada.' });
  await adminAudit(req)('BACKUP_DOWNLOADED', { username: req.admin.username, details: { name: req.params.name } });
  res.set('Cache-Control', 'no-store');
  res.download(file, req.params.name);
}));

router.get('/backups/:name/info', ah(async (req, res) => {
  let file;
  try { file = BK.backupPath(req.params.name); } catch (err) { return bkErr(res, err); }
  const h = await BK.readHeader(file);
  if (!h) return res.status(404).json({ error: 'NOT_FOUND', message: 'Cópia inválida.' });
  res.json({ kind: h.kind, created: h.created, companies: h.companies.map((c, i) => ({ idx: i + 1, ...c })) });
}));

router.delete('/backups/:name', ah(async (req, res) => {
  try { await BK.removeBackup(req.params.name); } catch (err) { return bkErr(res, err); }
  await adminAudit(req)('BACKUP_DELETED', { username: req.admin.username, details: { name: req.params.name } });
  res.json({ ok: true });
}));

router.post('/backups/:name/restore', ah(async (req, res) => {
  if (!(await confirmAdmin(req, res))) return;
  const b = req.body || {};
  if (b.confirm !== 'RESTAURAR') return res.status(400).json({ error: 'CONFIRM', message: 'Escreva RESTAURAR para confirmar.' });
  try {
    const job = BK.restoreBackup({ name: req.params.name, password: String(b.password || ''), adminId: req.admin.id,
      scope: b.scope === 'all' ? 'all' : 'company', source: b.source, target: b.target === 'new' ? 'new' : 'replace',
      targetTenantId: b.targetTenantId, newSlug: b.newSlug, newName: b.newName });
    await adminAudit(req)('BACKUP_RESTORE_STARTED', { username: req.admin.username, details: { name: req.params.name, scope: b.scope, target: b.target, targetTenantId: b.targetTenantId, newSlug: b.newSlug } });
    res.status(202).json({ ok: true, job });
  } catch (err) { bkErr(res, err); }
}));

// =====================================================================
//  Demo pública (empresa de demonstração para visitantes do site)
// =====================================================================
const DEMO = require('../demo');
router.use('/demo', requirePlatformAdmin);

router.get('/demo', ah(async (req, res) => {
  const c = await DEMO.getConfig();
  let users = [];
  if (c.tenantId) {
    const t = await T.getTenantById(Number(c.tenantId));
    if (t && t.status !== 'deleted') {
      const [rows] = await T.getTenantPool(t).query(
        'SELECT u.id, u.username, u.full_name, r.name AS role_name, r.code AS role_code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1 ORDER BY r.level DESC, u.full_name');
      users = rows;
    }
  }
  const m = DEMO.modelInfo();
  let modelCreated = null;
  if (m.exists) { const h = await BK.readHeader(m.file); modelCreated = h && h.created; }
  res.json({ config: c, roles: DEMO.ROLES, users, model: { exists: m.exists, size: m.size || 0, created: modelCreated }, state: DEMO.publicState(), job: BK.jobState() });
}));

router.put('/demo', ah(async (req, res) => {
  const b = req.body || {};
  const tenantId = b.tenantId ? parseInt(b.tenantId, 10) : null;
  if (tenantId) {
    const t = await T.getTenantById(tenantId);
    if (!t || t.status === 'deleted') return res.status(400).json({ error: 'VALIDATION', message: 'Empresa inválida.' });
  }
  const accounts = {};
  for (const r of DEMO.ROLES) { const v = parseInt((b.accounts || {})[r.key], 10); if (Number.isInteger(v) && v > 0) accounts[r.key] = v; }
  const idleMin = Math.min(240, Math.max(5, parseInt(b.idleMin, 10) || 20));
  const enabled = !!b.enabled && !!tenantId && Object.keys(accounts).length > 0;
  await DEMO.setConfig({ enabled, tenantId, accounts, idleMin }, req.admin.id);
  DEMO.invalidate();
  await adminAudit(req)('DEMO_CONFIGURED', { username: req.admin.username, tenantId, details: { enabled, roles: Object.keys(accounts), idleMin } });
  res.json({ ok: true, enabled });
}));

router.post('/demo/model', ah(async (req, res) => {
  try {
    const job = await DEMO.saveModel(req.admin.id);
    await adminAudit(req)('DEMO_MODEL_SAVED', { username: req.admin.username });
    res.status(202).json({ ok: true, job });
  } catch (err) { bkErr(res, err); }
}));

router.post('/demo/reset', ah(async (req, res) => {
  try {
    const job = await DEMO.resetNow('manual');
    await adminAudit(req)('DEMO_RESET', { username: req.admin.username });
    res.status(202).json({ ok: true, job });
  } catch (err) { bkErr(res, err); }
}));

module.exports = router;
