'use strict';
// AVCREW — Fase 3: horas (ponto e registos), banco de horas, despesas, faturação e estatísticas
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, toast, errorBox } = ctx;
  const lvl = () => ctx.state.me.role.level;
  const isMgr = () => lvl() >= 50; const isFin = () => lvl() >= 60;
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const addDays = (iso, n) => new Date(new Date(iso + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
  const fmtD = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
  const fmtT = (s) => (s ? s.slice(11, 16) : '');
  const hm = (min) => { const m = Math.round(Math.abs(min || 0)); return `${min < 0 ? '−' : ''}${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };
  const eur = (n) => `${Number(n || 0).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  const num = (n, d = 1) => Number(n || 0).toLocaleString('pt-PT', { maximumFractionDigits: d });
  const field = (label, input, wide) => el('div', { class: 'field' + (wide ? ' wide' : '') }, el('label', {}, label), input);
  const inp = (type, value, attrs = {}) => { const i = el('input', { type, ...attrs }); i.value = value ?? ''; return i; };
  const sel = (opts, value, placeholder) => {
    const s = el('select', {}, placeholder !== undefined ? el('option', { value: '' }, placeholder) : '', ...opts.map(([v, l]) => el('option', { value: String(v) }, l)));
    s.value = value == null ? '' : String(value); return s;
  };
  const tabsBar = (items, cur, onPick) => {
    const bar = el('div', { class: 'tabs' });
    for (const [v, t] of items) {
      const b = el('button', { class: 'tab' + (cur === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { bar.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); onPick(v); });
      bar.append(b);
    }
    return bar;
  };
  const periodPicker = (from, to, onChange) => {
    const f = inp('date', from); const t = inp('date', to);
    const fire = () => { if (t.value < f.value) t.value = f.value; onChange(f.value, t.value); };
    f.addEventListener('change', fire); t.addEventListener('change', fire);
    const quick = (label, a, b) => el('button', { type: 'button', class: 'link-btn', onclick: () => { f.value = a; t.value = b; fire(); } }, label);
    const d = today(); const m0 = `${d.slice(0, 7)}-01`;
    const pm = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);
    const pmEnd = addDays(m0, -1);
    return el('div', { class: 'toolbar period' }, el('span', { class: 'muted' }, 'De'), f, el('span', { class: 'muted' }, 'até'), t,
      quick('Este mês', m0, d), quick('Mês passado', pm, pmEnd), quick('30 dias', addDays(d, -30), d));
  };
  const CSV_NAMES = { horas: 'Horas', despesas: 'Despesas', faturacao: 'Faturação', eventos: 'Eventos', quilometros: 'Quilómetros' };
  const csvLink = (name, from, to, extra = '', label) => el('a', { class: 'ghost', href: `/api/export/${name}.csv?from=${from}&to=${to}${extra}`, download: '' }, label || `⬇ ${CSV_NAMES[name]} (Excel)`);
  const printBtn = () => el('button', { class: 'ghost', onclick: () => window.print() }, '🖨 Imprimir / PDF');
  const STATUS_T = { registado: ['Por aprovar', 'warn'], aprovado: ['Aprovado', 'on'], rejeitado: ['Recusado', 'off'] };
  const STATUS_X = { pendente: ['Por aprovar', 'warn'], aprovada: ['Aprovada', 'on'], rejeitada: ['Recusada', 'off'], paga: ['Paga', 'accent'] };
  const STATUS_I = { rascunho: ['Rascunho', ''], emitida: ['Emitida', 'warn'], paga: ['Paga', 'on'], anulada: ['Anulada', 'off'] };
  const pill = (map, s) => el('span', { class: 'pill ' + ((map[s] || [])[1] || '') }, (map[s] || [s])[0]);
  const KIND_T = { ponto: 'Ponto', servico: 'Serviço', manual: 'Manual' };

  // Serviços da pessoa (para ligar horas/despesas a um serviço/evento)
  async function myServiceOptions() {
    const [a, b] = await Promise.all([api('GET', `/api/my/services?scope=past&today=${today()}`), api('GET', `/api/my/services?scope=upcoming&today=${today()}`)]);
    const items = [...(a.ok ? a.data.items : []), ...(b.ok ? b.data.items : [])].filter((i) => i.status === 'marcado');
    const seen = new Set();
    return items.filter((i) => (seen.has(i.id) ? false : seen.add(i.id))).sort((x, y) => (x.start_at < y.start_at ? 1 : -1)).slice(0, 80);
  }

  // ---------------- Formulário de registo de horas ----------------
  async function timeForm(box, entry, done, preset = {}) {
    const services = await myServiceOptions();
    const e = entry || { start_at: preset.start_at || `${today()}T09:00`, end_at: preset.end_at || `${today()}T18:00`, break_minutes: 0, assignment_id: preset.assignment_id || null };
    const svc = sel(services.map((s) => [s.id, `${fmtD(s.start_at)} · ${s.code} ${s.event_title} — ${s.service_title || s.kind}`]), e.assignment_id, '— sem serviço (registo manual) —');
    if (entry && entry.person_id !== undefined && isMgr() && entry.assignment_id && !services.some((s) => s.id === entry.assignment_id)) {
      svc.append(el('option', { value: String(entry.assignment_id) }, `${entry.event_code || ''} ${entry.event_title || 'Serviço'}`)); svc.value = String(entry.assignment_id);
    }
    const start = inp('datetime-local', e.start_at); const end = inp('datetime-local', e.end_at);
    const brk = inp('number', e.break_minutes || 0, { min: '0', max: '600', step: '5' });
    const note = inp('text', e.note || '', { maxlength: '500', placeholder: 'Opcional' });
    const total = el('strong');
    const calc = () => {
      const m = (new Date(end.value) - new Date(start.value)) / 60000 - (Number(brk.value) || 0);
      total.textContent = Number.isFinite(m) && m > 0 ? hm(m) : '—';
    };
    svc.addEventListener('change', () => {
      const s = services.find((x) => String(x.id) === svc.value);
      if (s) { start.value = s.start_at; end.value = s.end_at; calc(); }
    });
    for (const x of [start, end, brk]) x.addEventListener('input', calc);
    calc();
    const msg = el('div', { class: 'msg error', hidden: '' });
    const form = el('form', { class: 'card form inline-form', novalidate: '' },
      el('h3', {}, entry ? 'Editar registo de horas' : 'Registar horas'),
      el('div', { class: 'grid2' }, field('Serviço', svc, true), field('Início', start), field('Fim', end), field('Pausas (minutos)', brk), field('Nota', note)),
      el('p', {}, 'Total: ', total),
      msg,
      el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Guardar'), el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = { assignment_id: svc.value || null, start_at: start.value, end_at: end.value, break_minutes: brk.value, note: note.value };
      const r = entry ? await api('PUT', `/api/time/${entry.id}`, body) : await api('POST', '/api/time', body);
      if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
      box.replaceChildren(); toast('Horas guardadas'); if (done) done();
    });
    box.replaceChildren(form);
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ---------------- Ponto (entrada/saída) ----------------
  async function clockCard(onChange, kmBox) {
    const card = el('div', { class: 'card clock-card' });
    let kmBtn;
    async function draw() {
      const { ok, data } = await api('GET', '/api/time/clock');
      if (!ok) { card.replaceChildren(errorBox(data.message)); return; }
      if (!data.linked) { card.replaceChildren(el('p', { class: 'muted' }, 'A sua conta não está ligada a uma ficha de pessoa — não pode registar ponto.')); return; }
      if (data.open) {
        const since = (new Date(data.now) - new Date(data.open.start_at)) / 60000;
        const brk = inp('number', 0, { min: '0', max: '600', step: '5' });
        const out = el('button', { class: 'btn danger' }, '■ Registar saída');
        out.addEventListener('click', async () => {
          out.disabled = true;
          const r = await api('POST', '/api/time/clock', { action: 'out', break_minutes: brk.value });
          toast(r.ok ? 'Saída registada' : r.data.message); draw(); if (onChange) onChange();
        });
        kmBtn = el('button', { class: 'ghost', onclick: () => { if (kmBox) kmForm(kmBox, null); else location.hash = '#/quilometros'; } }, '🚐 Km da viatura');
        card.replaceChildren(el('div', { class: 'clock-state on' }, el('span', { class: 'dot' }), el('strong', {}, 'A trabalhar'), el('span', { class: 'muted' }, ` desde ${fmtT(data.open.start_at)} (${fmtD(data.open.start_at)}) · ${hm(since)}`)),
          el('div', { class: 'toolbar' }, el('label', { class: 'muted' }, 'Pausas (min)'), brk, out, kmBtn));
      } else {
        const go = el('button', { class: 'btn' }, '▶ Registar entrada');
        go.addEventListener('click', async () => {
          go.disabled = true;
          const r = await api('POST', '/api/time/clock', { action: 'in' });
          toast(r.ok ? 'Entrada registada' : r.data.message); draw(); if (onChange) onChange();
        });
        kmBtn = el('button', { class: 'ghost', onclick: () => { if (kmBox) kmForm(kmBox, null); else location.hash = '#/quilometros'; } }, '🚐 Km da viatura');
        card.replaceChildren(el('div', { class: 'clock-state' }, el('span', { class: 'dot' }), el('strong', {}, 'Fora de serviço'), el('span', { class: 'muted' }, data.todayMinutes ? ` · hoje: ${hm(data.todayMinutes)}` : '')), el('div', { class: 'toolbar' }, go, kmBtn));
      }
    }
    draw();
    return card;
  }

  // ---------------- Página: Horas ----------------
  async function hoursView() {
    const addBtn = el('button', { class: 'btn' }, '+ Registar horas');
    setTitle('Livro de ponto & horas', [addBtn]);
    let tab = 'mine';
    let from = `${today().slice(0, 7)}-01`; let to = today();
    const formBox = el('div'); const box = el('div');
    const clock = await clockCard(() => load(), formBox);
    const items = [['mine', 'Os meus registos'], ['banco', 'Banco de horas']];
    if (isMgr()) items.splice(1, 0, ['pending', 'Por aprovar'], ['team', 'Equipa']);
    const bar = tabsBar(items, tab, (v) => { tab = v; load(); });
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    view.append(clock, formBox, bar, period, box);
    addBtn.addEventListener('click', () => timeForm(formBox, null, load));

    function entryRow(t, data, selectable, chk) {
      const mine = t.person_id === data.myPersonId;
      const canEdit = !t.invoice_id && (isMgr() || (mine && t.status === 'registado'));
      const acts = el('div', { class: 'my-actions' }, pill(STATUS_T, t.status));
      if (t.invoice_id) acts.append(el('span', { class: 'pill accent' }, 'Faturado'));
      if (!t.end_at) acts.append(el('span', { class: 'pill warn' }, 'Em curso'));
      if (canEdit && t.end_at) {
        acts.append(el('button', { class: 'link-btn', onclick: () => timeForm(formBox, t, load) }, 'Editar'),
          el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Apagar este registo?')) return; const r = await api('DELETE', `/api/time/${t.id}`); toast(r.ok ? 'Apagado' : r.data.message); load(); } }, 'Apagar'));
      }
      const planned = t.planned_start ? ` · planeado ${fmtT(t.planned_start)}–${fmtT(t.planned_end)}` : '';
      return el('div', { class: 'my-svc' + (t.status === 'rejeitado' ? ' declined' : '') },
        selectable ? el('label', { class: 'pick-chk' }, chk) : '',
        el('div', { class: 'my-date' }, el('strong', {}, t.start_at.slice(8, 10)), el('span', {}, `${t.start_at.slice(5, 7)}/${t.start_at.slice(2, 4)}`)),
        el('div', { class: 'grow' },
          tab !== 'mine' ? el('strong', {}, t.person + ' ') : '',
          el('strong', {}, t.end_at ? hm(t.minutes) : '…'), el('span', { class: 'muted' }, ` · ${fmtT(t.start_at)}–${t.end_at ? fmtT(t.end_at) : '…'}${t.break_minutes ? ` · pausa ${t.break_minutes} min` : ''} · ${KIND_T[t.kind]}`),
          t.event_code ? el('div', {}, el('a', { href: `#/eventos/${t.event_id}` }, `${t.event_code} · ${t.event_title}`), el('span', { class: 'muted' }, planned)) : '',
          t.note ? el('div', { class: 'muted' }, `“${t.note}”`) : '',
          t.decision_note ? el('div', { class: 'muted' }, `${t.decided_by || ''}: “${t.decision_note}”`) : ''),
        acts);
    }

    async function loadEntries() {
      period.hidden = tab === 'pending';
      const { ok, data } = await api('GET', `/api/time?scope=${tab}&from=${from}&to=${to}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      const done = data.entries.filter((t) => t.end_at);
      const sum = (st) => done.filter((t) => st.includes(t.status)).reduce((s, t) => s + t.minutes, 0);
      const head = el('div', { class: 'toolbar' },
        el('div', { class: 'grow sum-line' },
          el('span', {}, 'Total: ', el('strong', {}, hm(sum(['registado', 'aprovado'])))),
          el('span', { class: 'muted' }, ` · aprovado ${hm(sum(['aprovado']))} · por aprovar ${hm(sum(['registado']))}`)),
        tab !== 'pending' ? csvLink('horas', from, to, tab === 'mine' ? '&scope=mine' : '') : '');
      if (tab === 'pending' && data.entries.length) {
        const checks = new Map();
        const all = el('input', { type: 'checkbox' });
        all.addEventListener('change', () => checks.forEach((c) => { c.checked = all.checked; }));
        const decide = async (approve) => {
          const ids = [...checks].filter(([, c]) => c.checked).map(([id]) => id);
          if (!ids.length) { toast('Seleccione registos'); return; }
          let note = '';
          if (!approve) { note = window.prompt('Motivo (enviado à pessoa):'); if (note === null) return; }
          const r = await api('POST', '/api/time/decide', { ids, approve, note });
          toast(r.ok ? `${r.data.count} registo(s) ${approve ? 'aprovado(s)' : 'recusado(s)'}` : r.data.message); load();
        };
        const rows = data.entries.map((t) => {
          const c = el('input', { type: 'checkbox' }); checks.set(t.id, c);
          return entryRow(t, data, true, c);
        });
        box.replaceChildren(el('div', { class: 'card' },
          el('div', { class: 'toolbar' }, el('label', { class: 'check grow' }, all, ` Seleccionar todos (${data.entries.length})`),
            el('button', { class: 'btn', onclick: () => decide(true) }, '✔ Aprovar seleccionados'), el('button', { class: 'ghost', onclick: () => decide(false) }, 'Recusar')),
          el('p', { class: 'muted' }, 'Não pode aprovar as suas próprias horas (excepto Admin).'), ...rows));
        return;
      }
      box.replaceChildren(el('div', { class: 'card' }, head,
        data.entries.length ? el('div', {}, ...data.entries.map((t) => entryRow(t, data))) : el('p', { class: 'muted' }, tab === 'pending' ? 'Nada por aprovar. 👍' : 'Sem registos neste período.')));
    }

    async function loadBank() {
      period.hidden = true;
      const monthSel = inp('month', (box.dataset.month || today().slice(0, 7)));
      const { ok, data } = await api('GET', `/api/time/summary?month=${monthSel.value}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      monthSel.addEventListener('change', () => { box.dataset.month = monthSel.value; loadBank(); });
      const rows = data.people;
      const tbody = el('tbody', {}, ...rows.map((p) => el('tr', {},
        el('td', {}, p.name, el('span', { class: 'muted' }, ` · ${p.type}`)),
        el('td', {}, hm(p.planned)), el('td', {}, hm(p.worked)), el('td', {}, hm(p.approved)),
        el('td', {}, p.pending ? el('span', { class: 'pill warn' }, String(p.pending)) : '0'),
        el('td', {}, p.expected === null ? el('span', { class: 'muted' }, '—') : `${hm(p.expected)} (${p.workdays} d.)`),
        el('td', {}, p.balance === null ? '' : el('strong', { class: p.balance < 0 ? 'neg' : 'pos' }, (p.balance > 0 ? '+' : '') + hm(p.balance))))));
      const exportCsv = () => {
        const lines = [['Pessoa', 'Tipo', 'Planeado (h)', 'Registado (h)', 'Aprovado (h)', 'Esperado (h)', 'Saldo (h)']]
          .concat(rows.map((p) => [p.name, p.type, p.planned / 60, p.worked / 60, p.approved / 60, p.expected === null ? '' : p.expected / 60, p.balance === null ? '' : p.balance / 60]
            .map((v) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : `"${String(v).replace(/"/g, '""')}"`))));
        const blob = new Blob(['﻿' + lines.map((l) => l.join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `banco-horas_${data.month}.csv` }); document.body.append(a); a.click(); a.remove();
      };
      box.replaceChildren(el('div', { class: 'card' },
        el('div', { class: 'toolbar' }, el('h2', { class: 'grow' }, 'Banco de horas'), monthSel, el('button', { class: 'ghost', onclick: exportCsv }, '⬇ Excel (CSV)'), printBtn()),
        el('p', { class: 'muted' }, 'Esperado = horas semanais contratadas ÷ 5 × dias úteis do mês (sem fins de semana e sem ausências aprovadas). Saldo = registado − esperado. Defina as horas semanais na ficha da pessoa.'),
        rows.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['Pessoa', 'Planeado', 'Registado', 'Aprovado', 'Por aprovar', 'Esperado', 'Saldo'].map((h) => el('th', {}, h)))), tbody))
          : el('p', { class: 'muted' }, 'Sem dados.')));
    }

    function load() { return tab === 'banco' ? loadBank() : loadEntries(); }
    load();
  }

  // ---------------- Página: Despesas ----------------
  async function expensesView() {
    const addBtn = el('button', { class: 'btn' }, '+ Nova despesa');
    setTitle('Despesas', [addBtn]);
    let tab = 'mine'; let from = addDays(today(), -90); let to = today();
    let CATS = [];
    const formBox = el('div'); const box = el('div');
    const items = [['mine', 'As minhas']];
    if (isMgr()) items.push(['pending', 'Por aprovar'], ['team', 'Equipa']);
    const bar = tabsBar(items, tab, (v) => { tab = v; load(); });
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    view.append(formBox, bar, period, box);
    const catLabel = (c) => (CATS.find(([k]) => k === c) || [, c])[1];

    async function expenseForm(x) {
      const services = await myServiceOptions();
      const evMap = new Map(services.map((s) => [s.event_id, `${s.code} · ${s.event_title}`]));
      if (x && x.event_id && !evMap.has(x.event_id)) evMap.set(x.event_id, `${x.event_code} · ${x.event_title}`);
      const f = {
        spent_on: inp('date', x ? x.spent_on : today()),
        category: sel(CATS, x ? x.category : 'combustivel'),
        km: inp('number', x && x.km !== null ? x.km : '', { min: '0', step: '0.1', placeholder: 'Só para quilómetros' }),
        amount: inp('number', x ? x.amount : '', { min: '0', step: '0.01', placeholder: '0,00' }),
        event_id: sel([...evMap], x ? x.event_id : '', '— nenhum —'),
        description: inp('text', x ? x.description : '', { maxlength: '300', placeholder: 'Ex.: gasóleo carrinha Lisboa → Porto' }),
      };
      let fileId = x ? x.file_id : null;
      const fileInfo = el('span', { class: 'muted' }, x && x.file_name ? `📎 ${x.file_name}` : 'Sem recibo');
      const fileIn = el('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png,.webp,.heic' });
      fileIn.addEventListener('change', async () => {
        const file = fileIn.files[0]; if (!file) return;
        fileInfo.textContent = 'A carregar…';
        const r = await AV.upload(`/api/files?scope=expense&name=${encodeURIComponent(file.name)}`, file, (p) => { fileInfo.textContent = `A carregar… ${p}%`; });
        if (!r.ok) { fileInfo.textContent = r.data.message; return; }
        fileId = r.data.id; fileInfo.textContent = `📎 ${file.name}`;
      });
      const kmHint = el('span', { class: 'muted' });
      const sync = () => { f.km.parentElement.hidden = f.category.value !== 'km'; kmHint.textContent = f.category.value === 'km' ? 'Deixe o valor vazio para calcular pelos km × valor/km da sua ficha.' : ''; };
      f.category.addEventListener('change', sync);
      const msg = el('div', { class: 'msg error', hidden: '' });
      const form = el('form', { class: 'card form inline-form', novalidate: '' },
        el('h3', {}, x ? 'Editar despesa' : 'Nova despesa'),
        el('div', { class: 'grid2' }, field('Data', f.spent_on), field('Categoria', f.category), field('Quilómetros', f.km), field('Valor (€)', f.amount),
          field('Evento', f.event_id), field('Descrição', f.description), field('Recibo / fatura (foto ou PDF)', el('div', {}, fileIn, ' ', fileInfo), true)),
        kmHint, msg,
        el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Guardar'), el('button', { type: 'button', class: 'ghost', onclick: () => formBox.replaceChildren() }, 'Cancelar')));
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const body = { spent_on: f.spent_on.value, category: f.category.value, km: f.km.value, amount: f.amount.value, event_id: f.event_id.value || null, description: f.description.value, file_id: fileId };
        const r = x ? await api('PUT', `/api/expenses/${x.id}`, body) : await api('POST', '/api/expenses', body);
        if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
        formBox.replaceChildren(); toast('Despesa guardada'); load();
      });
      formBox.replaceChildren(form); sync();
    }
    addBtn.addEventListener('click', () => expenseForm(null));

    async function load() {
      period.hidden = tab === 'pending';
      const { ok, data } = await api('GET', `/api/expenses?scope=${tab}&from=${from}&to=${to}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      CATS = data.categories;
      const total = data.expenses.filter((x) => x.status !== 'rejeitada').reduce((s, x) => s + x.amount, 0);
      const rows = data.expenses.map((x) => {
        const mine = x.person_id === data.myPersonId;
        const acts = el('div', { class: 'my-actions' }, pill(STATUS_X, x.status));
        if (x.invoice_id) acts.append(el('span', { class: 'pill accent' }, 'Faturada'));
        if (data.canManage && x.status === 'pendente' && !mine) {
          acts.append(el('button', { class: 'btn', onclick: async () => { const r = await api('POST', `/api/expenses/${x.id}/decide`, { approve: true }); toast(r.ok ? 'Aprovada' : r.data.message); load(); } }, 'Aprovar'),
            el('button', { class: 'ghost', onclick: async () => { const note = window.prompt('Motivo (enviado à pessoa):'); if (note === null) return; const r = await api('POST', `/api/expenses/${x.id}/decide`, { approve: false, note }); toast(r.ok ? 'Recusada' : r.data.message); load(); } }, 'Recusar'));
        }
        if (data.canPay && x.status === 'aprovada' && !x.invoice_id) {
          acts.append(el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Marcar como reembolsada/paga?')) return; const r = await api('POST', `/api/expenses/${x.id}/paid`); toast(r.ok ? 'Marcada como paga' : r.data.message); load(); } }, 'Marcar paga'));
        }
        if (!x.invoice_id && (data.canManage || (mine && x.status === 'pendente'))) {
          acts.append(el('button', { class: 'link-btn', onclick: () => expenseForm(x) }, 'Editar'),
            el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Apagar esta despesa?')) return; const r = await api('DELETE', `/api/expenses/${x.id}`); toast(r.ok ? 'Apagada' : r.data.message); load(); } }, 'Apagar'));
        }
        return el('div', { class: 'my-svc' + (x.status === 'rejeitada' ? ' declined' : '') },
          el('div', { class: 'my-date' }, el('strong', {}, x.spent_on.slice(8, 10)), el('span', {}, `${x.spent_on.slice(5, 7)}/${x.spent_on.slice(2, 4)}`)),
          el('div', { class: 'grow' },
            tab !== 'mine' ? el('strong', {}, x.person + ' ') : '',
            el('strong', {}, eur(x.amount)), el('span', { class: 'muted' }, ` · ${catLabel(x.category)}${x.km ? ` · ${num(x.km)} km` : ''}`),
            x.description ? el('div', {}, x.description) : '',
            x.event_code ? el('div', {}, el('a', { href: `#/eventos/${x.event_id}` }, `${x.event_code} · ${x.event_title}`)) : '',
            x.file_id ? el('div', {}, el('a', { href: `/api/files/${x.file_id}`, target: '_blank', rel: 'noopener' }, `📎 ${x.file_name || 'Recibo'}`)) : el('div', { class: 'muted' }, 'Sem recibo'),
            x.decision_note ? el('div', { class: 'muted' }, `${x.decided_by || ''}: “${x.decision_note}”`) : ''),
          acts);
      });
      box.replaceChildren(el('div', { class: 'card' },
        el('div', { class: 'toolbar' }, el('div', { class: 'grow sum-line' }, 'Total: ', el('strong', {}, eur(total)), el('span', { class: 'muted' }, ` · ${data.expenses.length} despesa(s)`)),
          tab !== 'pending' ? csvLink('despesas', from, to, tab === 'mine' ? '&scope=mine' : '') : ''),
        rows.length ? el('div', {}, ...rows) : el('p', { class: 'muted' }, tab === 'pending' ? 'Nada por aprovar. 👍' : 'Sem despesas neste período.')));
    }
    load();
  }

  // ---------------- Página: Faturação ----------------
  async function billingView() {
    setTitle(isFin() ? 'Faturação de freelancers' : 'Os meus pagamentos');
    const d = today();
    let from = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);
    let to = addDays(`${d.slice(0, 7)}-01`, -1);
    let tab = isFin() ? 'preview' : 'list';
    const box = el('div');
    const items = isFin() ? [['preview', 'Por faturar'], ['list', 'Documentos']] : [];
    const bar = items.length ? tabsBar(items, tab, (v) => { tab = v; load(); }) : '';
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    view.append(bar, period, box);

    async function loadPreview() {
      const { ok, data } = await api('GET', `/api/billing/preview?from=${from}&to=${to}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      const rows = data.people.map((p) => {
        const go = el('button', { class: 'btn' }, 'Criar documento');
        go.addEventListener('click', async () => {
          if (!window.confirm(`Criar documento de faturação para ${p.name}: ${eur(p.total)}?\nAs horas e despesas incluídas ficam bloqueadas.`)) return;
          go.disabled = true;
          const r = await api('POST', '/api/billing/invoices', { person_id: p.id, from, to });
          if (!r.ok) { toast(r.data.message); go.disabled = false; return; }
          toast(`Criado ${r.data.code}`); location.hash = `#/faturacao/${r.data.id}`;
        });
        return el('tr', {},
          el('td', {}, el('strong', {}, p.name), p.company_name ? el('div', { class: 'muted' }, p.company_name) : ''),
          el('td', {}, p.rate_type === 'dia' ? `${num(p.days)} dia(s) × ${eur(p.daily_rate)}` : `${num(p.hours, 2)} h × ${eur(p.hourly_rate)}`,
            p.missingRate ? el('div', {}, el('span', { class: 'pill off' }, 'Sem valor definido na ficha')) : ''),
          el('td', {}, eur(p.amount_work)), el('td', {}, eur(p.amount_expenses)), el('td', {}, el('strong', {}, eur(p.total))), el('td', {}, go));
      });
      box.replaceChildren(el('div', { class: 'card' },
        el('h2', {}, 'Horas e despesas aprovadas por faturar'),
        data.pendingEntries ? el('p', {}, el('a', { href: '#/horas', class: 'pill warn' }, `${data.pendingEntries} registo(s) de horas de freelancers ainda por aprovar neste período (não entram)`)) : '',
        rows.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['Pessoa', 'Base', 'Trabalho', 'Despesas', 'Total', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...rows)))
          : el('p', { class: 'muted' }, 'Nada por faturar neste período.'),
        el('p', { class: 'muted' }, 'Só entram horas aprovadas e despesas aprovadas de freelancers e prestadores. O valor/hora ou valor/dia vem da ficha da pessoa.')));
    }

    async function loadList() {
      const { ok, data } = await api('GET', `/api/billing/invoices?from=${from}&to=${to}${isFin() ? '' : '&scope=mine'}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      const tbody = el('tbody', {}, ...data.invoices.map((i) => {
        const tr = el('tr', {},
          el('td', {}, el('strong', {}, i.code), i.external_number ? el('div', { class: 'muted' }, i.external_number) : ''),
          el('td', {}, i.person), el('td', {}, `${fmtD(i.period_from)} – ${fmtD(i.period_to)}`),
          el('td', {}, el('strong', {}, eur(i.total))), el('td', {}, pill(STATUS_I, i.status), i.paid_at ? el('div', { class: 'muted' }, fmtD(i.paid_at)) : ''));
        tr.addEventListener('click', () => { location.hash = `#/faturacao/${i.id}`; });
        return tr;
      }));
      box.replaceChildren(el('div', { class: 'card' },
        el('div', { class: 'toolbar' }, el('div', { class: 'grow sum-line' }, 'Por pagar: ', el('strong', {}, eur(data.totals.porPagar)), el('span', { class: 'muted' }, ` · pago: ${eur(data.totals.pago)}`)),
          isFin() ? csvLink('faturacao', from, to) : ''),
        data.invoices.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data' },
          el('thead', {}, el('tr', {}, ...['Documento', 'Pessoa', 'Período', 'Total', 'Estado'].map((h) => el('th', {}, h)))), tbody))
          : el('p', { class: 'muted' }, 'Sem documentos neste período.')));
    }
    function load() { return tab === 'preview' ? loadPreview() : loadList(); }
    load();
  }

  async function invoiceView(id) {
    const { ok, data } = await api('GET', `/api/billing/invoices/${id}`);
    if (!ok) { setTitle('Faturação'); view.append(errorBox(data.message)); return; }
    const { invoice: inv, person: p } = data;
    const catLabel = (c) => (data.categories.find(([k]) => k === c) || [, c])[1];
    const actions = [el('a', { class: 'ghost', href: '#/faturacao' }, '‹ Voltar'), printBtn()];
    setTitle(`${inv.code}`, actions);
    const manage = el('div', { class: 'card no-print' });
    if (data.canManage) {
      const status = sel([['rascunho', 'Rascunho'], ['emitida', 'Emitida (enviada/aceite)'], ['paga', 'Paga'], ['anulada', 'Anulada']], inv.status);
      const ext = inp('text', inv.external_number || '', { maxlength: '60', placeholder: 'N.º da fatura/recibo verde do freelancer' });
      const paid = inp('date', inv.paid_at || today());
      const notes = el('textarea', { maxlength: '2000' }); notes.value = inv.notes || '';
      let fileId = inv.file_id;
      const fileInfo = el('span', { class: 'muted' }, inv.file_name ? `📎 ${inv.file_name}` : 'Sem ficheiro');
      const fileIn = el('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png' });
      fileIn.addEventListener('change', async () => {
        const file = fileIn.files[0]; if (!file) return;
        fileInfo.textContent = 'A carregar…';
        const r = await AV.upload(`/api/files?scope=invoice&name=${encodeURIComponent(file.name)}`, file);
        if (!r.ok) { fileInfo.textContent = r.data.message; return; }
        fileId = r.data.id; fileInfo.textContent = `📎 ${file.name}`;
      });
      const syncPaid = () => { paid.parentElement.hidden = status.value !== 'paga'; };
      status.addEventListener('change', syncPaid);
      const msg = el('div', { class: 'msg error', hidden: '' });
      const save = el('button', { class: 'btn' }, 'Guardar');
      save.addEventListener('click', async () => {
        if (status.value === 'anulada' && inv.status !== 'anulada' && !window.confirm('Anular? As horas e despesas voltam a ficar por faturar.')) return;
        const r = await api('PUT', `/api/billing/invoices/${id}`, { status: status.value, external_number: ext.value, paid_at: paid.value, notes: notes.value, file_id: fileId });
        if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
        toast('Guardado'); ctx.route();
      });
      const del = inv.status === 'rascunho' ? el('button', { class: 'danger-btn', onclick: async () => {
        if (!window.confirm('Apagar este rascunho?')) return;
        const r = await api('DELETE', `/api/billing/invoices/${id}`); if (r.ok) { toast('Apagado'); location.hash = '#/faturacao'; } else toast(r.data.message);
      } }, 'Apagar rascunho') : '';
      manage.append(el('h2', {}, 'Gestão'),
        el('div', { class: 'grid2' }, field('Estado', status), field('Pago em', paid), field('N.º fatura/recibo', ext), field('Fatura/recibo (ficheiro)', el('div', {}, fileIn, ' ', fileInfo)), field('Notas', notes, true)),
        msg, el('div', { class: 'form-actions' }, save, el('span', { class: 'spacer' }), del));
      syncPaid();
    } else if (inv.file_id) {
      manage.append(el('a', { href: `/api/files/${inv.file_id}`, target: '_blank', rel: 'noopener' }, `📎 ${inv.file_name || 'Documento'}`));
    } else manage.hidden = true;

    const doc = el('div', { class: 'card invoice-doc' },
      el('div', { class: 'inv-head' },
        el('div', {}, el('h2', {}, 'Resumo de serviços prestados'), el('div', { class: 'muted' }, `${data.company.name} · ${inv.code}`)),
        el('div', { class: 'inv-status' }, pill(STATUS_I, inv.status), inv.external_number ? el('div', { class: 'muted' }, `Doc. n.º ${inv.external_number}`) : '')),
      el('div', { class: 'grid2 inv-parties' },
        el('div', {}, el('small', { class: 'muted' }, 'Prestador'), el('div', {}, el('strong', {}, p.name)), p.company ? el('div', {}, p.company) : '',
          p.nif ? el('div', {}, `NIF ${p.nif}`) : '', p.address ? el('div', {}, p.address) : '', p.email ? el('div', {}, p.email) : '', p.iban ? el('div', {}, `IBAN ${p.iban}`) : ''),
        el('div', {}, el('small', { class: 'muted' }, 'Período'), el('div', {}, el('strong', {}, `${fmtD(inv.period_from)} a ${fmtD(inv.period_to)}`)),
          el('div', {}, inv.rate_type === 'dia' ? `${num(inv.days)} dia(s) × ${eur(inv.daily_rate)}` : `${num(inv.hours, 2)} h × ${eur(inv.hourly_rate)}`),
          inv.paid_at ? el('div', {}, `Pago em ${fmtD(inv.paid_at)}`) : '')),
      el('h3', {}, 'Horas'),
      data.entries.length ? el('table', { class: 'data static' },
        el('thead', {}, el('tr', {}, ...['Data', 'Horário', 'Pausa', 'Horas', 'Evento'].map((h) => el('th', {}, h)))),
        el('tbody', {}, ...data.entries.map((e) => el('tr', {}, el('td', {}, fmtD(e.start_at)), el('td', {}, `${fmtT(e.start_at)}–${fmtT(e.end_at)}`),
          el('td', {}, e.break_minutes ? `${e.break_minutes} min` : ''), el('td', {}, hm(e.minutes)), el('td', {}, e.event_code ? `${e.event_code} · ${e.event_title}` : (e.note || '')))))) : el('p', { class: 'muted' }, 'Sem horas.'),
      data.expenses.length ? el('h3', {}, 'Despesas') : '',
      data.expenses.length ? el('table', { class: 'data static' },
        el('thead', {}, el('tr', {}, ...['Data', 'Categoria', 'Descrição', 'Valor'].map((h) => el('th', {}, h)))),
        el('tbody', {}, ...data.expenses.map((x) => el('tr', {}, el('td', {}, fmtD(x.spent_on)), el('td', {}, catLabel(x.category) + (x.km ? ` (${num(x.km)} km)` : '')),
          el('td', {}, [x.event_code, x.description].filter(Boolean).join(' · ')), el('td', {}, eur(x.amount)))))) : '',
      el('div', { class: 'inv-totals' },
        el('div', {}, el('span', {}, 'Trabalho'), el('span', {}, eur(inv.amount_work))),
        el('div', {}, el('span', {}, 'Despesas'), el('span', {}, eur(inv.amount_expenses))),
        el('div', { class: 'grand' }, el('span', {}, 'Total'), el('span', {}, eur(inv.total)))),
      el('p', { class: 'muted small' }, 'Documento interno de apuramento. A fatura/recibo legal é emitida pelo prestador (ex.: Portal das Finanças). Valores sem IVA/retenção, salvo indicação.'),
      inv.notes ? el('p', {}, inv.notes) : '');
    view.append(manage, doc);
  }

  // ---------------- Quilómetros (folha diária das viaturas) ----------------
  async function kmForm(box, k, done) {
    const { ok, data } = await api('GET', '/api/km/vehicles');
    if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
    if (!data.vehicles.length) { box.replaceChildren(errorBox('Não há viaturas registadas em Dados base › Viaturas.')); return; }
    const services = await myServiceOptions();
    const evMap = new Map(services.map((s) => [s.event_id, `${s.code} · ${s.event_title}`]));
    if (k && k.event_id && !evMap.has(k.event_id)) evMap.set(k.event_id, `${k.event_code} · ${k.event_title}`);
    const vlabel = (v) => `${v.name}${v.plate ? ' · ' + v.plate : ''}`;
    const vehicle = sel(data.vehicles.map((v) => [v.id, vlabel(v)]), k ? k.vehicle_id : (localStorage.getItem('av_last_vehicle') || ''), '— escolha a viatura —');
    const date = inp('date', k ? k.log_date : data.today, { max: data.today });
    const kmEnd = inp('number', k ? k.odometer_end : '', { min: '0', step: '1', inputmode: 'numeric', placeholder: 'Ex.: 154 320' });
    const kmStart = inp('number', k && k.odometer_start !== null ? k.odometer_start : '', { min: '0', step: '1', inputmode: 'numeric', placeholder: 'Opcional' });
    const dept = sel(data.departments.map((d) => [d.id, d.name]), k ? k.department_id : (data.myDepartments[0] || ''), '— o meu —');
    const event = sel([...evMap], k ? k.event_id : '', '— nenhum —');
    const note = inp('text', k ? k.note : '', { maxlength: '300', placeholder: 'Ex.: Lisboa → Porto → Lisboa' });
    const last = el('div', { class: 'muted' });
    const dist = el('strong');
    const calc = () => {
      const v = data.vehicles.find((x) => String(x.id) === vehicle.value);
      last.textContent = v && v.last_km !== null ? `Última leitura: ${Number(v.last_km).toLocaleString('pt-PT')} km (${fmtD(v.last_date)})` : (v ? 'Primeira leitura desta viatura — indique também os km de início para contar a distância.' : '');
      const base = kmStart.value !== '' ? Number(kmStart.value) : (v && v.last_km !== null && !k ? Number(v.last_km) : null);
      const d = kmEnd.value !== '' && base !== null ? Number(kmEnd.value) - base : null;
      dist.textContent = d === null ? '—' : `${d.toLocaleString('pt-PT')} km`;
      dist.className = d !== null && d < 0 ? 'neg' : '';
    };
    for (const x of [vehicle, kmEnd, kmStart]) x.addEventListener('input', calc);
    calc();
    const msg = el('div', { class: 'msg error', hidden: '' });
    const form = el('form', { class: 'card form inline-form', novalidate: '' },
      el('h3', {}, k ? 'Editar quilómetros' : '🚐 Registar quilómetros do dia'),
      el('div', { class: 'grid2' }, field('Viatura', vehicle, true), field('Data', date), field('Km no fim do dia (conta-quilómetros)', kmEnd),
        field('Km no início (opcional)', kmStart), field('Departamento', dept), field('Evento', event), field('Nota', note)),
      last, el('p', {}, 'Km feitos: ', dist), msg,
      el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Guardar'), el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = { vehicle_id: vehicle.value, log_date: date.value, odometer_end: kmEnd.value, odometer_start: kmStart.value, department_id: dept.value || null, event_id: event.value || null, note: note.value };
      const r = k ? await api('PUT', `/api/km/${k.id}`, body) : await api('POST', '/api/km', body);
      if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
      try { localStorage.setItem('av_last_vehicle', vehicle.value); } catch { /* sem armazenamento */ }
      box.replaceChildren(); toast(r.data.distance !== undefined && r.data.distance !== null ? `Registado: ${r.data.distance} km` : 'Registado'); if (done) done();
    });
    box.replaceChildren(form);
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function kmView() {
    const addBtn = el('button', { class: 'btn' }, '+ Registar km');
    setTitle('Quilómetros', [addBtn]);
    let from = `${today().slice(0, 7)}-01`; let to = today(); let scope = isMgr() ? 'all' : 'mine';
    const formBox = el('div'); const box = el('div');
    const bar = isMgr() ? tabsBar([['all', 'Todas as viaturas'], ['mine', 'Os meus']], scope, (v) => { scope = v; load(); }) : '';
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    view.append(formBox, bar, period, box);
    addBtn.addEventListener('click', () => kmForm(formBox, null, load));
    async function load() {
      const { ok, data } = await api('GET', `/api/km?from=${from}&to=${to}&scope=${scope}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      const rows = data.logs.map((k) => {
        const canEdit = data.canManage || k.person_id === data.myPersonId;
        return el('div', { class: 'my-svc' },
          el('div', { class: 'my-date' }, el('strong', {}, k.log_date.slice(8, 10)), el('span', {}, `${k.log_date.slice(5, 7)}/${k.log_date.slice(2, 4)}`)),
          el('div', { class: 'grow' },
            el('strong', {}, k.distance !== null ? `${Number(k.distance).toLocaleString('pt-PT')} km` : '— km'), el('span', { class: 'muted' }, ` · ${k.vehicle}${k.plate ? ' · ' + k.plate : ''}`),
            el('div', {}, `${k.person}${k.department ? ' · ' + k.department : ''}`, el('span', { class: 'muted' }, ` · conta-km ${k.odometer_start !== null ? Number(k.odometer_start).toLocaleString('pt-PT') + ' → ' : ''}${Number(k.odometer_end).toLocaleString('pt-PT')}`)),
            k.event_code ? el('div', {}, el('a', { href: `#/eventos/${k.event_id}` }, `${k.event_code} · ${k.event_title}`)) : '',
            k.note ? el('div', { class: 'muted' }, k.note) : ''),
          canEdit ? el('div', { class: 'my-actions' },
            el('button', { class: 'link-btn', onclick: () => kmForm(formBox, k, load) }, 'Editar'),
            el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Apagar este registo?')) return; const r = await api('DELETE', `/api/km/${k.id}`); toast(r.ok ? 'Apagado' : r.data.message); load(); } }, 'Apagar')) : '');
      });
      box.replaceChildren(el('div', { class: 'card' },
        el('div', { class: 'toolbar' }, el('div', { class: 'grow sum-line' }, 'Total: ', el('strong', {}, `${Number(data.total).toLocaleString('pt-PT')} km`), el('span', { class: 'muted' }, ` · ${data.logs.length} registo(s)`)),
          csvLink('quilometros', from, to, scope === 'mine' ? '&scope=mine' : '')),
        rows.length ? el('div', {}, ...rows) : el('p', { class: 'muted' }, 'Sem registos neste período.')));
    }
    load();
  }

  // ---------------- Página: Estatísticas ----------------
  function bars(rows, { valueFmt = (v) => num(v), labelFmt = (k) => k } = {}) {
    if (!rows.length) return el('p', { class: 'muted' }, 'Sem dados.');
    const max = Math.max(...rows.map((r) => r.n), 1);
    return el('div', { class: 'hbars' }, ...rows.map((r) => {
      const fill = el('span', { class: 'fill' }); fill.style.setProperty('--w', `${(r.n / max) * 100}%`);
      return el('div', { class: 'hbar' }, el('span', { class: 'k', title: labelFmt(r.k) }, labelFmt(r.k)), el('span', { class: 'track' }, fill), el('span', { class: 'v' }, valueFmt(r.n)));
    }));
  }
  function columns(rows) {
    if (!rows.length) return el('p', { class: 'muted' }, 'Sem dados.');
    const max = Math.max(...rows.map((r) => r.n), 1);
    const M = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    return el('div', { class: 'vbars' }, ...rows.map((r) => {
      const fill = el('span', { class: 'fill' }); fill.style.setProperty('--h', `${(r.n / max) * 100}%`);
      return el('div', { class: 'vbar', title: `${r.k}: ${r.n}` }, el('span', { class: 'v' }, num(r.n)), el('span', { class: 'track' }, fill), el('span', { class: 'k' }, `${M[+r.k.slice(5, 7) - 1]} ${r.k.slice(2, 4)}`));
    }));
  }
  // Tabela ordenável com exportação para Excel
  function statTable(title, file, rows, cols) {
    const card = el('div', { class: 'card' });
    let sortKey = cols[2] ? cols[2][0] : cols[0][0]; let dir = -1;
    const fmtCell = (k, v) => (typeof v === 'number' ? (k === 'hours' || k === 'approved' ? `${num(v)} h` : k === 'km' ? num(v, 0) : num(v, 1)) : v);
    function draw() {
      const sorted = [...rows].sort((a, b) => (typeof a[sortKey] === 'number' ? (a[sortKey] - b[sortKey]) : String(a[sortKey]).localeCompare(String(b[sortKey]))) * dir);
      const tot = {}; for (const [k] of cols.slice(1)) tot[k] = rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
      const exportCsv = () => {
        const lines = [cols.map(([, h]) => h)].concat(sorted.map((r) => cols.map(([k]) => (typeof r[k] === 'number' ? String(r[k]).replace('.', ',') : `"${String(r[k] ?? '').replace(/"/g, '""')}"`))));
        const blob = new Blob(['\ufeff' + lines.map((l) => l.join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `estatisticas_${file}.csv` }); document.body.append(a); a.click(); a.remove();
      };
      card.replaceChildren(el('div', { class: 'toolbar' }, el('h2', { class: 'grow' }, title), el('button', { class: 'ghost no-print', onclick: exportCsv }, '⬇ Excel (CSV)')),
        rows.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...cols.map(([k, h]) => {
            const th = el('th', { class: 'sortable' + (k === sortKey ? ' sorted' : '') }, h + (k === sortKey ? (dir < 0 ? ' ↓' : ' ↑') : ''));
            th.addEventListener('click', () => { if (sortKey === k) dir = -dir; else { sortKey = k; dir = -1; } draw(); });
            return th;
          }))),
          el('tbody', {}, ...sorted.map((r) => el('tr', {}, ...cols.map(([k]) => el('td', {}, fmtCell(k, r[k])))))),
          el('tfoot', {}, el('tr', {}, el('td', {}, el('strong', {}, 'Total')), ...cols.slice(1).map(([k]) => el('td', {}, el('strong', {}, fmtCell(k, tot[k]))))))))
          : el('p', { class: 'muted' }, 'Sem dados no período.'));
    }
    draw();
    return card;
  }

  async function statsView() {
    setTitle('Estatísticas', [printBtn()]);
    const d = today();
    let from = `${+d.slice(0, 4) - 1}${d.slice(4, 7)}-01`; let to = d;
    const box = el('div');
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    period.append(el('button', { type: 'button', class: 'link-btn', onclick: () => { period.querySelectorAll('input')[0].value = `${d.slice(0, 4)}-01-01`; period.querySelectorAll('input')[1].value = d; from = `${d.slice(0, 4)}-01-01`; to = d; load(); } }, 'Este ano'));
    view.append(period, box);
    const EV_ST = { planeado: 'Planeado', confirmado: 'Confirmado', concluido: 'Concluído', cancelado: 'Cancelado', orcamento: 'Orçamento', rascunho: 'Rascunho' };
    const AS_ST = { solicitado: 'Pedidos sem resposta', marcado: 'Marcados', rejeitado: 'Recusados' };
    const IN_ST = { rascunho: 'Rascunho', emitida: 'Emitida', paga: 'Paga' };
    async function load() {
      const { ok, data } = await api('GET', `/api/stats?from=${from}&to=${to}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      const totalEv = data.byStatus.filter((r) => r.k !== 'cancelado').reduce((s, r) => s + r.n, 0);
      const totalH = data.topPeople.reduce((s, r) => s + r.n, 0);
      const deptH = data.byDept.reduce((s, r) => s + r.n, 0);
      const exp = data.expByCat.reduce((s, r) => s + r.n, 0);
      const billed = data.billing.reduce((s, r) => s + r.n, 0);
      const asTotal = data.assignStats.reduce((s, r) => s + r.n, 0);
      const declined = (data.assignStats.find((r) => r.k === 'rejeitado') || { n: 0 }).n;
      const tile = (n, l) => el('div', { class: 'tile' }, el('span', { class: 'n' }, n), el('span', { class: 'l' }, l));
      const card = (title, body, wide) => el('div', { class: 'card' + (wide ? ' wide' : '') }, el('h2', {}, title), body);
      box.replaceChildren(
        el('div', { class: 'tiles' }, tile(num(totalEv, 0), 'eventos'), tile(`${num(deptH || totalH, 0)} h`, 'horas aprovadas'), tile(eur(exp), 'despesas aprovadas'),
          tile(eur(billed), 'faturação freelancers'), tile(asTotal ? `${Math.round((declined / asTotal) * 100)}%` : '—', 'taxa de recusa')),
        el('div', { class: 'stats-grid' },
          card('Eventos por mês', columns(data.byMonth), true),
          card('Clientes com mais eventos', bars(data.topClients, { valueFmt: (v) => `${num(v, 0)}` })),
          card('Tipos de evento', bars(data.byType, { valueFmt: (v) => num(v, 0) })),
          card('Horas por departamento', bars(data.byDept, { valueFmt: (v) => `${num(v)} h` })),
          card('Quem mais trabalhou (horas aprovadas)', bars(data.topPeople, { valueFmt: (v) => `${num(v)} h` })),
          card('Despesas por categoria', bars(data.expByCat, { valueFmt: eur })),
          card('Estado dos eventos', bars(data.byStatus, { labelFmt: (k) => EV_ST[k] || k, valueFmt: (v) => num(v, 0) })),
          card('Escalas', bars(data.assignStats, { labelFmt: (k) => AS_ST[k] || k, valueFmt: (v) => num(v, 0) })),
          card('Faturação por estado', bars(data.billing, { labelFmt: (k) => IN_ST[k] || k, valueFmt: eur })),
          card('Quilómetros por mês', columns(data.kmByMonth), true),
          card('Quilómetros por viatura', bars(data.kmByVehicle, { valueFmt: (v) => `${num(v, 0)} km` }))),
        statTable('Por pessoa', 'pessoas', data.people,
          [['name', 'Pessoa'], ['days', 'Dias trabalhados'], ['hours', 'Horas'], ['approved', 'Horas aprovadas'], ['events', 'Eventos'], ['event_days', 'Dias de evento'], ['km', 'Km conduzidos']]),
        statTable('Por departamento', 'departamentos', data.departments,
          [['name', 'Departamento'], ['people', 'Pessoas'], ['days', 'Dias com trabalho'], ['person_days', 'Dias-pessoa'], ['hours', 'Horas'], ['events', 'Eventos'], ['event_days', 'Dias de evento'], ['km', 'Km']]),
        el('div', { class: 'toolbar no-print' }, el('span', { class: 'muted grow' }, 'Exportar dados do período:'),
          csvLink('eventos', from, to), csvLink('horas', from, to), csvLink('despesas', from, to), csvLink('quilometros', from, to), csvLink('faturacao', from, to)));
    }
    load();
  }

  // ---------------- Custos de um evento (no ecrã do evento) ----------------
  function costsCard(eventId) {
    const card = el('div', { class: 'card' }, el('h2', {}, 'Custos'), el('p', { class: 'muted' }, 'A calcular…'));
    api('GET', `/api/events/${eventId}/costs`).then(({ ok, data }) => {
      if (!ok) { card.replaceChildren(el('h2', {}, 'Custos'), errorBox(data.message)); return; }
      card.replaceChildren(el('h2', {}, 'Custos'),
        el('div', { class: 'tiles mini' },
          el('div', { class: 'tile' }, el('span', { class: 'n' }, `${num(data.plannedHours)} h`), el('span', { class: 'l' }, `planeadas · ${eur(data.plannedCost)}`)),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, `${num(data.registeredHours)} h`), el('span', { class: 'l' }, `registadas · ${eur(data.labourCost)}`)),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, eur(data.expenses)), el('span', { class: 'l' }, `${data.expenseCount} despesa(s)`)),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, eur(data.labourCost + data.expenses)), el('span', { class: 'l' }, 'custo total registado'))),
        data.people.length ? el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['Pessoa', 'Horas', 'Dias', 'Custo'].map((h) => el('th', {}, h)))),
          el('tbody', {}, ...data.people.map((p) => el('tr', {}, el('td', {}, p.name, p.pending ? el('span', { class: 'pill warn' }, ' por aprovar') : ''), el('td', {}, num(p.hours, 2)), el('td', {}, String(p.days)), el('td', {}, eur(p.cost)))))) : '',
        el('p', { class: 'muted small' }, 'Planeado = duração dos serviços marcados × valor/hora. Registado = horas registadas × valor/hora (ou dias × valor/dia).'));
    });
    return card;
  }

  window.AV_MONEY = { timeForm, clockCard, costsCard, kmForm, hm };
  return [
    [/^horas$/, hoursView],
    [/^despesas$/, expensesView],
    [/^faturacao$/, billingView],
    [/^faturacao\/(\d+)$/, (m) => invoiceView(Number(m[1]))],
    [/^estatisticas$/, statsView],
    [/^quilometros$/, kmView],
  ];
});
