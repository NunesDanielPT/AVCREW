'use strict';
// Dados de demonstração para testar uma empresa (clientes, locais, equipa, viaturas, eventos…).
// Tudo o que é criado leva a marca DEMO nas notas, para poder ser apagado depois.
const MARK = '[DEMO] Dados de demonstração';
const MARK_LIKE = '[DEMO]%';

const pad = (n) => String(n).padStart(2, '0');
const day = (offset) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const dt = (offset, hh, mm = 0) => `${day(offset)} ${pad(hh)}:${pad(mm)}:00`;
const pick = (arr, i) => arr[i % arr.length];

const CLIENTS = [
  ['empresa', 'Hotel Atlântico Lisboa', '500123456', 'eventos@hotelatlantico.example.pt', '213 000 101', 'Lisboa'],
  ['empresa', 'Câmara Municipal de Oeiras — Cultura', '506123789', 'cultura@oeiras.example.pt', '214 000 202', 'Oeiras'],
  ['empresa', 'FarmaPlus Laboratórios', '509876543', 'marketing@farmaplus.example.pt', '219 000 303', 'Sintra'],
  ['empresa', 'Rádio Onda Norte', '507654321', 'producao@ondanorte.example.pt', '220 000 404', 'Porto'],
  ['empresa', 'Agência Momentos Eventos', '510112233', 'geral@momentos.example.pt', '210 000 505', 'Lisboa'],
  ['empresa', 'Universidade do Tejo', '600011122', 'reitoria@utejo.example.pt', '217 000 606', 'Lisboa'],
  ['empresa', 'TechSummit Portugal', '514445556', 'ops@techsummit.example.pt', '213 000 707', 'Lisboa'],
  ['particular', 'Joana e Ricardo (casamento)', null, 'joana.ricardo@example.pt', '912 000 808', 'Cascais'],
];
const CONTACTS = [['Marta Ribeiro', 'Coordenadora de eventos'], ['Paulo Antunes', 'Director técnico'], ['Sofia Lemos', 'Produção'], ['Hugo Carvalho', 'Compras']];

const LOCATIONS = [
  ['Centro de Congressos do Tejo', 0, 'Av. da Liberdade 100', 'Lisboa', 'Cais de carga pela Rua B, porta 3. Elevador de carga 2,5 t. Altura máx. 3,2 m.'],
  ['Auditório Municipal de Oeiras', 1, 'Largo da Cultura 1', 'Oeiras', 'Descarga pela traseira. Estacionamento reservado para 2 carrinhas.'],
  ['Salão Nobre — Hotel Atlântico', 0, 'Rua do Mar 22', 'Lisboa', 'Entrada de serviço pelo parque -1. Pedir cartão na recepção.'],
  ['Coliseu do Norte', 3, 'Rua do Coliseu 50', 'Porto', 'Doca de carga na lateral. Montagem só após as 08:00.'],
  ['Quinta das Oliveiras', 7, 'Estrada da Quinta s/n', 'Cascais', 'Piso de relva: usar estrados. Corrente: quadro de 63 A junto à adega.'],
  ['Aula Magna — Universidade do Tejo', 5, 'Alameda Universitária', 'Lisboa', 'Cargas pela Rua da Reitoria, 07:00–09:00.'],
  ['Pavilhão de Exposições Lisboa', 6, 'Rua da Expo 1', 'Lisboa', 'Acesso de pesados pela portaria Norte.'],
  ['Armazém (base)', null, 'Zona Industrial, Lote 7', 'Loures', 'Base da empresa: material e viaturas.'],
];

