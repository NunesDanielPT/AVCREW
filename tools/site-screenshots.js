// Regenerar as imagens do site: node tools/site-screenshots.js app/public/img/site-src  (precisa de Playwright; depois converter para .webp)
// Gera as imagens do site a partir da própria aplicação com dados de exemplo (inventados)
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const PUB = require('path').join(__dirname, '..', 'app', 'public');
const OUT = process.argv[2] || '/tmp/site';
fs.mkdirSync(OUT, { recursive: true });
const srv = http.createServer((req, res) => {
  let u = req.url.split('?')[0]; if (u === '/app') u = '/app.html';
  const f = u.startsWith('/static/') ? path.join(PUB, u.slice(8)) : path.join(PUB, u);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(5058);
const pad = (n) => String(n).padStart(2, '0');
const D = (d, h = 9, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(h)}:${pad(m)}`; };
const now = new Date(); const nowIso = D(0, now.getHours(), now.getMinutes());
let ROLE = { level: 60, code: 'moderador', name: 'Moderação' }; let PTYPE = 'funcionario'; let NAME = 'Marta Ribeiro';
const PEOPLE = [
  ['Rui Martins', 'funcionario', 'Áudio'], ['Sofia Almeida', 'funcionario', 'Vídeo'], ['Tiago Fonseca', 'funcionario', 'Iluminação'],
  ['Catarina Mendes', 'freelancer', 'Vídeo'], ['Pedro Gomes', 'freelancer', 'Áudio'], ['Inês Carvalho', 'freelancer', 'Iluminação'],
  ['Hugo Teixeira', 'funcionario', 'Estruturas'], ['Beatriz Sousa', 'funcionario', 'Áudio'], ['João Pires', 'prestador', 'Vídeo'],
].map(([name, type, dept], i) => ({ id: i + 1, name, first_name: name.split(' ')[0], last_name: name.split(' ')[1], type, departments: dept }));
const EVENTS = [
  [0, 1, 'Gala Anual FarmaPlus', 'confirmado', 'Centro de Congressos do Tejo', 21, 17],
  [2, 2, 'Concerto Orquestra Metropolitana', 'confirmado', 'Coliseu dos Recreios', 9, 9],
  [5, 6, 'Conferência TechSummit', 'confirmado', 'Pavilhão de Exposições', 19, 12],
  [8, 8, 'Lançamento Auto Nova Série', 'proposta', 'Doca de Alcântara', 8, 3],
  [12, 13, 'Festival Jazz na Praça', 'confirmado', 'Praça do Comércio', 14, 10],
  [-3, -3, 'Jantar de empresa Hotel Atlântico', 'concluido', 'Hotel Atlântico', 6, 6],
  [15, 15, 'Casamento Joana & Ricardo', 'confirmado', 'Quinta das Oliveiras', 8, 8],
  [19, 20, 'Congresso Médico Nacional', 'proposta', 'FIL', 16, 4],
  [-8, -7, 'Emissão especial Rádio Norte', 'concluido', 'Coliseu do Porto', 8, 8],
];
const ev = EVENTS.map(([a, b, title, status, location, needed, confirmed], i) => ({ id: i + 1, code: `EV-2026-00${pad(i + 21)}`, title, status, location, needed, confirmed, start_at: D(a, 8), end_at: D(b, 23) }));
const items = [];
const kinds = ['montagem', 'evento', 'desmontagem'];
PEOPLE.sort((x, y) => (x.type === y.type ? 0 : x.type === 'funcionario' ? -1 : y.type === 'funcionario' ? 1 : x.type < y.type ? -1 : 1));
ev.forEach((e, i) => {
  const [a0, b0] = EVENTS[i];
  PEOPLE.forEach((p, j) => {
    if ((i + j) % 2 === 0 || (i === 0 && j < 6)) {
      const st = (i * 3 + j) % 9 === 0 ? 'solicitado' : (i + j) % 11 === 0 ? 'rejeitado' : 'marcado';
      items.push({ person_id: p.id, status: st, start_at: D(a0, 8), end_at: D(b0, 22), kind: kinds[j % 3], code: e.code, event_title: e.title, event_status: e.status, is_sub: 0, event_id: e.id, department: p.departments });
    }
  });
});
const ASSIGN = [[1, 'Rui Martins', 'funcionario', 'marcado', 'Técnico de som FOH'], [8, 'Beatriz Sousa', 'funcionario', 'marcado', 'Monitores'], [5, 'Pedro Gomes', 'freelancer', 'marcado', 'Sistema PA'],
  [2, 'Sofia Almeida', 'funcionario', 'marcado', 'Realização'], [4, 'Catarina Mendes', 'freelancer', 'solicitado', 'Câmara 2'], [9, 'João Pires', 'prestador', 'marcado', 'LED wall'],
  [3, 'Tiago Fonseca', 'funcionario', 'marcado', 'Desenho de luz'], [6, 'Inês Carvalho', 'freelancer', 'marcado', 'Operação de luz']];
const api = (p, q) => {
  p = p.replace(/^\/api/, '');
  if (p === '/me') return { finance: ROLE.level >= 60, personType: PTYPE, personId: 7, id: 3, username: 'marta', fullName: NAME, email: 'marta@exemplo.pt', role: ROLE, company: { name: 'Exemplo Audiovisuais', slug: 'exemplo' }, csrfToken: 't' };
  if (p === '/meta') return { resources: { people: { label: 'Pessoas' }, clients: { label: 'Clientes' }, locations: { label: 'Locais' }, vehicles: { label: 'Viaturas' } }, departments: [{ id: 1, name: 'Áudio' }, { id: 2, name: 'Vídeo' }, { id: 3, name: 'Iluminação' }] };
  if (p === '/auth/csrf') return { csrfToken: 't' };
  if (p === '/notifications') return { unread: 2, items: [{ id: 1, title: 'Foi escalado: Gala Anual FarmaPlus', body: 'Montagem · Áudio', link: '#/meus-servicos', created_at: nowIso }] };
  if (p === '/badges') return { badges: { 'meus-servicos': 1, despesas: 3, ausencias: 1 } };
  if (p === '/push/key') return { publicKey: 'x', devices: 1, subscribed: true };
  if (p === '/events-meta') return { statuses: [['proposta', 'Proposta'], ['confirmado', 'Confirmado'], ['concluido', 'Concluído'], ['cancelado', 'Cancelado']], kinds: [['montagem', 'Montagem'], ['evento', 'Evento'], ['desmontagem', 'Desmontagem']], assignmentStatuses: [['solicitado', 'Solicitado'], ['marcado', 'Marcado'], ['rejeitado', 'Recusou'], ['cancelado', 'Cancelado']], managers: [], eventTypes: [], canDelete: true, canManage: ROLE.level >= 50, departments: [{ id: 1, name: 'Áudio' }, { id: 2, name: 'Vídeo' }, { id: 3, name: 'Iluminação' }] };
  if (p === '/calendar') return { canManage: ROLE.level >= 50, myPersonId: 7, events: ev, mine: items.filter((x) => x.person_id === 7).map((x, i) => ({ ...x, id: i + 100, service_title: x.kind })), birthdays: [{ date: D(3).slice(0, 10), name: 'Rui Martins', age: 34 }], absences: [{ person_id: 3, person: 'Tiago Fonseca', kind: 'ferias', status: 'aprovado', start_date: D(9).slice(0, 10), end_date: D(13).slice(0, 10) }] };
  if (p === '/calendar/resources') return { canManage: true, myPersonId: 7, people: PEOPLE, items, absences: [{ person_id: 3, kind: 'ferias', status: 'aprovado', start_date: D(9).slice(0, 10), end_date: D(13).slice(0, 10) }], vehicles: [{ id: 1, name: 'Carrinha Iveco', plate: 'AA-11-BB' }, { id: 2, name: 'Camião 7,5 t', plate: 'CC-22-DD' }], vehicleItems: [{ vehicle_id: 1, start_at: D(0, 7), end_at: D(1, 23), event_id: 1, code: ev[0].code, event_title: ev[0].title, event_status: 'confirmado', driver: 'Rui Martins' }, { vehicle_id: 2, start_at: D(2, 7), end_at: D(2, 23), event_id: 2, code: ev[1].code, event_title: ev[1].title, event_status: 'confirmado', driver: 'Hugo Teixeira' }] };
  if (p === '/events/1') return { canEdit: true, myPersonId: 99,
    event: { id: 1, code: ev[0].code, title: ev[0].title, status: 'confirmado', event_type: 'Gala', start_at: D(0, 8), end_at: D(1, 23), client: 'FarmaPlus Laboratórios', client_phone: '213 000 000', location: 'Centro de Congressos do Tejo', location_address: 'Av. da Índia 10', location_city: 'Lisboa', location_gps: '38.6967, -9.2056', location_contact: 'Ana Duarte', location_phone: '912 000 111', planner: 'Marta Ribeiro', manager: 'Rui Martins', access_info: 'Cargas e descargas pela porta 3 (cais), das 7h às 10h. Elevador de carga até 2 t.' },
    services: [{ id: 1, kind: 'montagem', title: 'Montagem som e luz', start_at: D(0, 8), end_at: D(0, 18), department: 'Áudio', needed: 4 }, { id: 2, kind: 'evento', title: 'Gala — operação', start_at: D(1, 16), end_at: D(1, 23), department: 'Vídeo', needed: 5 }],
    assignments: ASSIGN.map(([pid, name, type, status, role], i) => ({ id: i + 1, service_id: i < 4 ? 1 : 2, person_id: pid, name, person_type: type, status, role, phone: '91x xxx xxx' })),
    vehicles: [{ id: 1, vehicle_id: 1, name: 'Carrinha Iveco', plate: 'AA-11-BB', kind: 'carrinha', driver_person_id: 1, driver: 'Rui Martins' }] };
  if (p.startsWith('/events/1/')) return { files: [{ id: 1, ext: 'pdf', title: 'Rider técnico', original_name: 'rider-gala.pdf', size: 820000, uploaded_by: 'Marta Ribeiro' }, { id: 2, ext: 'pdf', title: 'Planta do palco', original_name: 'planta.pdf', size: 1400000 }], categories: [], canManage: true, expenses: [], entries: [], invoices: [] };
  if (p === '/finvoices/people') return { people: [{ id: 4, name: 'Catarina Mendes', type: 'freelancer', is_active: 1, n_invoices: 6, em_analise: 450, paga: 2340, last_invoice: D(-2).slice(0, 10) }, { id: 5, name: 'Pedro Gomes', type: 'freelancer', is_active: 1, n_invoices: 4, em_analise: 0, paga: 1600, last_invoice: D(-9).slice(0, 10) }, { id: 6, name: 'Inês Carvalho', type: 'freelancer', is_active: 1, n_invoices: 3, em_analise: 300, paga: 900, last_invoice: D(-1).slice(0, 10) }, { id: 9, name: 'João Pires', type: 'prestador', company_name: 'JP Vídeo Lda', is_active: 1, n_invoices: 2, em_analise: 1250, paga: 3800, last_invoice: D(-4).slice(0, 10) }] };
  if (p === '/finvoices/person/4') return { person: { id: 4, name: 'Catarina Mendes', type: 'freelancer', email: 'catarina@exemplo.pt', phone: '912 345 678', nif: '2xx xxx xxx', iban: 'PT50 •••• •••• 0154', rate_type: 'dia', daily_rate: 150, hourly_rate: null, overtime_rate: 20, day_hours: 10, km_rate: 0.36, work_schedule: '08:00–18:00', conditions_note: 'Almoço incluído nos eventos.' },
    totals: { em_analise: 450, paga: 2340, count: 6 }, pendingEvents: [{ id: 3, code: ev[2].code, title: ev[2].title }],
    invoices: [{ id: 1, person_id: 4, person: 'Catarina Mendes', type: 'freelancer', number: 'FR 2026/18', issue_date: D(-2).slice(0, 10), amount: 450, status: 'em_analise', file_id: 3, file_mime: 'application/pdf', events: [{ id: 6, code: ev[5].code, title: ev[5].title }, { id: 9, code: ev[8].code, title: ev[8].title }] },
      { id: 2, person_id: 4, person: 'Catarina Mendes', number: 'FR 2026/14', issue_date: D(-20).slice(0, 10), amount: 600, status: 'paga', paid_at: D(-12).slice(0, 10), decided_by: 'Marta Ribeiro', emailed_at: D(-12).replace('T', ' ') + ':00', file_id: 4, file_mime: 'application/pdf', events: [{ id: 2, code: 'EV-2026-0014', title: 'Congresso de Cardiologia' }] }] };
  if (p === '/time/by-assignment') return { items: { 12: { minutes: 130 } } };
  if (p === '/time/clock') return { linked: true, now: nowIso, todayMinutes: 0, open: { id: 9, start_at: (() => { const x = new Date(Date.now() - (2 * 60 + 14) * 60000); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`; })(), activity: 'evento', activity_label: 'Evento', event_code: ev[0].code, event_title: ev[0].title }, activities: [['evento', 'Evento']], events: [], vehicles: [] };
  if (p.startsWith('/my/services')) return { linked: true, items: [
    { id: 12, status: 'marcado', event_id: 1, code: ev[0].code, event_title: ev[0].title, kind: 'evento', service_title: 'Montagem som e luz', start_at: D(0, 8), end_at: D(0, 18), location: 'Centro de Congressos do Tejo', address: 'Av. da Índia 10', city: 'Lisboa', gps: '38.69, -9.20' },
    { id: 13, status: 'marcado', event_id: 1, code: ev[0].code, event_title: ev[0].title, kind: 'evento', service_title: 'Gala — operação', start_at: D(1, 16), end_at: D(1, 23), location: 'Centro de Congressos do Tejo', address: 'Av. da Índia 10' },
    { id: 14, status: 'marcado', event_id: 3, code: ev[2].code, event_title: ev[2].title, kind: 'montagem', service_title: 'Montagem', start_at: D(5, 7), end_at: D(5, 19), location: 'Pavilhão de Exposições' },
    { id: 15, status: 'solicitado', event_id: 5, code: ev[4].code, event_title: ev[4].title, kind: 'evento', start_at: D(12, 9), end_at: D(12, 23) }] };
  if (p === '/expenses') return { canManage: true, myPersonId: 7, categories: [], expenses: [
    { id: 1, person: 'Pedro Gomes', person_id: 5, spent_on: D(0).slice(0, 10), category: 'refeicao', amount: 12.5, status: 'pendente', description: 'Almoço montagem', event_code: ev[0].code, event_title: ev[0].title, event_id: 1 },
    { id: 2, person: 'Rui Martins', person_id: 1, spent_on: D(-1).slice(0, 10), category: 'combustivel', amount: 68.4, status: 'aprovada', description: 'Gasóleo carrinha', event_code: ev[0].code, event_title: ev[0].title, event_id: 1 },
    { id: 3, person: 'Sofia Almeida', person_id: 2, spent_on: D(-2).slice(0, 10), category: 'portagens', amount: 9.85, status: 'paga', description: 'A1', event_code: ev[1].code, event_title: ev[1].title, event_id: 2 }] };
  return {};
};
async function shot(ctx, hash, file, opts = {}) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', file, e.message));
  await page.route("**/api/**", (r) => { const u = new URL(r.request().url()); let body = {}; try { body = api(u.pathname, u.searchParams); } catch (e) { console.log("API ERR", u.pathname, e.message); } return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }); });
  if (opts.init) await page.addInitScript(opts.init);
  await page.goto('http://localhost:5058/app' + hash); await page.waitForTimeout(1300);
  if (opts.click) { await page.click(opts.click); await page.waitForTimeout(700); }
  if (opts.scroll) { await page.evaluate((y) => window.scrollTo(0, y), opts.scroll); await page.waitForTimeout(300); }
  await page.screenshot({ path: path.join(OUT, file) });
  await page.close();
}
(async () => {
  const b = await chromium.launch();
  const desk = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  const dark = () => { localStorage.setItem('avcrew_theme', 'dark'); localStorage.setItem('avcrew_nav_open', '["financas"]'); };
  await shot(desk, '#/calendario', 'pc-calendario.png', { init: () => { localStorage.setItem('avcrew_theme', 'dark'); localStorage.setItem('avcrew_nav_open', '["financas"]'); localStorage.setItem('avcrew_cal2', JSON.stringify({ mode: 'bars', scale: 'week', panel: false, res: { funcionario: true, freelancer: true, prestador: true, vehicle: true } })); } });
  await shot(desk, '#/calendario', 'pc-mes.png', { init: () => { localStorage.setItem('avcrew_theme', 'light'); localStorage.setItem('avcrew_cal2', JSON.stringify({ mode: 'month', panel: true })); } });
  await shot(desk, '#/eventos/1', 'pc-evento.png', { init: dark, scroll: 0 });
  await shot(desk, '#/freelancers/4', 'pc-freelancer.png', { init: dark });
  await shot(desk, '#/despesas?scope=team', 'pc-despesas.png', { init: () => localStorage.setItem('avcrew_theme', 'light') });
  ROLE = { level: 20, code: 'funcionario', name: 'Funcionário' }; NAME = 'Rui Martins';
  const mob = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true });
  await shot(mob, '#/hoje', 'tel-hoje.png', { init: () => localStorage.setItem('avcrew_theme', 'dark') });
  await shot(mob, '#/hoje', 'tel-servicos.png', { init: () => localStorage.setItem('avcrew_theme', 'light'), scroll: 640 });
  await shot(mob, '#/calendario', 'tel-calendario.png', { init: () => { localStorage.setItem('avcrew_theme', 'dark'); localStorage.setItem('avcrew_cal2', JSON.stringify({ mode: 'month' })); } });
  await shot(mob, '#/meus-servicos', 'tel-direccoes.png', { init: () => localStorage.setItem('avcrew_theme', 'light'), click: 'button:has-text("Obter direcções")' });
  await b.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
