'use strict';
// AVCREW — Calendário: vista anual, mensal, semanal, em barras (dia / semana / mês, por pessoa e viatura) e planeamento
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, errorBox } = ctx;
  const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const WD = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];
  const WDS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const KIND = { montagem: 'Montagem', ensaio: 'Ensaio', evento: 'Evento', desmontagem: 'Desmontagem', transporte: 'Transporte', outro: 'Outro' };
  const ABS = { ferias: ['🏖', 'Férias'], folga: ['☕', 'Folga'], baixa: ['🤒', 'Baixa'], formacao: ['🎓', 'Formação'], indisponivel: ['⛔', 'Indisponível'], outro: ['•', 'Ausência'] };
  const TYPES = { funcionario: 'Funcionários', freelancer: 'Freelancers', prestador: 'Prestadores de serviços', vehicle: 'Viaturas' };
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const parse = (s) => new Date(`${s.slice(0, 10)}T12:00:00`);
  const startOfWeek = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); };
  const todayIso = () => iso(new Date());
  // Número da semana ISO 8601
  const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 864e5 + 1) / 7); };
  const minutesOf = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16);
  const hfmt = (h) => h.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('avcrew_cal2') || '{}'); } catch { /* ignorar */ }
  const DEF_SHOW = { events: true, main: true, sub: true, marcado: true, solicitado: true, rejeitado: true, cancelled: false, ownAbs: true, otherAbs: true, birthdays: true };
  const state = {
    mode: saved.mode || 'month', scale: saved.scale || 'day', cursor: new Date(),
    show: { ...DEF_SHOW, ...(saved.show || {}) },
    res: { funcionario: true, freelancer: false, prestador: false, vehicle: false, ...(saved.res || {}) },
    group: !!saved.group, dept: saved.dept || '', panel: saved.panel !== undefined ? saved.panel : window.innerWidth >= 900,
  };
  const persist = () => { try { localStorage.setItem('avcrew_cal2', JSON.stringify({ mode: state.mode, scale: state.scale, show: state.show, res: state.res, group: state.group, dept: state.dept, panel: state.panel })); } catch { /* ignorar */ } };

  // Intervalo e título de cada vista
  function rangeFor() {
    const c = state.cursor;
    const lastOfMonth = new Date(c.getFullYear(), c.getMonth() + 1, 0);
    if (state.mode === 'year') return { start: new Date(c.getFullYear(), 0, 1), end: new Date(c.getFullYear(), 11, 31), title: String(c.getFullYear()) };
    if (state.mode === 'month') { const s = startOfWeek(new Date(c.getFullYear(), c.getMonth(), 1)); return { start: s, end: addDays(s, 41), title: `${MONTHS[c.getMonth()]} ${c.getFullYear()}` }; }
    const weekRange = () => { const s = startOfWeek(c); const e = addDays(s, 6);
      return { start: s, end: e, title: s.getMonth() === e.getMonth() ? `${s.getDate()}. – ${e.getDate()}. ${MONTHS[e.getMonth()]} ${e.getFullYear()}` : `${s.getDate()}. ${MONTHS[s.getMonth()]} – ${e.getDate()}. ${MONTHS[e.getMonth()]} ${e.getFullYear()}` }; };
    if (state.mode === 'week') return weekRange();
    if (state.mode === 'bars') {
      if (state.scale === 'day') { const d = new Date(c.getFullYear(), c.getMonth(), c.getDate()); return { start: d, end: d, title: `${WD[(d.getDay() + 6) % 7]}, ${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}` }; }
      if (state.scale === 'week') return weekRange();
    }
    return { start: new Date(c.getFullYear(), c.getMonth(), 1), end: lastOfMonth, title: `${MONTHS[c.getMonth()]} ${c.getFullYear()}` };
  }
  function move(dir) {
    const c = state.cursor;
    if (state.mode === 'year') state.cursor = new Date(c.getFullYear() + dir, c.getMonth(), 1);
    else if (state.mode === 'week' || (state.mode === 'bars' && state.scale === 'week')) state.cursor = addDays(c, dir * 7);
    else if (state.mode === 'bars' && state.scale === 'day') state.cursor = addDays(c, dir);
    else state.cursor = new Date(c.getFullYear(), c.getMonth() + dir, 1);
  }

  // ---------- Itens (vistas anual, mensal, semanal) ----------
  const statusOk = (st, evStatus) => (evStatus === 'cancelado' ? state.show.cancelled : !!state.show[st]);
  function itemsFrom(data) {
    const items = [];
    if (state.show.events && data.canManage) {
      for (const e of data.events) {
        if (e.status === 'cancelado' && !state.show.cancelled) continue;
        items.push({ type: 'event', status: e.status, start: e.start_at, end: e.end_at, title: e.title, sub: [e.code, e.location].filter(Boolean).join(' · '),
          link: `#/eventos/${e.id}`, badge: e.needed ? `${e.confirmed}/${e.needed}` : '', warn: e.needed && e.confirmed < e.needed });
      }
    }
    for (const a of data.mine) {
      if (!statusOk(a.status, a.event_status)) continue;
      if (a.is_sub ? !state.show.sub : !state.show.main) continue;
      items.push({ type: 'mine', status: a.event_status === 'cancelado' ? 'cancelado' : a.status, start: a.start_at, end: a.end_at,
        title: `${a.service_title || KIND[a.kind] || a.kind} · ${a.event_title}`, sub: [a.department, a.location, a.role].filter(Boolean).join(' · '),
        link: a.status === 'solicitado' ? '#/meus-servicos' : `#/eventos/${a.event_id}` });
    }
    for (const a of data.absences || []) {
      const own = a.person_id === data.myPersonId;
      if (own ? !state.show.ownAbs : !state.show.otherAbs) continue;
      const [ic, lb] = ABS[a.kind] || ABS.outro;
      items.push({ type: 'absence', status: a.status, start: `${a.start_date}T00:00`, end: `${a.end_date}T23:59`,
        title: `${ic} ${a.person}`, sub: `${lb}${a.status === 'pedido' ? ' (por aprovar)' : ''}`, link: '#/ausencias' });
    }
    if (state.show.birthdays) for (const b of data.birthdays) items.push({ type: 'bday', start: `${b.date}T00:00`, end: `${b.date}T23:59`, title: `🎂 ${b.name}${b.age ? ` (${b.age})` : ''}`, sub: 'Aniversário' });
    return items;
  }
  const onDay = (items, day) => items.filter((i) => i.start.slice(0, 10) <= day && i.end.slice(0, 10) >= day)
    .sort((a, b) => (a.type === 'bday') - (b.type === 'bday') || a.start.localeCompare(b.start));
  function chip(i, compact) {
    const time = i.type === 'bday' || i.type === 'absence' ? '' : i.start.slice(11, 16);
    return el(i.link ? 'a' : 'div', { class: `cal-item t-${i.type} s-${i.status || ''}${i.warn ? ' warn' : ''}`, ...(i.link ? { href: i.link } : {}), title: `${i.title}${i.sub ? '\n' + i.sub : ''}` },
      time && !compact ? el('span', { class: 'cal-time' }, time) : '', el('span', { class: 'cal-txt' }, i.title), i.badge ? el('span', { class: 'cal-badge' }, i.badge) : '');
  }
  const goDay = (d) => { state.mode = 'bars'; state.scale = 'day'; state.cursor = d; render(); };

  // ---------- Vista mensal (com número da semana) ----------
  function monthView(box, items) {
    const { start } = rangeFor();
    const month = state.cursor.getMonth();
    const grid = el('div', { class: 'cal-month wk' }, el('div', { class: 'cal-wd wkn' }, ''), ...WD.map((w) => el('div', { class: 'cal-wd' }, el('span', { class: 'long' }, w), el('span', { class: 'short' }, w.slice(0, 3)))));
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      if (i % 7 === 0) {
        grid.append(el('button', { class: 'cal-wkn', title: 'Ver a semana', onclick: () => { state.mode = 'week'; state.cursor = d; render(); } }, String(isoWeek(d))));
      }
      const day = iso(d);
      const list = onDay(items, day);
      const cell = el('div', { class: 'cal-day' + (d.getMonth() !== month ? ' out' : '') + (day === todayIso() ? ' today' : '') + (i % 7 >= 5 ? ' we' : '') },
        el('div', { class: 'cal-dayhead' }, day === todayIso() ? el('span', { class: 'cal-today' }, 'Hoje') : '',
          el('button', { class: 'cal-num', title: 'Ver o dia', onclick: () => goDay(d) }, pad(d.getDate()))));
      list.slice(0, 4).forEach((it) => cell.append(chip(it, true)));
      if (list.length > 4) cell.append(el('button', { class: 'cal-more', onclick: () => { state.mode = 'week'; state.cursor = d; render(); } }, `+${list.length - 4} mais`));
      grid.append(cell);
    }
    box.append(grid);
  }

  // ---------- Vista semanal ----------
  function weekView(box, items) {
    const { start } = rangeFor();
    const wrap = el('div', { class: 'cal-week' });
    for (let i = 0; i < 7; i++) {
      const d = addDays(start, i);
      const day = iso(d);
      const list = onDay(items, day);
      wrap.append(el('div', { class: 'cal-col' + (day === todayIso() ? ' today' : '') + (i >= 5 ? ' we' : '') },
        el('button', { class: 'cal-col-head', onclick: () => goDay(d) },
          i === 0 ? el('span', { class: 'cal-wk-badge' }, String(isoWeek(d))) : '', el('span', { class: 'wdn' }, WD[i]),
          day === todayIso() ? el('span', { class: 'cal-today' }, 'Hoje') : '', el('strong', {}, pad(d.getDate()))),
        ...(list.length ? list.map((it) => { const c = chip(it, false); if (it.sub) c.append(el('span', { class: 'cal-sub' }, it.sub)); return c; }) : [el('div', { class: 'cal-empty' }, '—')])));
    }
    box.append(wrap);
  }

  // ---------- Vista anual ----------
  function yearView(box, items) {
    const y = state.cursor.getFullYear();
    const counts = {};
    for (const it of items) {
      if (it.type === 'bday' || it.type === 'absence') continue;
      for (let d = parse(it.start); iso(d) <= it.end.slice(0, 10); d = addDays(d, 1)) counts[iso(d)] = (counts[iso(d)] || 0) + 1;
    }
    const grid = el('div', { class: 'cal-year' });
    for (let m = 0; m < 12; m++) {
      const first = new Date(y, m, 1);
      const start = startOfWeek(first);
      const g = el('div', { class: 'cal-mini-grid wk' }, el('span', { class: 'cal-mini-wd' }, ''), ...WDS.map((w) => el('span', { class: 'cal-mini-wd' }, w[0])));
      for (let i = 0; i < 42; i++) {
        const d = addDays(start, i);
        if (i % 7 === 0) {
          const inMonth = [0, 1, 2, 3, 4, 5, 6].some((k) => addDays(d, k).getMonth() === m);
          if (!inMonth) break;
          g.append(el('span', { class: 'cal-mini-wk' }, String(isoWeek(d))));
        }
        if (d.getMonth() !== m) { g.append(el('span', {})); continue; }
        const n = counts[iso(d)] || 0;
        const b = el('button', { class: `cal-mini-day h${Math.min(n, 4)}${iso(d) === todayIso() ? ' today' : ''}${i % 7 >= 5 ? ' we' : ''}`, title: n ? `${n} item(s)` : '' }, String(d.getDate()));
        b.addEventListener('click', () => goDay(d));
        g.append(b);
      }
      grid.append(el('div', { class: 'cal-mini' }, el('button', { class: 'cal-mini-title', onclick: () => { state.mode = 'month'; state.cursor = first; render(); } }, MONTHS[m]), g));
    }
    box.append(grid, el('p', { class: 'muted cal-legend' }, 'Cor mais forte = mais eventos/serviços nesse dia. Clique num dia para ver as barras desse dia.'));
  }

  // ---------- Vista em barras: uma linha por pessoa / viatura (escala dia, semana ou mês) ----------
  async function barsView(box) {
    const { start, end } = rangeFor();
    const types = Object.keys(state.res).filter((k) => state.res[k]);
    const qs = new URLSearchParams({ from: iso(start), to: iso(end), types: types.join(','), dept: state.dept });
    const { ok, data } = await api('GET', `/api/calendar/resources?${qs}`);
    if (!ok) { box.append(errorBox(data.message)); return; }
    const t0 = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
    const t1 = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime();
    const span = t1 - t0;
    const pos = (s) => (new Date(s.length > 10 ? s : `${s}T00:00`).getTime() - t0) / span * 100;
    const day = state.scale === 'day';
    // Colunas
    const cols = [];
    if (day) for (let h = 0; h < 24; h++) cols.push({ label: String(h), we: false, today: false });
    else for (let d = new Date(start); d <= end; d = addDays(d, 1)) cols.push({ label: state.scale === 'week' ? `${WDS[(d.getDay() + 6) % 7]} ${d.getDate()}` : String(d.getDate()), we: [0, 6].includes(d.getDay()), today: iso(d) === todayIso(), date: new Date(d) });

    const visible = (it) => statusOk(it.status, it.event_status) && (it.is_sub ? state.show.sub : state.show.main);
    const rows = [];
    for (const p of data.people) {
      const its = data.items.filter((i) => i.person_id === p.id);
      const shown = its.filter(visible);
      const booked = its.filter((i) => i.status === 'marcado' && i.event_status !== 'cancelado');
      const hrs = booked.reduce((sum, i) => sum + Math.max(0, (Math.min(new Date(i.end_at).getTime(), t1) - Math.max(new Date(i.start_at).getTime(), t0)) / 36e5), 0);
      const own = p.id === data.myPersonId;
      const abs = (data.absences || []).filter((a) => a.person_id === p.id && (own ? state.show.ownAbs : state.show.otherAbs));
      rows.push({ kind: p.type, group: state.group ? (p.departments || 'Sem departamento').split(', ')[0] : TYPES[p.type], name: `${p.last_name || ''}${p.last_name ? ', ' : ''}${p.first_name || p.name}`,
        sum: `${booked.length} serv. / ${hfmt(hrs)} h`, bars: shown.map((i) => ({ s: i.start_at, e: i.end_at, cls: `st-${i.event_status === 'cancelado' ? 'cancelado' : i.status}${i.is_sub ? ' sub' : ''}`,
          txt: `${i.code} · ${i.service_title || KIND[i.kind] || i.kind}`, title: `${i.code} · ${i.event_title}\n${i.service_title || KIND[i.kind] || i.kind}${i.department ? ' · ' + i.department : ''}\n${i.start_at.slice(11)}–${i.end_at.slice(11)} · ${i.status}`,
          link: `#/eventos/${i.event_id}` })), abs });
    }
    for (const v of data.vehicles || []) {
      const its = (data.vehicleItems || []).filter((i) => i.vehicle_id === v.id && (i.event_status !== 'cancelado' || state.show.cancelled));
      rows.push({ kind: 'vehicle', group: TYPES.vehicle, name: `${v.name}${v.plate ? ' · ' + v.plate : ''}`, sum: `${its.length} evento(s)`,
        bars: its.map((i) => ({ s: i.start_at, e: i.end_at, cls: `st-vehicle${i.event_status === 'cancelado' ? ' st-cancelado' : ''}`, txt: `${i.code}${i.driver ? ' · ' + i.driver : ''}`,
          title: `${i.code} · ${i.event_title}${i.driver ? '\nMotorista: ' + i.driver : ''}`, link: `#/eventos/${i.event_id}` })), abs: [] });
    }

    const table = el('div', { class: `bars sc-${state.scale}` });
    table.style.setProperty('--cols', String(cols.length));
    table.append(el('div', { class: 'bars-row bars-head' }, el('div', { class: 'bars-label' }, ''), el('div', { class: 'bars-sum' }, ''),
      el('div', { class: 'bars-track' }, ...cols.map((c) => {
        const h = el(c.date ? 'button' : 'div', { class: 'bars-col' + (c.we ? ' we' : '') + (c.today ? ' today' : '') }, c.label);
        if (c.date) h.addEventListener('click', () => goDay(c.date));
        return h;
      }))));
    if (!rows.length) table.append(el('p', { class: 'muted bars-empty' }, 'Nenhum recurso seleccionado. Escolha Funcionários, Freelancers, Prestadores ou Viaturas no painel.'));
    let lastGroup = null;
    for (const r of rows) {
      if (r.group !== lastGroup && (state.group || data.canManage)) { table.append(el('div', { class: 'bars-group' }, r.group)); lastGroup = r.group; }
      const track = el('div', { class: 'bars-track' }, ...cols.map((c) => el('div', { class: 'bars-col' + (c.we ? ' we' : '') + (c.today ? ' today' : '') })));
      // ausências (faixa a tracejado)
      for (const a of r.abs) {
        const l = Math.max(0, pos(a.start_date)); const rr = Math.min(100, pos(iso(addDays(parse(a.end_date), 1))));
        if (rr <= 0 || l >= 100) continue;
        const [ic, lb] = ABS[a.kind] || ABS.outro;
        const z = el('a', { class: 'bars-abs' + (a.status === 'pedido' ? ' req' : ''), href: '#/ausencias', title: `${lb}${a.status === 'pedido' ? ' (por aprovar)' : ''}` }, `${ic} ${lb}`);
        z.style.setProperty('--l', `${l}%`); z.style.setProperty('--w', `${rr - l}%`);
        track.append(z);
      }
      // serviços em faixas (sem sobreposição)
      const lanes = [];
      const sorted = r.bars.slice().sort((a, b) => a.s.localeCompare(b.s));
      for (const b of sorted) {
        let lane = lanes.findIndex((endT) => endT <= b.s);
        if (lane < 0) { lane = lanes.length; lanes.push(b.e); } else lanes[lane] = b.e;
        const l = Math.max(0, pos(b.s)); const rr = Math.min(100, pos(b.e));
        if (rr <= 0 || l >= 100) continue;
        const bar = el('a', { class: `bars-bar ${b.cls}`, href: b.link, title: b.title }, b.txt);
        bar.style.setProperty('--l', `${l}%`); bar.style.setProperty('--w', `${Math.max(rr - l, 0.6)}%`); bar.style.setProperty('--lane', String(lane));
        track.append(bar);
      }
      track.style.setProperty('--lanes', String(Math.max(1, lanes.length)));
      if (day && iso(start) === todayIso()) {
        const now = new Date(); const nl = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
        const line = el('span', { class: 'bars-now' }); line.style.setProperty('--l', `${nl}%`); track.append(line);
      }
      table.append(el('div', { class: 'bars-row' + (r.kind === 'vehicle' ? ' veh' : '') }, el('div', { class: 'bars-label', title: r.name }, r.name), el('div', { class: 'bars-sum' }, r.sum), track));
    }
    const wrapEl = el('div', { class: 'bars-wrap' }, table);
    // Abre já na zona útil: no dia, a hora actual (ou 7h); no mês, o dia de hoje
    requestAnimationFrame(() => {
      const tr = table.querySelector('.bars-head .bars-track');
      if (!tr || wrapEl.scrollWidth <= wrapEl.clientWidth) return;
      let frac = null;
      if (day) frac = (iso(start) === todayIso() ? Math.max(0, new Date().getHours() - 2) : 7) / 24;
      else if (cols.some((c) => c.today)) frac = Math.max(0, cols.findIndex((c) => c.today) - 2) / cols.length;
      if (frac !== null) wrapEl.scrollLeft = Math.max(0, tr.offsetLeft + tr.offsetWidth * frac - (window.innerWidth < 900 ? 112 : 256));
    });
    box.append(wrapEl,
      el('p', { class: 'muted cal-legend' }, el('span', { class: 'lg b-marcado' }), ' marcado  ', el('span', { class: 'lg b-solicitado' }), ' solicitado  ', el('span', { class: 'lg b-rejeitado' }), ' recusado  ',
        el('span', { class: 'lg b-abs' }), ' ausência  ', el('span', { class: 'lg b-veh' }), ' viatura. Clique num dia do cabeçalho para ver esse dia; numa barra para abrir o evento.'));
  }

  // ---------- Planeamento (pessoas × dias, só responsáveis) ----------
  async function planningView(box) {
    const { start, end } = rangeFor();
    const qs = new URLSearchParams({ from: iso(start), to: iso(end), dept: state.dept });
    const { ok, data } = await api('GET', `/api/calendar/planning?${qs}`);
    if (!ok) { box.append(errorBox(data.message)); return; }
    const days = [];
    for (let d = new Date(start); d <= end; d = addDays(d, 1)) days.push(new Date(d));
    const table = el('div', { class: 'tl plan' });
    table.style.setProperty('--days', String(days.length));
    table.append(el('div', { class: 'tl-row tl-head' }, el('div', { class: 'tl-label' }, 'Pessoa'),
      ...days.map((d) => el('div', { class: 'tl-cell' + (iso(d) === todayIso() ? ' today' : '') + ([0, 6].includes(d.getDay()) ? ' we' : '') }, `${WDS[(d.getDay() + 6) % 7][0]}${d.getDate()}`))));
    if (!data.people.length) table.append(el('p', { class: 'muted' }, 'Sem pessoas para este filtro.'));
    for (const p of data.people) {
      const mine = data.items.filter((i) => i.person_id === p.id);
      const row = el('div', { class: 'tl-row' }, el('div', { class: 'tl-label' }, el('strong', {}, p.name), el('small', {}, p.departments || '')));
      for (const d of days) {
        const dd = iso(d);
        const here = mine.filter((i) => i.start_at.slice(0, 10) <= dd && i.end_at.slice(0, 10) >= dd);
        const away = (data.absences || []).find((a) => a.person_id === p.id && a.start_date <= dd && a.end_date >= dd);
        const cell = el('div', { class: 'tl-cell' + ([0, 6].includes(d.getDay()) ? ' we' : '') + (here.length ? (here.some((h) => h.status === 'marcado') ? ' booked' : ' asked') : '') + (here.length > 1 ? ' double' : '') + (away ? ` away${away.status === 'pedido' ? ' req' : ''}` : '') });
        if (away && !here.length) { cell.title = `Ausente (${away.kind}${away.status === 'pedido' ? ', por aprovar' : ''})`; cell.append(el('span', { class: 'away-mark' }, away.kind === 'ferias' ? 'F' : 'A')); }
        if (away && here.length) cell.classList.add('clash');
        if (here.length) {
          cell.title = here.map((h) => `${h.code} · ${h.event_title} (${KIND[h.kind] || h.kind}, ${h.status})`).join('\n');
          cell.append(el('a', { href: `#/eventos/${here[0].event_id}` }, here.length > 1 ? String(here.length) : '•'));
        }
        row.append(cell);
      }
      table.append(row);
    }
    box.append(el('div', { class: 'tl-wrap' }, table),
      el('p', { class: 'muted cal-legend' }, el('span', { class: 'lg booked' }), ' marcado   ', el('span', { class: 'lg asked' }), ' a aguardar resposta   ', el('span', { class: 'lg double' }), ' mais de um serviço no dia   ', el('span', { class: 'lg away' }), ' ausente (F = férias)'));
  }

  // ---------- Painel lateral: vistas e filtros ----------
  function sidePanel(canManage, departments) {
    const side = el('aside', { class: 'cal-side' });
    const viewBtn = (mode, scale, icon, label, sub) => {
      const active = state.mode === mode && (!scale || state.scale === scale);
      const b = el('button', { class: 'cal-v' + (active ? ' active' : '') + (sub ? ' sub' : '') }, icon ? el('span', { class: 'ic' }, icon) : '', label);
      b.addEventListener('click', () => { state.mode = mode; if (scale) state.scale = scale; render(); });
      return b;
    };
    side.append(el('div', { class: 'cal-views' },
      viewBtn('year', null, '🗓', 'Vista anual'), viewBtn('month', null, '📅', 'Vista mensal'), viewBtn('week', null, '📆', 'Vista semanal'),
      viewBtn('bars', state.mode === 'bars' ? state.scale : null, '☰', 'Vista em barras'),
      ...(state.mode === 'bars' ? [viewBtn('bars', 'day', '', 'Dia', true), viewBtn('bars', 'week', '', 'Semana', true), viewBtn('bars', 'month', '', 'Mês', true)] : []),
      ...(canManage ? [viewBtn('planning', null, '📊', 'Planeamento')] : [])));
    const cb = (obj, key, label, cls = '') => {
      const i = el('input', { type: 'checkbox' }); i.checked = !!obj[key];
      i.addEventListener('change', () => { obj[key] = i.checked; render(); });
      return el('label', { class: 'cal-cb ' + cls }, i, el('span', {}, label));
    };
    const group = (...kids) => el('div', { class: 'cal-fgroup' }, ...kids.filter(Boolean));
    if (state.mode === 'bars' || state.mode === 'planning') {
      if (canManage && state.mode === 'bars') {
        side.append(group(el('div', { class: 'cal-fhead' }, 'Recursos'), cb(state.res, 'funcionario', 'Funcionários'), cb(state.res, 'freelancer', 'Freelancers'),
          cb(state.res, 'prestador', 'Prestadores de serviços'), cb(state.res, 'vehicle', 'Viaturas')),
        group(cb(state, 'group', 'Agrupar por departamento')));
      }
      if (canManage) {
        const dept = el('select', {}, el('option', { value: '' }, 'Todos os departamentos'), ...departments.map((d) => el('option', { value: String(d.id) }, d.name)));
        dept.value = state.dept;
        dept.addEventListener('change', () => { state.dept = dept.value; render(); });
        side.append(group(el('div', { class: 'cal-fhead' }, 'Departamento'), dept));
      }
    }
    if (state.mode !== 'planning') {
      side.append(
        group(canManage && state.mode !== 'bars' ? cb(state.show, 'events', 'Projetos (eventos)', 'c-event') : null, cb(state.show, 'main', 'Serviços principais'), cb(state.show, 'sub', 'Subserviços')),
        group(cb(state.show, 'marcado', 'Serviços marcados', 'c-marcado'), cb(state.show, 'solicitado', 'Serviços solicitados', 'c-solicitado'),
          cb(state.show, 'rejeitado', 'Serviços rejeitados', 'c-rejeitado'), cb(state.show, 'cancelled', 'Serviços cancelados', 'c-cancel')),
        group(cb(state.show, 'ownAbs', 'Férias próprias', 'c-abs'), canManage ? cb(state.show, 'otherAbs', 'Outras férias / ausências', 'c-abs') : null,
          state.mode !== 'bars' ? cb(state.show, 'birthdays', 'Aniversários', 'c-bday') : null),
        el('button', { class: 'link-btn', onclick: () => { state.show = { ...DEF_SHOW }; render(); } }, 'Repor filtros'));
    }
    return side;
  }

  // Selecção directa de dia / semana / mês / ano
  function pickers() {
    const c = state.cursor;
    const wrap = el('div', { class: 'cal-pick' });
    const mk = (opts, val, onCh) => { const s = el('select', {}, ...opts.map(([v, l]) => el('option', { value: String(v) }, l))); s.value = String(val); s.addEventListener('change', () => { onCh(s.value); render(); }); return s; };
    if (state.mode === 'bars' && state.scale === 'day') {
      const last = new Date(c.getFullYear(), c.getMonth() + 1, 0).getDate();
      wrap.append(mk(Array.from({ length: last }, (_, i) => { const d = new Date(c.getFullYear(), c.getMonth(), i + 1); return [i + 1, `${pad(i + 1)} - ${WDS[(d.getDay() + 6) % 7]}`]; }), c.getDate(),
        (v) => { state.cursor = new Date(c.getFullYear(), c.getMonth(), +v); }));
    }
    if (state.mode === 'week' || (state.mode === 'bars' && state.scale === 'week')) {
      const y = c.getFullYear(); const opts = [];
      // semanas ISO do ano (a semana pertence ao ano da sua quinta-feira)
      for (let d = startOfWeek(new Date(y, 0, 4)); addDays(d, 3).getFullYear() === y; d = addDays(d, 7)) {
        const e = addDays(d, 6); opts.push([iso(d), `Sem ${isoWeek(d)} (${pad(d.getDate())}/${pad(d.getMonth() + 1)} – ${pad(e.getDate())}/${pad(e.getMonth() + 1)})`]);
      }
      if (!opts.some(([v]) => v === iso(startOfWeek(c)))) { const d = startOfWeek(c); opts.push([iso(d), `Sem ${isoWeek(d)}`]); }
      wrap.append(mk(opts, iso(startOfWeek(c)), (v) => { state.cursor = parse(v); }));
    } else if (state.mode !== 'year') {
      wrap.append(mk(MONTHS.map((m, i) => [i, m]), c.getMonth(), (v) => { state.cursor = new Date(c.getFullYear(), +v, Math.min(c.getDate(), new Date(c.getFullYear(), +v + 1, 0).getDate())); }));
    }
    const y0 = new Date().getFullYear();
    wrap.append(mk(Array.from({ length: 9 }, (_, i) => [y0 - 4 + i, String(y0 - 4 + i)]), c.getFullYear(), (v) => { state.cursor = new Date(+v, c.getMonth(), Math.min(c.getDate(), 28)); }));
    return wrap;
  }

  // ---------- Página ----------
  let META = null;
  async function render() {
    persist();
    view.replaceChildren();
    if (!META) { const r = await api('GET', '/api/events-meta'); META = r.ok ? r.data : { canManage: false, departments: [] }; }
    if (state.mode === 'planning' && !META.canManage) state.mode = 'month';
    if (!['year', 'month', 'week', 'bars', 'planning'].includes(state.mode)) state.mode = 'month';
    const { start, end, title } = rangeFor();
    setTitle(`Calendário — ${title}`, [
      el('button', { class: 'ghost no-print', title: 'Imprimir', onclick: () => window.print() }, '🖨'),
      META.canManage ? el('a', { class: 'btn no-print', href: '#/eventos/novo' }, '+ Evento') : '',
    ].filter(Boolean));
    const toggle = el('button', { class: 'ghost cal-toggle no-print', title: 'Mostrar/esconder painel', onclick: () => { state.panel = !state.panel; render(); } }, state.panel ? '‹ Vistas e filtros' : '› Vistas e filtros');
    const nav = el('div', { class: 'cal-nav no-print' },
      toggle, el('span', { class: 'grow' }), pickers(),
      el('div', { class: 'cal-arrows' },
        el('button', { class: 'ghost', 'aria-label': 'Anterior', onclick: () => { move(-1); render(); } }, '‹'),
        el('button', { class: 'ghost', onclick: () => { state.cursor = new Date(); render(); } }, 'Hoje'),
        el('button', { class: 'ghost', 'aria-label': 'Seguinte', onclick: () => { move(1); render(); } }, '›')));
    const box = el('div', { class: 'cal-box card' });
    const layout = el('div', { class: 'cal-layout' + (state.panel ? '' : ' no-panel') }, state.panel ? sidePanel(META.canManage, META.departments || []) : '', el('div', { class: 'cal-main' }, box));
    view.append(nav, layout);
    if (state.mode === 'planning') { await planningView(box); return; }
    if (state.mode === 'bars') { await barsView(box); return; }
    const { ok, data } = await api('GET', `/api/calendar?from=${iso(start)}&to=${iso(end)}`);
    if (!ok) { box.append(errorBox(data.message)); return; }
    const items = itemsFrom(data);
    ({ month: monthView, week: weekView, year: yearView })[state.mode](box, items);
  }

  return [[/^calendario$/, () => render()]];
});