// [nome, apelido, tipo, departamento, capacidades [nome, estrelas]]
const PEOPLE = [
  ['Rui', 'Martins', 'funcionario', 'audio', [['Mesa de mistura FOH', 5], ['Microfones sem fios', 4], ['Dante / redes de áudio', 4]]],
  ['Tiago', 'Fonseca', 'funcionario', 'audio', [['Monitores', 4], ['Mesa de mistura FOH', 3]]],
  ['Inês', 'Carvalho', 'freelancer', 'audio', [['Microfones sem fios', 5], ['Monitores', 3]]],
  ['Bruno', 'Silva', 'freelancer', 'audio', [['Mesa de mistura FOH', 4], ['Gravação multipista', 4]]],
  ['André', 'Costa', 'funcionario', 'iluminacao', [['Consola grandMA', 5], ['Programação de luz', 5]]],
  ['Filipa', 'Rocha', 'freelancer', 'iluminacao', [['Consola grandMA', 3], ['Rigging de luz', 4]]],
  ['Diogo', 'Pereira', 'freelancer', 'iluminacao', [['Programação de luz', 4], ['Iluminação arquitectural', 3]]],
  ['Marco', 'Alves', 'funcionario', 'video', [['LED wall', 5], ['Régie de vídeo', 4]]],
  ['Catarina', 'Mendes', 'freelancer', 'video', [['Resolume', 5], ['Editor de imagem', 4]]],
  ['Pedro', 'Gomes', 'freelancer', 'video', [['Projecção', 4], ['LED wall', 3]]],
  ['Sara', 'Nunes', 'funcionario', 'camaras', [['Realização', 5], ['Streaming', 4]]],
  ['João', 'Ferreira', 'freelancer', 'camaras', [['Operador de câmara', 5], ['Steadicam', 3]]],
  ['Miguel', 'Santos', 'freelancer', 'camaras', [['Operador de câmara', 4], ['Editor de imagem', 3]]],
  ['Nuno', 'Teixeira', 'funcionario', 'estruturas', [['Truss', 5], ['Rigging', 4], ['Montagem de palco', 4]]],
  ['Carlos', 'Lopes', 'freelancer', 'estruturas', [['Montagem de palco', 4], ['Truss', 3]]],
  ['Ricardo', 'Moreira', 'funcionario', 'motorista', [['Carta C', 5], ['Cargas e descargas', 4]]],
  ['Luís', 'Ramos', 'freelancer', 'motorista', [['Carta CE', 4], ['Cargas e descargas', 5]]],
  ['Ana', 'Sousa', 'funcionario', 'audio', [['Produção técnica', 5], ['Microfones sem fios', 3]]],
  ['Beatriz', 'Pinto', 'freelancer', 'video', [['Editor de imagem', 5], ['Motion graphics', 4]]],
  ['Gonçalo', 'Marques', 'prestador', 'estruturas', [['Geradores', 4], ['Electricidade', 4]]],
];

const VEHICLES = [
  ['Carrinha 1', 'AA-11-BB', 'carrinha', 'Renault Master', 3, 1400, 'B', 20, 200, 'Fidelidade'],
  ['Carrinha 2', 'CC-22-DD', 'carrinha', 'Ford Transit', 3, 1300, 'B', 120, 15, 'Tranquilidade'],
  ['Camião 7,5 t', 'EE-33-FF', 'camiao', 'Iveco Eurocargo', 2, 3500, 'C', -5, 90, 'Fidelidade'],
  ['Camião 18 t', 'GG-44-HH', 'camiao', 'MAN TGL', 2, 9000, 'C', 250, 300, 'Allianz'],
  ['Ligeiro produção', 'II-55-JJ', 'ligeiro', 'Peugeot 308 SW', 5, 500, 'B', 300, 28, 'Ageas'],
  ['Reboque gerador', 'L-123456', 'reboque', 'Reboque 750 kg', null, 750, 'BE', 60, 180, 'Fidelidade'],
];

const EQUIPMENT = [
  ['Rádio Motorola DP4400 #1', 'Rádios', 'RAD-001', 0], ['Rádio Motorola DP4400 #2', 'Rádios', 'RAD-002', 1],
  ['Rádio Motorola DP4400 #3', 'Rádios', 'RAD-003', 4], ['Portátil régie (MacBook)', 'Informática', 'INF-010', 7],
  ['Kit EPI (capacete + arnês)', 'EPI', 'EPI-021', 13], ['Kit EPI (capacete + arnês)', 'EPI', 'EPI-022', 14],
  ['Lanterna frontal', 'Ferramentas', 'FER-031', null], ['Multímetro Fluke', 'Ferramentas', 'FER-032', 19],
];

