'use strict';
// Férias: dias úteis (sem fins de semana e feriados) e saldo anual por pessoa
const D2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${D2(d.getUTCMonth() + 1)}-${D2(d.getUTCDate())}`;
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);

function easter(y) { // algoritmo de Meeus/Jones/Butcher
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100; const d = Math.floor(b / 4); const e = b % 4;
  const f = Math.floor((b + 8) / 25); const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7; const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}

const DEFAULTS = { default_days: 22, carnaval: false, municipal: '', municipal_name: '' };

// Feriados nacionais de Portugal (+ Carnaval e feriado municipal se configurados)
function holidays(y, cfg = DEFAULTS) {
  const e = easter(y);
  const list = [
    [`${y}-01-01`, 'Ano Novo'], [iso(addDays(e, -2)), 'Sexta-feira Santa'], [iso(e), 'Páscoa'], [`${y}-04-25`, 'Dia da Liberdade'],
    [`${y}-05-01`, 'Dia do Trabalhador'], [iso(addDays(e, 60)), 'Corpo de Deus'], [`${y}-06-10`, 'Dia de Portugal'],
    [`${y}-08-15`, 'Assunção de Nossa Senhora'], [`${y}-10-05`, 'Implantação da República'], [`${y}-11-01`, 'Dia de Todos-os-Santos'],
    [`${y}-12-01`, 'Restauração da Independência'], [`${y}-12-08`, 'Imaculada Conceição'], [`${y}-12-25`, 'Natal'],
  ];
  if (cfg.carnaval) list.push([iso(addDays(e, -47)), 'Carnaval']);
  if (/^\d{2}-\d{2}$/.test(cfg.municipal || '')) list.push([`${y}-${cfg.municipal}`, cfg.municipal_name || 'Feriado municipal']);
  return new Map(list.sort());
}

// Dias úteis entre duas datas (inclusive), agrupados por ano
function workdaysByYear(from, to, cfg = DEFAULTS) {
  const out = {}; const cache = {};
  let d = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z');
  for (let guard = 0; d <= end && guard < 800; guard++, d = addDays(d, 1)) {
    const y = d.getUTCFullYear(); const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    cache[y] = cache[y] || holidays(y, cfg);
    if (cache[y].has(iso(d))) continue;
    out[y] = (out[y] || 0) + 1;
  }
  return out;
}
const absenceDays = (a, cfg) => {
  const by = workdaysByYear(a.start_date, a.end_date, cfg);
  if (a.half_day) for (const y of Object.keys(by)) by[y] = Math.min(by[y], 0.5);
  return by;
};

async function getConfig(db) {
  const [[r]] = await db.execute("SELECT v FROM settings WHERE k = 'vacation'");
  if (!r) return { ...DEFAULTS };
  try { return { ...DEFAULTS, ...JSON.parse(r.v) }; } catch { return { ...DEFAULTS }; }
}

const DF = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const r1 = (n) => Math.round(n * 10) / 10;

// Saldo de várias pessoas num ano (só funcionários têm saldo)
async function balances(db, year, personIds = null, cfg = null) {
  cfg = cfg || await getConfig(db);
  const where = ["p.type = 'funcionario'"]; const params = [year];
  if (personIds) { if (!personIds.length) return []; where.push(`p.id IN (${personIds.map(() => '?').join(',')})`); params.push(...personIds); }
  const [people] = await db.execute(
    `SELECT p.id, CONCAT_WS(' ', p.first_name, p.last_name) AS name, p.is_active, p.vacation_days, va.days AS year_days, va.carried, va.note
       FROM people p LEFT JOIN vacation_allowances va ON va.person_id = p.id AND va.year = ?
      WHERE ${where.join(' AND ')} ORDER BY p.last_name, p.first_name`, params);
  if (!people.length) return [];
  const [abs] = await db.execute(
    `SELECT person_id, status, half_day, ${DF('start_date')} AS start_date, ${DF('end_date')} AS end_date FROM absences
      WHERE kind = 'ferias' AND status IN ('pedido','aprovado') AND start_date <= ? AND end_date >= ?
        AND person_id IN (${people.map(() => '?').join(',')})`, [`${year}-12-31`, `${year}-01-01`, ...people.map((p) => p.id)]);
  return people.map((p) => {
    const entitled = p.year_days !== null && p.year_days !== undefined ? Number(p.year_days) : (p.vacation_days !== null && p.vacation_days !== undefined ? Number(p.vacation_days) : Number(cfg.default_days));
    const carried = Number(p.carried || 0);
    let used = 0; let pending = 0;
    for (const a of abs.filter((x) => x.person_id === p.id)) {
      const n = absenceDays(a, cfg)[year] || 0;
      if (a.status === 'aprovado') used += n; else pending += n;
    }
    return { person_id: p.id, name: p.name, active: !!p.is_active, year, entitled, carried, total: r1(entitled + carried), used: r1(used), pending: r1(pending),
      available: r1(entitled + carried - used - pending), custom: p.year_days !== null && p.year_days !== undefined, note: p.note || null };
  });
}

module.exports = { holidays, workdaysByYear, absenceDays, getConfig, balances, DEFAULTS };
