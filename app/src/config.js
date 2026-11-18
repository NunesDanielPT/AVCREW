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

const encryptionKey = required('DATA_ENCRYPTION_KEY');
if (!/^[0-9a-fA-F]{64}$/.test(encryptionKey)) {
  console.error('[avcrew] DATA_ENCRYPTION_KEY tem de ter exactamente 64 caracteres hexadecimais (use: openssl rand -hex 32)');
  process.exit(1);
}

const dbHost = process.env.DB_HOST || 'avcrew-db';
const dbPort = parseInt(process.env.DB_PORT || '3306', 10);

module.exports = {
  port: parseInt(process.env.PORT || '3000', 10),
  trustProxy: parseInt(process.env.TRUST_PROXY || '0', 10),
  cookieSecure: (process.env.COOKIE_SECURE || 'true').toLowerCase() === 'true',
  // Domínio base. Empresas ficam em <codigo>.<BASE_DOMAIN>. Mudar de domínio = mudar só esta variável.
  baseDomain: (process.env.BASE_DOMAIN || '').trim().toLowerCase().replace(/^\.+|\.+$/g, ''),
  sessionSecret,
  encryptionKey,
  sessionIdleMinutes: parseInt(process.env.SESSION_IDLE_MINUTES || '30', 10),
  sessionAbsoluteHours: parseInt(process.env.SESSION_ABSOLUTE_HOURS || '10', 10),
  maxFailedAttempts: parseInt(process.env.MAX_FAILED_ATTEMPTS || '5', 10),
  lockMinutes: parseInt(process.env.LOCK_MINUTES || '15', 10),
  db: {
    host: dbHost,
    port: dbPort,
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
    database: process.env.DB_NAME || 'avcrew_platform',
  },
  provisioner: {
    host: dbHost,
    port: dbPort,
    user: process.env.PROVISIONER_DB_USER || 'avcrew_provisioner',
    password: required('PROVISIONER_DB_PASSWORD'),
  },
  // Endereço público usado nos emails quando não há BASE_DOMAIN (ex.: http://192.168.0.47:8090)
  publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  // Envio de email (opcional). Sem SMTP_HOST, o envio fica desligado.
  smtp: {
    host: (process.env.SMTP_HOST || '').trim(),
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: (process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
    user: (process.env.SMTP_USER || '').trim(),
    pass: process.env.SMTP_PASS || '',
    from: (process.env.SMTP_FROM || process.env.SMTP_USER || '').trim(),
  },
  superadmin: {
    username: (process.env.SUPERADMIN_USERNAME || 'daniel.nunes').trim().toLowerCase(),
    fullName: (process.env.SUPERADMIN_FULLNAME || 'Daniel Nunes').trim(),
    email: (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase() || null,
    password: process.env.SUPERADMIN_PASSWORD || '',
  },
};