const EVENTS = [
  // [título, tipo, cliente, local, início (dias), hora, duração (dias), hora fim, estado, departamentos]
  ['Gala Anual FarmaPlus', 'Gala', 2, 0, 6, 8, 0, 23, 'confirmado', ['audio', 'iluminacao', 'video', 'camaras', 'estruturas']],
  ['Conferência TechSummit', 'Congresso', 6, 6, 12, 7, 1, 20, 'confirmado', ['audio', 'video', 'camaras', 'estruturas', 'motorista']],
  ['Concerto de Natal', 'Concerto', 1, 1, 20, 9, 0, 23, 'confirmado', ['audio', 'iluminacao', 'estruturas']],
  ['Casamento Joana & Ricardo', 'Casamento', 7, 4, 27, 10, 0, 23, 'proposta', ['audio', 'iluminacao']],
  ['Emissão especial Rádio Onda Norte', 'Emissão / streaming', 3, 3, 9, 14, 0, 22, 'confirmado', ['audio', 'camaras']],
  ['Cerimónia de abertura do ano', 'Cerimónia', 5, 5, 34, 8, 0, 14, 'proposta', ['audio', 'video']],
  ['Jantar de empresa Hotel Atlântico', 'Jantar', 0, 2, 2, 16, 0, 23, 'confirmado', ['audio', 'iluminacao']],
  ['Lançamento de produto (passado)', 'Apresentação', 4, 0, -10, 9, 0, 19, 'concluido', ['audio', 'video']],
];

async function deptMap(tp) {
  const [rows] = await tp.query('SELECT id, code FROM departments');
  return Object.fromEntries(rows.map((r) => [r.code, r.id]));
}

async function nextCode(tp, year) {
  const [[last]] = await tp.execute('SELECT code FROM events WHERE code LIKE ? ORDER BY code DESC LIMIT 1', [`EV-${year}-%`]);
  return last ? parseInt(last.code.split('-')[2], 10) + 1 : 1;
}

async function hasDemo(tp) {
  const [[r]] = await tp.execute('SELECT COUNT(*) AS n FROM people WHERE notes LIKE ?', [MARK_LIKE]);
  return r.n > 0;
}

