'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const { SESSION_KEEP, KEEP_FOREVER, ABSOLUTE_FOREVER_MS, DEFAULT_KEEP } = require('./session-keep');
const MySQLStore = require('express-mysql-session')(session);
const helmet = require('helmet');

const cfg = require('./config');
const { waitForDb } = require('./db');
const { ensureSuperadmin } = require('./bootstrap');
const { csrfProtection, issueCsrfToken } = require('./security');
const { migrateAllTenants } = require('./tenants');
const { hostTenant, requireTenantAuth, platformHostOnly } = require('./middleware');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const dataRoutes = require('./routes/data');
const userRoutes = require('./routes/users');
const notificationRoutes = require('./routes/notifications');
const eventRoutes = require('./routes/events');
const settingsRoutes = require('./routes/settings');
const meRoutes = require('./routes/me');
const calendarRoutes = require('./routes/calendar');
const fileRoutes = require('./routes/files');
const teamRoutes = require('./routes/team');
const moneyRoutes = require('./routes/money');
const kmRoutes = require('./routes/km');
const pushRoutes = require('./routes/push');
const finvoiceRoutes = require('./routes/finvoices');
const { startClockTicker } = require('./clock-push');
const webpush = require('./webpush');
const { startScheduler } = require('./notifications');
const { getLogo, logoVersion, sendLogo } = require('./branding');
const { getTenantBySlug, getTenantPool } = require('./tenants');
const { migratePlatform, startPurgeScheduler } = require('./platform');

const PUBLIC = path.join(__dirname, '..', 'public');
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', cfg.trustProxy);

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      ...(cfg.cookieSecure ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  hsts: cfg.cookieSecure ? { maxAge: 31536000, includeSubDomains: true } : false,
  crossOriginEmbedderPolicy: false,
}));
app.use((req, res, next) => {
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.get('/health', (req, res) => res.json({ ok: true }));

// A fotografia de perfil precisa de um limite maior; o resto da API fica nos 50 KB
app.use('/api/me/photo', express.json({ limit: '500kb' }));
app.use('/api/settings/logo', express.json({ limit: '500kb' }));
app.use('/api/export/table', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '50kb' }));

const store = new MySQLStore({
  ...cfg.db,
  createDatabaseTable: false,
  clearExpired: true,
  checkExpirationInterval: 15 * 60 * 1000,
  schema: { tableName: 'sessions', columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' } },
});

// O cookie fica preso ao endereço exacto (empresa1.dominio ≠ empresa2.dominio):
// uma sessão de uma empresa nunca é enviada a outra.
app.use(session({
  name: 'avcrew_sid',
  secret: cfg.sessionSecret,
  store,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: cfg.cookieSecure,
    sameSite: 'strict',
    path: '/',
    maxAge: cfg.sessionIdleMinutes * 60 * 1000,
  },
}));

app.use((req, res, next) => {
  const s = req.session;
  // Contas das empresas: a escolha de cada um (por omissão, manter sessão iniciada). Super Admin: sempre o limite curto.
  const tenantSess = s && s.auth && s.auth.type === 'tenant';
  const keep = tenantSess ? (SESSION_KEEP.includes(s.keepMin) ? s.keepMin : DEFAULT_KEEP) : 0;
  // Sessão longa escolhida pelo utilizador: limite absoluto maior (o idle já vem no cookie.maxAge)
  const absMs = keep === KEEP_FOREVER ? ABSOLUTE_FOREVER_MS : Math.max(cfg.sessionAbsoluteHours * 3600 * 1000, keep * 60000);
  if (keep && s.cookie) s.cookie.maxAge = keep * 60000;
  if (s && s.auth && s.createdAt && Date.now() - s.createdAt > absMs) {
    return s.destroy(() => res.status(401).json({ error: 'SESSION_EXPIRED' }));
  }
  next();
});

app.use(hostTenant);

