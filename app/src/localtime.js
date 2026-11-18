'use strict';
// Hora local da empresa (por omissão Europe/Lisbon), no formato usado na BD: 'AAAA-MM-DD HH:MM:SS'
const TZ = process.env.APP_TZ || 'Europe/Lisbon';
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const nowLocal = () => fmt.format(new Date()).replace('T', ' ');
const todayLocal = () => nowLocal().slice(0, 10);
module.exports = { nowLocal, todayLocal, TZ };
