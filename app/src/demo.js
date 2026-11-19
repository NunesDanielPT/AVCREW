'use strict';
// Demo pública: uma empresa de demonstração onde visitantes do site entram com 1 clique (por papel).
// Tudo o que fizerem é desfeito: a empresa volta ao "modelo" guardado pelo Super Admin quando deixa
// de haver actividade (e todas as noites). As datas do modelo andam para a frente (semanas inteiras)
// para o calendário mostrar sempre eventos actuais.
const fs = require('fs');
const crypto = require('crypto');
const cfg = require('./config');
const P = require('./platform');

const KEY = 'public_demo';
const ROLES = [
  { key: 'admin', label: 'Gestor da empresa', desc: 'Vê e gere tudo: eventos, escalas, equipa, finanças e definições.' },
  { key: 'header', label: 'Chefe de equipa / produção', desc: 'Cria eventos, escala pessoas, aprova despesas e férias.' },
  { key: 'financeiro', label: 'Financeiro', desc: 'Horas, despesas, faturas dos freelancers e apuramento.' },
  { key: 'funcionario', label: 'Técnico da casa', desc: 'O dia-a-dia no telemóvel: serviços, ponto, despesas, férias.' },
  { key: 'freelancer', label: 'Freelancer', desc: 'Responde a pedidos, regista horas e envia faturas.' },
];
const state = { dirty: true, lastActivity: 0, lastReset: 0, resetting: false };

// Password interna do modelo (derivada da chave da máquina; o modelo nunca sai do servidor)
const modelPassword = () => crypto.createHmac('sha256', Buffer.from(cfg.encryptionKey, 'hex')).update('avcrew-demo-model').digest('hex');

async function getConfig() {
  const s = await P.getSetting(KEY, null);
  return s && typeof s === 'object' ? s : { enabled: false, tenantId: null, accounts: {}, idleMin: 20 };
}
async function setConfig(next, adminId) { await P.setSetting(KEY, next, adminId); }

let cache = { at: 0, cfg: null };
async function cached() {
  if (Date.now() - cache.at > 15000) cache = { at: Date.now(), cfg: await getConfig().catch(() => null) };
  return cache.cfg;
}
const invalidate = () => { cache.at = 0; };

async function isDemoTenant(tenantId) {
  const c = await cached();
  return !!(c && c.tenantId && Number(c.tenantId) === Number(tenantId));
}

// O que um visitante da demo NÃO pode fazer (para não estragar a demo aos outros nem enviar emails)
const BLOCKS = [
  [/^\/api\/auth\/change-password/, 'Na demo não é possível mudar a password.'],
  [/^\/api\/me\/profile/, 'Na demo não é possível alterar os dados da conta.'],
  [/^\/api\/me\/sessions/, 'Na demo não é possível terminar sessões.'],
  [/^\/api\/users/, 'Na demo não é possível gerir contas de acesso.'],
  [/^\/api\/settings/, 'Na demo não é possível mudar as definições da empresa.'],
];
function blocked(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  const url = req.originalUrl.split('?')[0];
  const b = BLOCKS.find(([re]) => re.test(url));
  return b ? b[1] : null;
}
function touch(req) {
  state.lastActivity = Date.now();
  if (req.method !== 'GET' && req.method !== 'HEAD') state.dirty = true;
}

// ---------- Modelo e reposição ----------
function modelInfo() {
  const BK = require('./backup');
  const file = BK.backupPath(BK.DEMO_FILE);
  if (!fs.existsSync(file)) return { exists: false };
  return { exists: true, size: fs.statSync(file).size, file };
}

function saveModel(adminId) {
  const BK = require('./backup');
  return getConfig().then((c) => {
    if (!c.tenantId) throw Object.assign(new Error('Escolha primeiro a empresa da demo.'), { status: 400 });
    return BK.createBackup({ tenantId: Number(c.tenantId), password: modelPassword(), adminId, fileName: BK.DEMO_FILE });
  });
}

const WEEK = 7 * 864e5;
function resetNow(reason) {
  const BK = require('./backup');
  return getConfig().then((c) => {
    if (!c.tenantId) throw Object.assign(new Error('A demo não está configurada.'), { status: 400 });
    if (!modelInfo().exists) throw Object.assign(new Error('Ainda não há modelo da demo guardado.'), { status: 400 });
    state.resetting = true;
    const job = BK.restoreBackup({
      name: BK.DEMO_FILE, password: modelPassword(), scope: 'company', source: 1, target: 'replace', targetTenantId: c.tenantId,
      jobKind: 'demo', label: `demo (${reason || 'manual'})`,
      // Semanas inteiras desde que o modelo foi guardado → os dias da semana mantêm-se
      shiftDays: (manifest) => Math.max(0, Math.round((Date.now() - new Date(manifest.created).getTime()) / WEEK)) * 7,
    });
    // Acompanha o fim do trabalho para actualizar o estado
    const t = setInterval(() => {
      const j = BK.jobState();
      if (!j || j.id !== job.id || j.status === 'running') return;
      clearInterval(t);
      state.resetting = false;
      if (j.status === 'done') { state.dirty = false; state.lastReset = Date.now(); console.log(`[avcrew] Demo reposta (${reason || 'manual'}).`); }
      else console.error('[avcrew] Falha a repor a demo:', j.error);
    }, 1000);
    t.unref();
    return job;
  });
}

// Verificação periódica: repõe depois de N minutos sem actividade, e uma vez por noite (às 4h)
function startScheduler() {
  const tick = async () => {
    try {
      const c = await getConfig();
      if (!c.enabled || !c.tenantId || state.resetting || !modelInfo().exists) return;
      const idle = Math.max(5, Number(c.idleMin) || 20) * 60000;
      const now = Date.now();
      const lisbonHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: process.env.APP_TZ || 'Europe/Lisbon', hour: '2-digit', hour12: false }).format(new Date()));
      const nightly = lisbonHour === 4 && now - state.lastReset > 3 * 3600e3;
      if ((state.dirty && now - state.lastActivity > idle) || nightly) {
        try { await resetNow(nightly ? 'noite' : 'sem actividade'); } catch (e) { if (e.status !== 409) console.error('[avcrew] Demo:', e.message); }
      }
    } catch (e) { console.error('[avcrew] Demo:', e.message); }
  };
  setInterval(tick, 2 * 60000).unref();
}

const publicState = () => ({ ...state });

module.exports = { ROLES, getConfig, setConfig, invalidate, isDemoTenant, blocked, touch, modelInfo, saveModel, resetNow, startScheduler, publicState };
