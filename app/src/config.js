'use strict';

function required(name) {
  const v = process.env[name];
  if (!v || !v.trim()) {
    console.error(`[avcrew] Variável de ambiente obrigatória em falta: ${name}`);
    process.exit(1);
  }
  return v.trim();
}

const sessionSecret = required('SESSION_SECRET');
if (sessionSecret.length < 32) {
  console.error('[avcrew] SESSION_SECRET demasiado curto (mínimo 32 caracteres; use: openssl rand -hex 32)');
  process.exit(1);
}

module.exports = {
  port: parseInt(process.env.PORT || '3000', 10),
  // Nº de proxies à frente da app (ex.: Nginx Proxy Manager = 1). Necessário para IP real e cookies secure.
  trustProxy: parseInt(process.env.TRUST_PROXY || '0', 10),
  // true quando a app é servida por HTTPS (obrigatório em produção)
  cookieSecure: (process.env.COOKIE_SECURE || 'true').toLowerCase() === 'true',
  sessionSecret,
  sessionIdleMinutes: parseInt(process.env.SESSION_IDLE_MINUTES || '30', 10),
  sessionAbsoluteHours: parseInt(process.env.SESSION_ABSOLUTE_HOURS || '10', 10),
  maxFailedAttempts: parseInt(process.env.MAX_FAILED_ATTEMPTS || '5', 10),
  lockMinutes: parseInt(process.env.LOCK_MINUTES || '15', 10),
  db: {
    host: process.env.DB_HOST || 'avcrew-db',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
    database: process.env.DB_NAME || 'avcrew',
  },
  superadmin: {
    username: (process.env.SUPERADMIN_USERNAME || 'daniel.nunes').trim().toLowerCase(),
    fullName: (process.env.SUPERADMIN_FULLNAME || 'Daniel Nunes').trim(),
    email: (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase() || null,
    password: process.env.SUPERADMIN_PASSWORD || '',
  },
};
