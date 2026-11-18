'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const helmet = require('helmet');

const cfg = require('./config');
const { waitForDb } = require('./db');
const { ensureSuperadmin } = require('./bootstrap');
const { csrfProtection, requireAuth, issueCsrfToken } = require('./security');
const authRoutes = require('./routes/auth');

const PUBLIC = path.join(__dirname, '..', 'public');
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', cfg.trustProxy);

// Cabeçalhos de segurança + Content-Security-Policy estrita (sem scripts inline/externos)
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

app.use(express.json({ limit: '50kb' }));

const store = new MySQLStore({
  ...cfg.db,
  createDatabaseTable: false,
  clearExpired: true,
  checkExpirationInterval: 15 * 60 * 1000,
  schema: { tableName: 'sessions', columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' } },
});

app.use(session({
  name: 'avcrew_sid',
  secret: cfg.sessionSecret,
  store,
  resave: false,
  saveUninitialized: false,
  rolling: true, // renova a cada pedido → expira após X min de inactividade
  cookie: {
    httpOnly: true,
    secure: cfg.cookieSecure,
    sameSite: 'strict',
    path: '/',
    maxAge: cfg.sessionIdleMinutes * 60 * 1000,
  },
}));

// Limite absoluto de duração da sessão (mesmo com actividade)
app.use((req, res, next) => {
  const s = req.session;
  if (s && s.userId && s.createdAt && Date.now() - s.createdAt > cfg.sessionAbsoluteHours * 3600 * 1000) {
    return s.destroy(() => res.status(401).json({ error: 'SESSION_EXPIRED' }));
  }
  next();
});

// ---- API ----
app.use('/api', csrfProtection);
app.use('/api/auth', authRoutes);
app.get('/api/me', requireAuth, (req, res) => {
  const u = req.user;
  res.json({
    id: u.id, username: u.username, fullName: u.full_name, email: u.email,
    role: { code: u.role_code, name: u.role_name, level: u.role_level },
    mustChangePassword: !!u.must_change_password,
    csrfToken: issueCsrfToken(req),
  });
});
app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

// ---- Páginas ----
const page = (file) => (req, res) => res.sendFile(path.join(PUBLIC, file));
const pageAuthOnly = (file) => (req, res) =>
  req.session && req.session.userId ? res.sendFile(path.join(PUBLIC, file)) : res.redirect('/login');

app.get('/', (req, res) => res.redirect(req.session && req.session.userId ? '/app' : '/login'));
app.get('/login', (req, res) =>
  req.session && req.session.userId ? res.redirect('/app') : page('login.html')(req, res));
app.get('/app', pageAuthOnly('app.html'));
app.get('/alterar-password', pageAuthOnly('change-password.html'));
app.use('/static', express.static(PUBLIC, { index: false, dotfiles: 'deny', maxAge: '1h' }));

app.use((req, res) => res.status(404).send('Não encontrado'));

// Erros: nunca expor detalhes internos ao cliente
app.use((err, req, res, next) => {
  console.error('[avcrew] Erro:', err);
  if (res.headersSent) return next(err);
  res.status(err.status === 400 ? 400 : 500).json({ error: 'SERVER_ERROR', message: 'Ocorreu um erro. Tente novamente.' });
});

(async () => {
  await waitForDb();
  await ensureSuperadmin();
  app.listen(cfg.port, '0.0.0.0', () => console.log(`[avcrew] A correr na porta ${cfg.port}`));
})().catch((err) => {
  console.error('[avcrew] Falha no arranque:', err);
  process.exit(1);
});