async function generate(tp) {
  if (await hasDemo(tp)) throw Object.assign(new Error('Esta empresa já tem dados de demonstração. Apague-os primeiro.'), { status: 409 });
  const D = await deptMap(tp);
  const counts = {};
  const ins = async (sql, params) => (await tp.execute(sql, params))[0].insertId;

  // Clientes + contactos
  const clientIds = [];
  for (const [i, c] of CLIENTS.entries()) {
    const id = await ins('INSERT INTO clients (kind, name, nif, email, phone, city, country, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [c[0], c[1], c[2], c[3], c[4], c[5], 'Portugal', MARK]);
    clientIds.push(id);
    for (let k = 0; k < (c[0] === 'empresa' ? 2 : 1); k++) {
      const [name, role] = pick(CONTACTS, i + k);
      await tp.execute('INSERT INTO client_contacts (client_id, name, role, email, phone, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
        [id, name, role, `${name.split(' ')[0].toLowerCase()}@${c[3].split('@')[1]}`, `91${i}${k} 000 ${pad(i)}${k}`, k]);
    }
  }
  counts.clientes = clientIds.length;

  // Locais
  const locIds = [];
  for (const l of LOCATIONS) {
    locIds.push(await ins('INSERT INTO locations (name, client_id, address, city, country, contact_name, contact_phone, access_info, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [l[0], l[1] === null ? null : clientIds[l[1]], l[2], l[3], 'Portugal', 'Responsável de sala', '930 000 000', l[4], MARK]));
  }
  counts.locais = locIds.length;

  // Pessoas, departamentos e capacidades
  const people = [];
  for (const [i, p] of PEOPLE.entries()) {
    // alguns aniversários nos próximos dias, para se ver o widget
    const md = day(3 + i).slice(5);
    const bday = i % 5 === 0 ? `${1985 + i}-${md === '02-29' ? '02-28' : md}` : `${1980 + (i % 20)}-${pad((i % 12) + 1)}-${pad((i % 27) + 1)}`;
    const id = await ins(
      `INSERT INTO people (type, first_name, last_name, company_name, employee_number, email, phone, birth_date, city, country,
                           emergency_contact, emergency_phone, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p[2], p[0], p[1], p[2] === 'prestador' ? 'Energia Móvel Lda' : null, p[2] === 'funcionario' ? `F${pad(i + 1)}` : null,
        `${p[0].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}.${p[1].toLowerCase()}@example.pt`, `9${6 + (i % 3)}${pad(i)} ${100 + i} ${200 + i}`,
        bday, pick(['Lisboa', 'Almada', 'Amadora', 'Odivelas', 'Sintra', 'Porto'], i), 'Portugal', 'Familiar', '910 000 999', MARK]);
    if (D[p[3]]) await tp.execute('INSERT INTO person_departments (person_id, department_id) VALUES (?, ?)', [id, D[p[3]]]);
    for (const [k, [skill, rating]] of p[4].entries()) {
      await tp.execute('INSERT INTO person_skills (person_id, skill, rating, sort_order) VALUES (?, ?, ?, ?)', [id, skill, rating, k]);
    }
    people.push({ id, dept: p[3], name: `${p[0]} ${p[1]}` });
  }
  counts.pessoas = people.length;

  // Viaturas (algumas com inspeção/seguro a terminar, para se ver os alertas)
  const vehIds = [];
  for (const v of VEHICLES) {
    vehIds.push(await ins(
      `INSERT INTO vehicles (name, plate, kind, brand_model, seats, payload_kg, license_required, inspection_due, insurance_due, insurer_name, insurer_phone, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [v[0], v[1], v[2], v[3], v[4], v[5], v[6], day(v[7]), day(v[8]), v[9], '707 000 000', MARK]));
  }
  counts.viaturas = vehIds.length;

  // Equipamento
  for (const e of EQUIPMENT) {
    const person = e[3] === null ? null : people[e[3]].id;
    await tp.execute('INSERT INTO equipment (name, category, serial, status, person_id, assigned_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [e[0], e[1], e[2], person ? 'atribuido' : 'disponivel', person, person ? day(-60) : null, MARK]);
  }
  counts.equipamento = EQUIPMENT.length;

  // Certificados (um a expirar, um expirado)
  const certs = [
    [13, 'certificado', 'Trabalhos em altura', 'Instituto de Segurança', 25], [14, 'certificado', 'Trabalhos em altura', 'Instituto de Segurança', 400],
    [15, 'carta', 'Carta de condução C', 'IMT', 700], [16, 'carta', 'Carta de condução CE', 'IMT', -3],
    [0, 'formacao', 'Dante Level 3', 'Audinate', null], [4, 'formacao', 'grandMA3 Advanced', 'MA Lighting', null],
    [19, 'certificado', 'Técnico de electricidade', 'DGEG', 18], [7, 'medicina', 'Medicina do trabalho', 'Clínica Saúde+', 200],
  ];
  for (const [pi, kind, name, issuer, exp] of certs) {
    await tp.execute('INSERT INTO certificates (person_id, kind, name, issuer, issued_at, expires_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [people[pi].id, kind, name, issuer, day(-300), exp === null ? null : day(exp), MARK]);
  }
  counts.certificados = certs.length;

  // Ausências: uma aprovada a coincidir com um evento, uma pedida
  await tp.execute("INSERT INTO absences (person_id, kind, start_date, end_date, status, note, decided_at) VALUES (?, 'ferias', ?, ?, 'aprovado', ?, UTC_TIMESTAMP())",
    [people[1].id, day(5), day(14), `${MARK} — férias de Natal`]);
  await tp.execute("INSERT INTO absences (person_id, kind, start_date, end_date, status, note) VALUES (?, 'folga', ?, ?, 'pedido', ?)",
    [people[5].id, day(20), day(20), `${MARK} — compromisso familiar`]);
  await tp.execute("INSERT INTO absences (person_id, kind, start_date, end_date, status, note, decided_at) VALUES (?, 'formacao', ?, ?, 'aprovado', ?, UTC_TIMESTAMP())",
    [people[11].id, day(11), day(13), `${MARK} — formação de steadicam`]);
  counts.ausencias = 3;

  // Eventos, serviços e escalas
  const year = new Date().getUTCFullYear();
  let n = await nextCode(tp, year);
  const statuses = ['marcado', 'marcado', 'solicitado', 'marcado', 'rejeitado'];
  let assignCount = 0;
  const eventIds = [];
  for (const [ei, e] of EVENTS.entries()) {
    const start = dt(e[4], e[5]);
    const end = dt(e[4] + e[6], e[7]);
    const code = `EV-${start.slice(0, 4)}-${pad4(n++)}`;
    const evId = await ins(
      'INSERT INTO events (code, title, status, event_type, client_id, location_id, start_at, end_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [code, e[0], e[8], e[1], clientIds[e[2]], locIds[e[3]], start, end, `${MARK}. Briefing técnico às ${pad(e[5])}:00 no local.`]);
    eventIds.push(evId);
    const kinds = [['montagem', e[5], Math.min(e[5] + 5, e[7])], ['evento', Math.min(e[5] + 5, e[7] - 1), e[7]]];
    for (const dcode of e[9]) {
      for (const [ki, [kind, h1, h2]] of kinds.entries()) {
        if (dcode === 'motorista' && kind === 'evento') continue;
        const sStart = dt(e[4] + (ki === 1 ? e[6] : 0), h1);
        const sEnd = dt(e[4] + (ki === 1 ? e[6] : 0), h2);
        const needed = dcode === 'estruturas' && kind === 'montagem' ? 3 : 2;
        const sId = await ins('INSERT INTO services (event_id, kind, title, department_id, start_at, end_at, needed) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [evId, kind, null, D[dcode] || null, sStart, sEnd, needed]);
        // escala pessoas do departamento (respeitando a ausência aprovada)
        const pool = people.filter((p) => p.dept === dcode);
        for (const [pi, p] of pool.slice(0, needed).entries()) {
          if ((p.id === people[1].id && e[4] >= 5 && e[4] <= 14) || (p.id === people[11].id && e[4] >= 11 && e[4] <= 13)) continue;
          const st = e[8] === 'concluido' ? 'marcado' : pick(statuses, ei + pi + ki);
          await tp.execute('INSERT INTO assignments (service_id, person_id, status, role, responded_at) VALUES (?, ?, ?, ?, ?)',
            [sId, p.id, st, pi === 0 ? 'Chefe de equipa' : null, st === 'solicitado' ? null : dt(-1, 10)]);
          assignCount++;
        }
      }
    }
    // viaturas nos eventos maiores
    if (ei < 3) {
      await tp.execute('INSERT INTO event_vehicles (event_id, vehicle_id, driver_person_id) VALUES (?, ?, ?)', [evId, vehIds[ei % vehIds.length], people[15].id]);
    }
  }
  counts.eventos = eventIds.length;
  counts.escalas = assignCount;

  // Valores por pessoa (horas, dia, km) e horário semanal
  for (const [i, p] of people.entries()) {
    const type = PEOPLE[i][2];
    if (type === 'funcionario') {
      await tp.execute('UPDATE people SET rate_type = ?, hourly_rate = ?, km_rate = ?, weekly_hours = ? WHERE id = ?', ['hora', 12 + (i % 4) * 2, 0.36, 40, p.id]);
    } else {
      await tp.execute('UPDATE people SET rate_type = ?, hourly_rate = ?, daily_rate = ?, km_rate = ? WHERE id = ?',
        [i % 3 === 0 ? 'dia' : 'hora', 18 + (i % 5) * 3, 180 + (i % 4) * 30, 0.4, p.id]);
    }
  }
  // Férias: um funcionário com dias transitados do ano anterior
  const firstEmp = people.find((p, i) => PEOPLE[i][2] === 'funcionario');
  if (firstEmp) await tp.execute('INSERT INTO vacation_allowances (person_id, year, days, carried, note) VALUES (?, ?, NULL, 3, ?)', [firstEmp.id, year, MARK]);

  // Horas registadas nos serviços já passados (aprovadas e algumas por aprovar)
  const [pastA] = await tp.query(
    `SELECT a.id, a.person_id, s.event_id, DATE_FORMAT(s.start_at, '%Y-%m-%d %H:%i:00') AS st, DATE_FORMAT(s.end_at, '%Y-%m-%d %H:%i:00') AS en
       FROM assignments a JOIN services s ON s.id = a.service_id
      WHERE a.status = 'marcado' AND s.end_at < NOW() AND s.event_id IN (?)`, [eventIds]);
  let te = 0;
  for (const [i, a] of pastA.entries()) {
    const extra = (i % 4) * 15; // alguns ficaram mais tempo
    await tp.execute(
      `INSERT INTO time_entries (person_id, kind, assignment_id, event_id, start_at, end_at, break_minutes, note, status, decided_at)
       VALUES (?, 'servico', ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), ?, ?, ?, ${i % 5 === 0 ? 'NULL' : 'UTC_TIMESTAMP()'})`,
      [a.person_id, a.id, a.event_id, a.st, a.en, extra, i % 3 === 0 ? 30 : 0, MARK, i % 5 === 0 ? 'registado' : 'aprovado']);
    te++;
  }
  // Ponto dos funcionários nas últimas 3 semanas (dias úteis, sem serviço)
  const emps = people.filter((p, i) => PEOPLE[i][2] === 'funcionario').slice(0, 6);
  for (let off = -21; off <= -1; off++) {
    const wd = new Date(day(off) + 'T12:00:00Z').getUTCDay();
    if (wd === 0 || wd === 6) continue;
    for (const [k, p] of emps.entries()) {
      if ((off + k) % 6 === 0) continue; // nem todos os dias
      const [[busy]] = await tp.execute('SELECT COUNT(*) AS n FROM time_entries WHERE person_id = ? AND DATE(start_at) = ?', [p.id, day(off)]);
      if (busy.n) continue;
      await tp.execute(
        "INSERT INTO time_entries (person_id, kind, activity, start_at, end_at, break_minutes, note, status, decided_at) VALUES (?, 'ponto', 'trabalho', ?, ?, 60, ?, ?, UTC_TIMESTAMP())",
        [p.id, dt(off, 9, (k * 7) % 30), dt(off, 18, (k * 11) % 45), MARK, off < -3 ? 'aprovado' : 'registado']);
      te++;
    }
  }
  counts.horas = te;

  // Despesas
  const EXP = [['combustivel', 78.4, 'Gasóleo carrinha — ida e volta Porto'], ['portagens', 22.6, 'A1 Lisboa–Porto'], ['refeicao', 13.5, 'Almoço em montagem'],
    ['km', null, 'Deslocação em viatura própria'], ['estacionamento', 9, 'Parque junto ao local'], ['material', 34.9, 'Fita gaffer e pilhas'], ['alojamento', 89, 'Noite no Porto']];
  let ex = 0;
  for (const [i, [cat, amount, desc]] of EXP.entries()) {
    const p = people[(i * 3) % people.length];
    const km = cat === 'km' ? 120 : null;
    await tp.execute(
      'INSERT INTO expenses (person_id, event_id, spent_on, category, description, km, amount, status, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [p.id, eventIds[i % eventIds.length], day(-2 - i * 3), cat, `${desc} ${MARK}`, km, amount === null ? 120 * 0.36 : amount,
        i % 3 === 0 ? 'pendente' : 'aprovada', i % 3 === 0 ? null : dt(-1, 12)]);
    ex++;
  }
  counts.despesas = ex;

  // Folha de quilómetros: motoristas e técnicos registam o conta-km no fim do dia
  const drivers = [people[15], people[0], people[6], people[12]].filter(Boolean);
  let kmN = 0;
  for (const [vi, vid] of vehIds.slice(0, 4).entries()) {
    let odo = 48000 + vi * 37000;
    for (let off = -60; off <= -1; off++) {
      const wd = new Date(day(off) + 'T12:00:00Z').getUTCDay();
      if (wd === 0 || (off + vi) % 3 === 0) continue;
      const dist = 40 + ((off * 37 + vi * 53) % 260 + 260) % 260;
      const startOdo = odo; odo += dist;
      const drv = drivers[(vi + Math.abs(off)) % drivers.length];
      const [[dep]] = await tp.execute('SELECT MIN(department_id) AS id FROM person_departments WHERE person_id = ?', [drv.id]);
      await tp.execute(
        'INSERT INTO vehicle_km_logs (vehicle_id, person_id, department_id, event_id, log_date, odometer_start, odometer_end, distance, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [vid, drv.id, dep.id, off % 4 === 0 ? eventIds[Math.abs(off) % eventIds.length] : null, day(off), kmN === 0 || off === -60 ? startOdo : null, odo, dist, MARK]);
      kmN++;
    }
  }
  counts.quilometros = kmN;

  // Tarefas
  const tasks = [
    ['Confirmar rider técnico com o cliente', 'alta', 2, 0], ['Preparar lista de material de áudio', 'normal', 4, 0],
    ['Reservar camião 18 t', 'alta', 7, 1], ['Enviar horários à equipa', 'normal', 10, 2],
    ['Visita técnica à quinta', 'baixa', 15, 3], ['Revisão anual dos rádios', 'normal', 25, null],
  ];
  for (const [title, prio, due, ev] of tasks) {
    await tp.execute('INSERT INTO tasks (title, description, priority, due_date, event_id) VALUES (?, ?, ?, ?, ?)',
      [title, MARK, prio, day(due), ev === null ? null : eventIds[ev]]);
  }
  counts.tarefas = tasks.length;

  // Instrução de serviço
  await tp.execute('INSERT INTO instructions (title, body, department_id) VALUES (?, ?, ?)', [
    'Uso obrigatório de EPI em montagens',
    `${MARK}\n\nEm todas as montagens e desmontagens é obrigatório o uso de capacete e calçado de segurança.\nTrabalhos acima de 2 m exigem arnês e certificado de trabalhos em altura válido.`,
    null]);
  counts.instrucoes = 1;
  return counts;
}
const pad4 = (n) => String(n).padStart(4, '0');

// Apaga tudo o que foi criado com a marca DEMO (as relações apagam-se em cascata)
async function remove(tp) {
  const out = {};
  const del = async (label, sql) => { const [r] = await tp.execute(sql, [MARK_LIKE]); out[label] = r.affectedRows; };
  // Documentos de faturação de pessoas de demonstração (não apagam em cascata)
  await del('faturacao', 'DELETE i FROM invoices i JOIN people p ON p.id = i.person_id WHERE p.notes LIKE ?');
  await del('tarefas', 'DELETE FROM tasks WHERE description LIKE ?');
  await del('instrucoes', 'DELETE FROM instructions WHERE body LIKE ?');
  await del('eventos', 'DELETE FROM events WHERE notes LIKE ?');
  await del('equipamento', 'DELETE FROM equipment WHERE notes LIKE ?');
  await del('certificados', 'DELETE FROM certificates WHERE notes LIKE ?');
  await del('ausencias', 'DELETE FROM absences WHERE note LIKE ?');
  await del('pessoas', 'DELETE FROM people WHERE notes LIKE ?');
  await del('viaturas', 'DELETE FROM vehicles WHERE notes LIKE ?');
  await del('locais', 'DELETE FROM locations WHERE notes LIKE ?');
  await del('clientes', 'DELETE FROM clients WHERE notes LIKE ?');
  return out;
}

module.exports = { generate, remove, hasDemo };
