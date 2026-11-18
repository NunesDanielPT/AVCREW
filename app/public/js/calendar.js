'use strict';
// AVCREW — Calendário: mês, semana, ano, barras (linha temporal) e planeamento (pessoas × dias)
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, errorBox } = ctx;
  const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const WD = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const KIND = { montagem: 'Montagem', ensaio: 'Ensaio', evento: 'Evento', desmontagem: 'Desmontagem', transporte: 'Transporte', outro: 'Outro' };
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const parse = (s) => new Date(`${s.slice(0, 10)}T12:00:00`);
  const startOfWeek = (d) => addDays(d, -((d.getDay() + 6) % 7));
  const todayIso = () => iso(new Date());

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('avcrew_cal') || '{}'); } catch { /* ignorar */ }
  const state = {
    mode: saved.mode || 'month',
    cursor: new Date(),
    show: { events: true, mine: true, birthdays: true, absences: true, cancelled: false, ...(saved.show || {}) },
    dept: '',
  };
  const persist = () => { try { localStorage.setItem('avcrew_cal', JSON.stringify({ mode: state.mode, show: state.show })); } catch { /* ignorar */ } };

  function rangeFor() {
    const c = state.cursor;
    if (state.mode === 'month') {
      const first = new Date(c.getFullYear(), c.getMonth(), 1);
      const start = startOfWeek(first);
      return { start, end: addDays(start, 41), title: `${MONTHS[c.getMonth()]} ${c.getFullYear()}` };
    }
    if (state.mode === 'week') {
      const start = startOfWeek(c);
      const end = addDays(start, 6);
      return { start, end, title: `Semana de ${start.getDate()} ${MONTHS[start.getMonth()].slice(0, 3).toLowerCase()} a ${end.getDate()} ${MONTHS[end.getMonth()].slice(0, 3).toLowerCase()} ${end.getFullYear()}` };
    }
    if (state.mode === 'year') {
      return { start: new Date(c.getFullYear(), 0, 1), end: new Date(c.getFullYear(), 11, 31), title: String(c.getFullYear()) };
    }
    // barras e planeamento: mês corrido
    const start = new Date(c.getFullYear(), c.getMonth(), 1);
    return { start, end: new Date(c.getFullYear(), c.getMonth() + 1, 0), title: `${MONTHS[c.getMonth()]} ${c.getFullYear()}` };
  }
  function move(dir) {
    const c = state.cursor;
    if (state.mode === 'week') state.cursor = addDays(c, dir * 7);
    else if (state.mode === 'year') state.cursor = new Date(c.getFullYear() + dir, c.getMonth(), 1);
    else state.cursor = new Date(c.getFullYear(), c.getMonth() + dir, 1);
  }

  // Converte os dados num formato único de "itens" por dia
  function itemsFrom(data) {
    const items = [];
    if (state.show.events) {
      for (const e of data.events) {
        if (e.status === 'cancelado' && !state.show.cancelled) continue;
        items.push({ type: 'event', status: e.status, start: e.start_at, end: e.end_at, title: e.title, sub: [e.code, e.location].filter(Boolean).join(' · '),
          link: `#/eventos/${e.id}`, badge: e.needed ? `${e.confirmed}/${e.needed}` : '', warn: e.needed && e.confirmed < e.needed });
      }
    }
    if (state.show.mine) {
      for (const a of data.mine) {
        items.push({ type: 'mine', status: a.status, start: a.start_at, end: a.end_at,
          title: `${a.service_title || KIND[a.kind] || a.kind} · ${a.event_title}`, sub: [a.department, a.location, a.role].filter(Boolean).join(' · '),
          link: a.status === 'solicitado' ? '#/meus-servicos' : `#/eventos/${a.event_id}` });
      }
    }
    if (state.show.absences && data.absences) {
      const ICON = { ferias: '🏖', folga: '☕', baixa: '🤒', formacao: '🎓', indisponivel: '⛔', outro: '•' };
      const LBL = { ferias: 'Férias', folga: 'Folga', baixa: 'Baixa', formacao: 'Formação', indisponivel: 'Indisponível', outro: 'Ausência' };
      for (const a of data.absences) {
        items.push({ type: 'absence', status: a.status, start: `${a.start_date}T00:00`, end: `${a.end_date}T23:59`,
          title: `${ICON[a.kind] || '•'} ${a.person}`, sub: `${LBL[a.kind] || a.kind}${a.status === 'pedido' ? ' (por aprovar)' : ''}`, link: '#/ausencias' });
      }
    }
    if (state.show.birthdays) {
      for (const b of data.birthdays) items.push({ type: 'bday', start: `${b.date}T00:00`, end: `${b.date}T23:59`, title: `🎂 ${b.name}${b.age ? ` (${b.age})` : ''}`, sub: 'Aniversário' });
    }
    return items;
  }
  const onDay = (items, day) => items.filter((i) => i.start.slice(0, 10) <= day && i.end.slice(0, 10) >= day)
    .sort((a, b) => (a.type === 'bday') - (b.type === 'bday') || a.start.localeCompare(b.start));

  function chip(i, compact) {
    const cls = `cal-item t-${i.type} s-${i.status || ''}${i.warn ? ' warn' : ''}`;
    const time = i.type === 'bday' || i.type === 'absence' ? '' : i.start.slice(11, 16);
    const node = el(i.link ? 'a' : 'div', { class: cls, ...(i.link ? { href: i.link } : {}), title: `${i.title}${i.sub ? '\n' + i.sub : ''}` },
      time && !compact ? el('span', { class: 'cal-time' }, time) : '',
      el('span', { class: 'cal-txt' }, i.title),
      i.badge ? el('span', { class: 'cal-badge' }, i.badge) : '');
    return node;
  }

  // ---------- Vistas ----------
  function monthView(box, items) {
    const { start } = rangeFor();
    const month = state.cursor.getMonth();
    const grid = el('div', { class: 'cal-month' }, ...WD.map((w) => el('div', { class: 'cal-wd' }, w)));
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      const day = iso(d);
      const list = onDay(items, day);
      const cell = el('div', { class: 'cal-day' + (d.getMonth() !== month ? ' out' : '') + (day === todayIso() ? ' today' : '') + (i % 7 >= 5 ? ' we' : '') },
        el('button', { class: 'cal-num', title: 'Ver o dia', onclick: () => { state.mode = 'week'; state.cursor = d; render(); } }, String(d.getDate())));
      list.slice(0, 4).forEach((it) => cell.append(chip(it, true)));
      if (list.length > 4) cell.append(el('button', { class: 'cal-more', onclick: () => { state.mode = 'week'; state.cursor = d; render(); } }, `+${list.length - 4} mais`));
      grid.append(cell);
    }
    box.append(grid);
  }

  function weekView(box, items) {
    const { start } = rangeFor();
    const wrap = el('div', { class: 'cal-week' });
    for (let i = 0; i < 7; i++) {
      const d = addDays(start, i);
      const day = iso(d);
      const list = onDay(items, day);
      wrap.append(el('div', { class: 'cal-col' + (day === todayIso() ? ' today' : '') },
        el('div', { class: 'cal-col-head' }, el('span', {}, WD[i]), el('strong', {}, `${d.getDate()}/${pad(d.getMonth() + 1)}`)),
        ...(list.length ? list.map((it) => {
          const c = chip(it, false);
          if (it.sub) c.append(el('span', { class: 'cal-sub' }, it.sub));
          return c;
        }) : [el('div', { class: 'cal-empty' }, '—')])));
    }
    box.append(wrap);
  }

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
      const mini = el('div', { class: 'cal-mini' },
        el('button', { class: 'cal-mini-title', onclick: () => { state.mode = 'month'; state.cursor = first; render(); } }, MONTHS[m]),
        el('div', { class: 'cal-mini-grid' }, ...WD.map((w) => el('span', { class: 'cal-mini-wd' }, w[0]))));
      const g = mini.querySelector('.cal-mini-grid');
      for (let i = 0; i < 42; i++) {
        const d = addDays(start, i);
        if (d.getMonth() !== m) { g.append(el('span', {})); continue; }
        const n = counts[iso(d)] || 0;
        const b = el('button', { class: `cal-mini-day h${Math.min(n, 4)}${iso(d) === todayIso() ? ' today' : ''}`, title: n ? `${n} item(s)` : '' }, String(d.getDate()));
        b.addEventListener('click', () => { state.mode = 'week'; state.cursor = d; render(); });
        g.append(b);
      }
      grid.append(mini);
    }
    box.append(grid, el('p', { class: 'muted cal-legend' }, 'Cor mais forte = mais eventos/serviços nesse dia. Clique num dia para ver a semana.'));
  }

  function timelineView(box, items) {
    const { start, end } = rangeFor();
    const days = [];
    for (let d = new Date(start); d <= end; d = addDays(d, 1)) days.push(new Date(d));
    const rows = items.filter((i) => i.type !== 'bday');
    rows.sort((a, b) => (a.type === 'absence') - (b.type === 'absence') || a.start.localeCompare(b.start));
    const table = el('div', { class: 'tl' });
    table.style.setProperty('--days', String(days.length));
    const head = el('div', { class: 'tl-row tl-head' }, el('div', { class: 'tl-label' }, ''),
      ...days.map((d) => el('div', { class: 'tl-cell' + (iso(d) === todayIso() ? ' today' : '') + ([0, 6].includes(d.getDay()) ? ' we' : '') }, String(d.getDate()))));
    table.append(head);
    if (!rows.length) table.append(el('p', { class: 'muted' }, 'Sem eventos neste mês.'));
    for (const it of rows) {
      const s = it.start.slice(0, 10) < iso(start) ? iso(start) : it.start.slice(0, 10);
      const e = it.end.slice(0, 10) > iso(end) ? iso(end) : it.end.slice(0, 10);
      const row = el('div', { class: 'tl-row' }, el('a', { class: 'tl-label', href: it.link || '#' }, el('strong', {}, it.title), el('small', {}, it.sub || '')));
      for (const d of days) {
        const day = iso(d);
        const on = day >= s && day <= e;
        const cell = el('div', { class: 'tl-cell' + (on ? ` on t-${it.type} s-${it.status || ''}` : '') + ([0, 6].includes(d.getDay()) ? ' we' : '') + (on && day === s ? ' first' : '') + (on && day === e ? ' last' : '') });
        row.append(cell);
      }
      table.append(row);
    }
    box.append(el('div', { class: 'tl-wrap' }, table));
  }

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
      ...days.map((d) => el('div', { class: 'tl-cell' + (iso(d) === todayIso() ? ' today' : '') + ([0, 6].includes(d.getDay()) ? ' we' : '') }, `${WD[(d.getDay() + 6) % 7][0]}${d.getDate()}`))));
    if (!data.people.length) table.append(el('p', { class: 'muted' }, 'Sem pessoas para este filtro.'));
    for (const p of data.people) {
      const mine = data.items.filter((i) => i.person_id === p.id);
      const row = el('div', { class: 'tl-row' }, el('div', { class: 'tl-label' }, el('strong', {}, p.name), el('small', {}, p.departments || '')));
      for (const d of days) {
        const day = iso(d);
        const here = mine.filter((i) => i.start_at.slice(0, 10) <= day && i.end_at.slice(0, 10) >= day);
        const away = (data.absences || []).find((a) => a.person_id === p.id && a.start_date <= day && a.end_date >= day);
        const cell = el('div', { class: 'tl-cell' + ([0, 6].includes(d.getDay()) ? ' we' : '') + (here.length ? (here.some((h) => h.status === 'marcado') ? ' booked' : ' asked') : '') + (here.length > 1 ? ' double' : '') + (away ? ` away${away.status === 'pedido' ? ' req' : ''}` : '') });
        if (away && !here.length) { cell.title = `Ausente (${away.kind}${away.status === 'pedido' ? ', por aprovar' : ''})`; cell.append(el('span', { class: 'away-mark' }, away.kind === 'ferias' ? 'F' : 'A')); }
        if (away && here.length) cell.classList.add('clash');
        if (here.length) {
          cell.title = here.map((h) => `${h.code} · ${h.event_title} (${KIND[h.kind] || h.kind}, ${h.status})`).join('\n');
          const a = el('a', { href: `#/eventos/${here[0].event_id}` }, here.length > 1 ? String(here.length) : '•');
          cell.append(a);
        }
        row.append(cell);
      }
      table.append(row);
    }
    box.append(el('div', { class: 'tl-wrap' }, table),
      el('p', { class: 'muted cal-legend' }, el('span', { class: 'lg booked' }), ' marcado   ', el('span', { class: 'lg asked' }), ' a aguardar resposta   ', el('span', { class: 'lg double' }), ' mais de um serviço no dia   ', el('span', { class: 'lg away' }), ' ausente (F = férias)'));
  }

  // ---------- Página ----------
  let META = null;
  async function render() {
    persist();
    view.replaceChildren();
    if (!META) { const r = await api('GET', '/api/events-meta'); META = r.ok ? r.data : { canManage: false, departments: [] }; }
    const { start, end, title } = rangeFor();
    setTitle('Calendário', META.canManage ? [el('a', { class: 'btn', href: '#/eventos/novo' }, '+ Evento')] : []);

    const modes = [['month', 'Mês'], ['week', 'Semana'], ['year', 'Ano'], ['timeline', 'Barras'], ...(META.canManage ? [['planning', 'Planeamento']] : [])];
    if (!modes.some(([m]) => m === state.mode)) state.mode = 'month';
    const tabs = el('div', { class: 'tabs cal-tabs' }, ...modes.map(([m, l]) => {
      const b = el('button', { class: 'tab' + (state.mode === m ? ' active' : '') }, l);
      b.addEventListener('click', () => { state.mode = m; render(); });
      return b;
    }));
    const nav = el('div', { class: 'cal-nav' },
      el('button', { class: 'ghost', 'aria-label': 'Anterior', onclick: () => { move(-1); render(); } }, '‹'),
      el('button', { class: 'ghost', onclick: () => { state.cursor = new Date(); render(); } }, 'Hoje'),
      el('button', { class: 'ghost', 'aria-label': 'Seguinte', onclick: () => { move(1); render(); } }, '›'),
      el('h2', { class: 'cal-title' }, title));

    const filters = el('div', { class: 'cal-filters' });
    if (state.mode === 'planning') {
      const dept = el('select', {}, el('option', { value: '' }, 'Todos os departamentos'), ...META.departments.map((d) => el('option', { value: String(d.id) }, d.name)));
      dept.value = state.dept;
      dept.addEventListener('change', () => { state.dept = dept.value; render(); });
      filters.append(dept);
    } else {
      const opt = (key, labelText, cls) => {
        const cb = el('input', { type: 'checkbox' }); cb.checked = !!state.show[key];
        cb.addEventListener('change', () => { state.show[key] = cb.checked; render(); });
        return el('label', { class: 'cal-filter ' + cls }, cb, el('span', {}, labelText));
      };
      if (META.canManage) filters.append(opt('events', 'Eventos', 'f-event'));
      filters.append(opt('mine', 'Os meus serviços', 'f-mine'), opt('absences', 'Ausências', 'f-abs'), opt('birthdays', 'Aniversários', 'f-bday'));
      if (META.canManage) filters.append(opt('cancelled', 'Cancelados', 'f-cancel'));
    }
    view.append(el('div', { class: 'cal-bar' }, nav, tabs), filters);

    const box = el('div', { class: 'cal-box card' });
    view.append(box);
    if (state.mode === 'planning') { await planningView(box); return; }
    const { ok, data } = await api('GET', `/api/calendar?from=${iso(start)}&to=${iso(end)}`);
    if (!ok) { box.append(errorBox(data.message)); return; }
    const items = itemsFrom(data);
    ({ month: monthView, week: weekView, year: yearView, timeline: timelineView })[state.mode](box, items);
  }

  return [
    [/^calendario$/, () => render()],
  ];
});
