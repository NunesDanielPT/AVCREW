'use strict';
const cfg = require('./config');
const { pool } = require('./db');
const { getTenantById, getTenantPool } = require('./tenants');
const { isPendingAllowed } = require('./security');

// Descobre a empresa pelo subdomínio: <codigo>.<BASE_DOMAIN>
function hostTenant(req, res, next) {
  req.hostTenantSlug = null;
  const base = cfg.baseDomain;
  const host = (req.hostname || '').toLowerCase();
  if (base && host.endsWith('.' + base)) {
    const sub = host.slice(0, -(base.length + 1));
    if (/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(sub)) req.hostTenantSlug = sub;
  }
  next();
}

const unauth = (req, res) => {
  req.session.destroy(() => {});
  res.status(401).json({ error: 'UNAUTHENTICATED' });
};

// Utilizador de uma empresa. Revalida empresa e utilizador na BD a cada pedido:
// suspender uma empresa ou desactivar alguém tem efeito imediato.
async function requireTenantAuth(req, res, next) {
  // Já validado neste pedido (vários routers montados em /api) → não repetir as consultas
  if (req.user && req.tenant && req.tpool) return next();
  try {
    const a = req.session && req.session.auth;
    if (!a || a.type !== 'tenant') return res.status(401).json({ error: 'UNAUTHENTICATED' });
    const tenant = await getTenantById(a.tenantId);
    if (!tenant || tenant.status !== 'active') return unauth(req, res);
    if (req.hostTenantSlug && req.hostTenantSlug !== tenant.slug) return unauth(req, res);

    const tpool = getTenantPool(tenant);
    const [rows] = await tpool.execute(
      `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password,
              r.code AS role_code, r.name AS role_name, r.level AS role_level
         FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`, [a.userId]);
    const user = rows[0];
    if (!user || !user.is_active) return unauth(req, res);

    req.tenant = tenant;
    req.tpool = tpool;
    // Finanças: Moderação/Admin (≥60) ou o grupo "Financeiro"
    user.finance = user.role_level >= 60 || user.role_code === 'financeiro';
    req.user = user;
    // Demo pública: regista actividade e bloqueia o que estragaria a demo aos outros visitantes
    const demo = require('./demo');
    if (await demo.isDemoTenant(tenant.id)) {
      req.isDemo = true;
      demo.touch(req);
      const why = demo.blocked(req);
      if (why) return res.status(403).json({ error: 'DEMO', message: why });
    }
    if (user.must_change_password && !isPendingAllowed(req)) {
      return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
    }
    next();
  } catch (err) { next(err); }
}

async function requirePlatformAdmin(req, res, next) {
  try {
    const a = req.session && req.session.auth;
    if (!a || a.type !== 'platform') return res.status(401).json({ error: 'UNAUTHENTICATED' });
    const [rows] = await pool.execute(
      'SELECT id, username, full_name, email, is_active, must_change_password FROM platform_admins WHERE id = ?',
      [a.adminId]);
    const admin = rows[0];
    if (!admin || !admin.is_active) return unauth(req, res);
    req.admin = admin;
    if (admin.must_change_password && !isPendingAllowed(req)) {
      return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
    }
    next();
  } catch (err) { next(err); }
}

// O painel da plataforma nunca está disponível nos subdomínios das empresas
function platformHostOnly(req, res, next) {
  if (req.hostTenantSlug) return res.status(404).send('Não encontrado');
  next();
}

module.exports = { hostTenant, requireTenantAuth, requirePlatformAdmin, platformHostOnly };