// ---- API ----
app.use('/api', csrfProtection);
app.use('/api/auth', authRoutes);
app.use('/api/admin', platformHostOnly, adminRoutes);
app.get('/api/me', requireTenantAuth, async (req, res) => {
  const u = req.user;
  const lv = await logoVersion(req.tpool).catch(() => null);
  const [[person]] = await req.tpool.execute('SELECT id, type FROM people WHERE user_id = ?', [u.id]).catch(() => [[null]]);
  res.json({
    personType: person ? person.type : null,
    personId: person ? person.id : null,
    finance: !!u.finance,
    demo: !!req.isDemo,
    logo: lv ? `/api/brand/logo?v=${lv}` : null,
    id: u.id, username: u.username, fullName: u.full_name, email: u.email,
    role: { code: u.role_code, name: u.role_name, level: u.role_level },
    company: { name: req.tenant.name, slug: req.tenant.slug },
    mustChangePassword: !!u.must_change_password,
    csrfToken: issueCsrfToken(req),
  });
});
// Logotipo da empresa: para utilizadores com sessão…
app.get('/api/brand/logo', requireTenantAuth, async (req, res, next) => {
  try { sendLogo(res, await getLogo(req.tpool)); } catch (err) { next(err); }
});
// …e na página de login, quando a empresa é conhecida pelo subdomínio
app.get('/api/auth/logo', async (req, res, next) => {
  try {
    if (!req.hostTenantSlug) return res.status(404).end();
    const t = await getTenantBySlug(req.hostTenantSlug);
    if (!t || t.status !== 'active') return res.status(404).end();
    sendLogo(res, await getLogo(getTenantPool(t)));
  } catch (err) { next(err); }
});
app.use('/api/users', userRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api', meRoutes);
app.use('/api', calendarRoutes);
app.use('/api', fileRoutes);
app.use('/api', teamRoutes);
app.use('/api', moneyRoutes);
app.use('/api', kmRoutes);
app.use('/api', pushRoutes);
app.use('/api', finvoiceRoutes);
app.use('/api', eventRoutes);
app.use('/api', dataRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

// ---- Páginas ----
// As páginas HTML levam ?v=<versão> nos ficheiros CSS/JS: em cada arranque (redeploy) a versão
// muda e o browser é obrigado a ir buscar os ficheiros novos. As próprias páginas nunca ficam em cache.
const fs = require('fs');
const BUILD = Date.now().toString(36);
const pageCache = new Map();
function renderPage(file) {
  if (!pageCache.has(file)) {
    const html = fs.readFileSync(path.join(PUBLIC, file), 'utf8')
      .replace(/(href|src)="(\/static\/[^"?]+\.(?:css|js))"/g, `$1="$2?v=${BUILD}"`);
    pageCache.set(file, html);
  }
  return pageCache.get(file);
}
const send = (file) => (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('html').send(renderPage(file));
};
const authType = (req) => req.session && req.session.auth && req.session.auth.type;
const onlyIf = (type, file, loginUrl) => (req, res) =>
  authType(req) === type ? send(file)(req, res) : res.redirect(loginUrl);

// Site público (no subdomínio de uma empresa vai directo para o login)
app.get('/', (req, res) => (req.hostTenantSlug ? res.redirect('/login') : send('index.html')(req, res)));

// Área de Cliente (empresas)
app.get('/login', (req, res) => (authType(req) === 'tenant' ? res.redirect('/app') : send('login.html')(req, res)));
app.get('/app', onlyIf('tenant', 'app.html', '/login'));
app.get('/alterar-password', onlyIf('tenant', 'change-password.html', '/login'));

// Painel Super Admin
app.get('/admin/login', platformHostOnly, (req, res) =>
  (authType(req) === 'platform' ? res.redirect('/admin') : send('admin-login.html')(req, res)));
app.get('/admin', platformHostOnly, onlyIf('platform', 'admin.html', '/admin/login'));
app.get('/admin/alterar-password', platformHostOnly, onlyIf('platform', 'change-password.html', '/admin/login'));

// Aplicação instalável (PWA): manifesto, service worker e página sem rede
const swSource = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8').replace('__BUILD__', BUILD);
app.get('/sw.js', (req, res) => {
  res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.send(swSource);
});
app.get('/manifest.webmanifest', (req, res) => {
  res.set({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.sendFile(path.join(PUBLIC, 'manifest.webmanifest'));
});
app.get('/offline.html', send('offline.html'));

// maxAge 0 + ETag: o browser confirma sempre se há versão nova (actualizações aparecem logo)
app.use('/static', express.static(PUBLIC, { index: false, dotfiles: 'deny', maxAge: 0, etag: true }));
app.use((req, res) => res.status(404).send('Não encontrado'));

app.use((err, req, res, next) => {
  console.error('[avcrew] Erro:', err);
  if (res.headersSent) return next(err);
  res.status(err.status === 400 ? 400 : 500).json({ error: 'SERVER_ERROR', message: 'Ocorreu um erro. Tente novamente.' });
});

(async () => {
  await waitForDb();
  await ensureSuperadmin();
  await migratePlatform();
  await migrateAllTenants();
  startScheduler();
  startPurgeScheduler();
  await webpush.vapid().catch((e) => console.error('[avcrew] Chaves de notificações:', e.message));
  startClockTicker();
  require('./demo').startScheduler();
  app.listen(cfg.port, '0.0.0.0', () =>
    console.log(`[avcrew] A correr na porta ${cfg.port}${cfg.baseDomain ? ` · domínio base ${cfg.baseDomain}` : ''}`));
})().catch((err) => {
  console.error('[avcrew] Falha no arranque:', err);
  process.exit(1);
});
