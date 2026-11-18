'use strict';
// AVCREW — Faturas de freelancers: o freelancer envia (com os eventos a que se refere);
// Moderação e Admin vêem tudo no separador "Freelancers" (por evento e por fatura) e marcam o estado.
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, toast, errorBox } = ctx;
  const lvl = () => ctx.state.me.role.level;
  const isFin = () => lvl() >= 60;
  const pad = (n) => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtD = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
  const eur = (n) => `${Number(n || 0).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const ST = { em_analise: ['Em análise', 'warn'], paga: ['Paga', 'on'], recusada: ['Recusada', 'off'], sem_fatura: ['Sem fatura', ''] };
  const pill = (s) => el('span', { class: 'pill ' + ((ST[s] || [])[1] || '') }, (ST[s] || [s])[0]);
  const field = (label, input, wide) => el('div', { class: 'field' + (wide ? ' wide' : '') }, el('label', {}, label), input);
  const inp = (type, value, attrs = {}) => { const i = el('input', { type, ...attrs }); i.value = value ?? ''; return i; };
  const fileLink = (i) => (i.file_id ? (i.file_mime && i.file_mime.startsWith('image/')
    ? el('a', { class: 'exp-photo', href: `/api/files/${i.file_id}`, target: '_blank', rel: 'noopener' }, el('img', { src: `/api/files/${i.file_id}`, alt: 'Fatura', loading: 'lazy' }))
    : el('a', { class: 'exp-photo pdf', href: `/api/files/${i.file_id}`, target: '_blank', rel: 'noopener', title: i.file_name || 'Fatura' }, 'PDF')) : el('div', { class: 'my-date' }, '—'));
  const evChips = (events) => el('div', { class: 'ev-chips' }, ...events.map((e) => el('a', { class: 'chip sm', href: `#/eventos/${e.id}`, title: e.title }, `${e.code} · ${e.title}`)));

  // ---------- Formulário do freelancer ----------
  async function invoiceForm(box, inv, done) {
    const { ok, data } = await api('GET', '/api/finvoices/my-events');
    if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
    const events = data.events;
    const selected = new Set(inv ? inv.events.map((e) => e.id) : []);
    const f = {
      number: inp('text', inv ? inv.number : '', { maxlength: '60', placeholder: 'Ex.: FR 2026/14' }),
      date: inp('date', inv ? inv.issue_date : today(), { max: today() }),
      amount: inp('number', inv ? inv.amount : '', { min: '0', step: '0.01', inputmode: 'decimal', placeholder: '0,00' }),
      notes: inp('text', inv ? inv.notes || '' : '', { maxlength: '500', placeholder: 'Opcional' }),
    };
    let fileId = inv ? inv.file_id : null;
    const status = el('small', { class: 'muted' }, inv && inv.file_id ? `📎 ${inv.file_name || 'Fatura'}` : 'Sem ficheiro');
    const cam = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden-file' });
    const gal = el('input', { type: 'file', accept: 'image/*,.pdf', class: 'hidden-file' });
    async function send(file) {
      if (!file) return;
      status.textContent = 'A preparar…';
      const blob = window.AV_MONEY && window.AV_MONEY.shrinkImage ? await window.AV_MONEY.shrinkImage(file) : file;
      const name = blob !== file ? file.name.replace(/\.[^.]+$/, '') + '.jpg' : file.name;
      const r = await AV.upload(`/api/files?scope=invoice&name=${encodeURIComponent(name || 'fatura.jpg')}`, blob, (p) => { status.textContent = `A enviar… ${p}%`; });
      if (!r.ok) { status.textContent = r.data.message; return; }
      fileId = r.data.id; status.textContent = `✔ ${name}`;
    }
    cam.addEventListener('change', () => send(cam.files[0]));
    gal.addEventListener('change', () => send(gal.files[0]));

    // Escolha dos eventos (a base de dados já sabe onde trabalhou)
    const list = el('div', { class: 'ev-pick' });
    const count = el('strong');
    function drawList() {
      list.replaceChildren(...(events.length ? events.map((e) => {
        const cb = el('input', { type: 'checkbox' }); cb.checked = selected.has(e.id);
        cb.addEventListener('change', () => { if (cb.checked) selected.add(e.id); else selected.delete(e.id); count.textContent = String(selected.size); });
        const already = e.invoiced && !(inv && inv.events.some((x) => x.id === e.id));
        return el('label', { class: 'ev-row' + (already ? ' done' : '') }, cb,
          el('span', { class: 'grow' }, el('strong', {}, `${e.code} · ${e.title}`), el('small', { class: 'muted block' }, `${fmtD(e.start_d)}${e.end_d !== e.start_d ? ' – ' + fmtD(e.end_d) : ''}`)),
          already ? el('span', { class: 'pill ' + (e.invoiced.includes('paga') ? 'on' : 'warn') }, e.invoiced.includes('paga') ? 'já pago' : 'já faturado') : '');
      }) : [el('p', { class: 'muted' }, 'Não encontrámos eventos em que tenha trabalhado nos últimos 6 meses.')]));
      count.textContent = String(selected.size);
    }
    const pickMonth = (offset) => {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + offset);
      const ym = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      events.filter((e) => (e.start_d.slice(0, 7) <= ym && e.end_d.slice(0, 7) >= ym) && !e.invoiced).forEach((e) => selected.add(e.id));
      drawList();
    };
    const lastMonth = new Date(); lastMonth.setDate(1); lastMonth.setMonth(lastMonth.getMonth() - 1);
    drawList();
    const msg = el('div', { class: 'msg error', hidden: '' });
    const save = el('button', { type: 'submit', class: 'btn big' }, inv ? 'Guardar alterações' : 'Enviar fatura');
    const form = el('form', { class: 'card form inline-form', novalidate: '' },
      el('h3', {}, inv ? 'Editar fatura' : '🧾 Nova fatura / recibo verde'),
      el('div', { class: 'photo-row' }, el('label', { class: 'lbl' }, 'Fatura (fotografia ou PDF)', el('small', { class: 'req' }, ' — obrigatória')),
        el('div', { class: 'photo-btns' }, el('button', { type: 'button', class: 'btn', onclick: () => cam.click() }, '📷 Tirar foto'), el('button', { type: 'button', class: 'ghost', onclick: () => gal.click() }, '📎 Ficheiro / PDF')),
        cam, gal, status),
      el('div', { class: 'grid2' }, field('N.º da fatura', f.number), field('Data', f.date), field('Valor total (€)', f.amount), field('Notas', f.notes)),
      el('label', { class: 'lbl' }, 'A que eventos se refere? (', count, ' seleccionado(s))'),
      el('div', { class: 'toolbar wrap' },
        el('button', { type: 'button', class: 'ghost sm', onclick: () => pickMonth(0) }, `Todos de ${MONTHS[new Date().getMonth()]}`),
        el('button', { type: 'button', class: 'ghost sm', onclick: () => pickMonth(-1) }, `Todos de ${MONTHS[lastMonth.getMonth()]}`),
        el('button', { type: 'button', class: 'link-btn', onclick: () => { selected.clear(); drawList(); } }, 'Limpar')),
      list, msg,
      el('div', { class: 'form-actions' }, save, el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); msg.hidden = true;
      if (!fileId) { msg.textContent = 'Junte a fatura (fotografia ou PDF).'; msg.hidden = false; return; }
      save.disabled = true;
      const body = { number: f.number.value, issue_date: f.date.value, amount: f.amount.value, notes: f.notes.value, file_id: fileId, event_ids: [...selected] };
      const r = inv ? await api('PUT', `/api/finvoices/${inv.id}`, body) : await api('POST', '/api/finvoices', body);
      save.disabled = false;
      if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
      box.replaceChildren(); toast(inv ? 'Fatura actualizada' : 'Fatura enviada ✔ — fica "Em análise"'); if (done) done();
    });
    box.replaceChildren(form);
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function invoiceCard(i, opts) {
    const acts = el('div', { class: 'my-actions' }, pill(i.status));
    if (opts.manage) {
      const set = async (status) => {
        let note = '';
        if (status === 'recusada') { note = window.prompt('Motivo (enviado ao freelancer):'); if (note === null) return; }
        let paid_at;
        if (status === 'paga') { paid_at = window.prompt('Data do pagamento (AAAA-MM-DD):', today()); if (paid_at === null) return; }
        const r = await api('POST', `/api/finvoices/${i.id}/status`, { status, note, paid_at });
        toast(r.ok ? 'Estado actualizado' : r.data.message); opts.reload();
      };
      if (i.status !== 'paga') acts.append(el('button', { class: 'btn sm', onclick: () => set('paga') }, '✔ Paga'));
      if (i.status !== 'em_analise') acts.append(el('button', { class: 'ghost sm', onclick: () => set('em_analise') }, 'Em análise'));
      if (i.status === 'em_analise') acts.append(el('button', { class: 'ghost sm', onclick: () => set('recusada') }, 'Recusar'));
    } else if (i.status === 'em_analise') {
      acts.append(el('button', { class: 'link-btn', onclick: () => opts.edit(i) }, 'Editar'),
        el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Apagar esta fatura?')) return; const r = await api('DELETE', `/api/finvoices/${i.id}`); toast(r.ok ? 'Apagada' : r.data.message); opts.reload(); } }, 'Apagar'));
    }
    return el('div', { class: 'my-svc' + (i.status === 'recusada' ? ' declined' : '') }, fileLink(i),
      el('div', { class: 'grow' },
        opts.manage ? el('strong', {}, `${i.person} `) : '',
        el('strong', {}, eur(i.amount)), el('span', { class: 'muted' }, ` · n.º ${i.number} · ${fmtD(i.issue_date)}`),
        evChips(i.events),
        i.paid_at ? el('div', { class: 'muted' }, `Paga em ${fmtD(i.paid_at)}${i.decided_by ? ' · ' + i.decided_by : ''}`) : '',
        i.status_note ? el('div', { class: 'muted' }, `“${i.status_note}”`) : '',
        i.notes ? el('div', { class: 'muted' }, i.notes) : ''),
      acts);
  }

  // ---------- As minhas faturas (freelancer/prestador) ----------
  async function myInvoicesView() {
    const addBtn = el('button', { class: 'btn' }, '+ Nova fatura');
    setTitle('As minhas faturas', [addBtn]);
    const formBox = el('div'); const box = el('div');
    view.append(formBox, box);
    addBtn.addEventListener('click', () => invoiceForm(formBox, null, load));
    async function load() {
      const { ok, data } = await api('GET', '/api/finvoices?scope=mine');
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      if (!data.canSubmit) addBtn.hidden = true;
      box.replaceChildren(
        el('div', { class: 'tiles mini' },
          el('div', { class: 'tile' }, el('span', { class: 'n' }, eur(data.totals.em_analise)), el('span', { class: 'l' }, 'em análise')),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, eur(data.totals.paga)), el('span', { class: 'l' }, 'pago'))),
        el('div', { class: 'card' }, el('h2', {}, 'Faturas enviadas'),
          data.invoices.length ? el('div', {}, ...data.invoices.map((i) => invoiceCard(i, { manage: false, reload: load, edit: (x) => invoiceForm(formBox, x, load) })))
            : el('p', { class: 'muted' }, data.canSubmit ? 'Ainda não enviou faturas. Toque em "+ Nova fatura".' : 'Só freelancers e prestadores enviam faturas.')),
        el('p', { class: 'muted' }, el('a', { href: '#/faturacao' }, 'Ver os documentos de apuramento de horas ›')));
    }
    load();
  }

  // ---------- Separador "Freelancers" (Moderação e Admin) ----------
  async function freelancersView() {
    setTitle('Freelancers');
    if (!isFin()) { view.append(errorBox('Só Moderação e Admin.')); return; }
    let tab = 'evento'; let status = '';
    const d = new Date(); const to = today(); const from0 = new Date(d.getFullYear(), d.getMonth() - 2, 1);
    let from = `${from0.getFullYear()}-${pad(from0.getMonth() + 1)}-01`;
    const fromI = inp('date', from); const toI = inp('date', to);
    const statusSel = el('select', {}, el('option', { value: '' }, 'Todos os estados'), el('option', { value: 'em_analise' }, 'Em análise / por pagar'), el('option', { value: 'paga' }, 'Pagas'), el('option', { value: 'recusada' }, 'Recusadas'));
    const tabs = el('div', { class: 'tabs' });
    for (const [v, t] of [['evento', 'Por evento'], ['faturas', 'Faturas']]) {
      const b = el('button', { class: 'tab' + (tab === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { tab = v; tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); load(); });
      tabs.append(b);
    }
    const xl = el('a', { class: 'ghost', download: '' }, '⬇ Excel');
    const bar = el('div', { class: 'toolbar period' }, el('span', { class: 'muted' }, 'De'), fromI, el('span', { class: 'muted' }, 'até'), toI, statusSel, xl);
    const box = el('div');
    view.append(tabs, bar, box);
    for (const x of [fromI, toI, statusSel]) x.addEventListener('change', () => { from = fromI.value; status = statusSel.value; load(); });

    async function load() {
      xl.href = `/api/finvoices/export.xlsx?from=${fromI.value}&to=${toI.value}`;
      if (tab === 'faturas') {
        const { ok, data } = await api('GET', `/api/finvoices?from=${fromI.value}&to=${toI.value}${status ? '&status=' + status : ''}`);
        if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
        box.replaceChildren(el('div', { class: 'tiles mini' },
          el('div', { class: 'tile' }, el('span', { class: 'n' }, eur(data.totals.em_analise)), el('span', { class: 'l' }, 'por pagar (em análise)')),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, eur(data.totals.paga)), el('span', { class: 'l' }, 'pago'))),
        el('div', { class: 'card' }, data.invoices.length ? el('div', {}, ...data.invoices.map((i) => invoiceCard(i, { manage: true, reload: load }))) : el('p', { class: 'muted' }, 'Sem faturas neste período.')));
        return;
      }
      const { ok, data } = await api('GET', `/api/finvoices/by-event?from=${fromI.value}&to=${toI.value}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      let events = data.events;
      if (status) events = events.map((e) => ({ ...e, people: e.people.filter((p) => (status === 'em_analise' ? p.state !== 'paga' : p.state === status)) })).filter((e) => e.people.length);
      const all = events.flatMap((e) => e.people);
      const unpaid = all.filter((p) => p.state !== 'paga').length;
      box.replaceChildren(
        el('div', { class: 'tiles mini' },
          el('div', { class: 'tile' }, el('span', { class: 'n' }, String(events.length)), el('span', { class: 'l' }, 'eventos com freelancers')),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, String(all.filter((p) => p.state === 'sem_fatura').length)), el('span', { class: 'l' }, 'sem fatura')),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, String(unpaid)), el('span', { class: 'l' }, 'por pagar')),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, String(all.length - unpaid)), el('span', { class: 'l' }, 'pagos'))),
        ...(events.length ? events.map((e) => el('div', { class: 'card fl-event' },
          el('div', { class: 'section-head' }, el('a', { href: `#/eventos/${e.id}` }, el('strong', {}, `${e.code} · ${e.title}`)),
            el('span', { class: 'muted' }, `${fmtD(e.start_d)}${e.end_d !== e.start_d ? ' – ' + fmtD(e.end_d) : ''}${e.client ? ' · ' + e.client : ''}`)),
          ...e.people.map((p) => el('div', { class: 'fl-row' },
            el('span', { class: 'grow' }, el('strong', {}, p.name), el('small', { class: 'muted' }, p.type === 'prestador' ? ' · prestador' : '')),
            el('span', { class: 'fl-inv' }, ...p.invoices.map((i) => el('span', { class: 'muted' }, `n.º ${i.number} · ${eur(i.amount)}${i.shared ? ' (vários eventos)' : ''}  `))),
            pill(p.state))))) : [el('div', { class: 'card' }, el('p', { class: 'muted' }, 'Nenhum freelancer trabalhou em eventos neste período.'))]));
    }
    load();
  }

  // Secção no ecrã do evento (Moderação e Admin)
  function eventCard(eventId) {
    const card = el('div', { class: 'card' });
    async function load() {
      const { ok, data } = await api('GET', `/api/finvoices?event=${eventId}`);
      if (!ok) { card.replaceChildren(); return; }
      card.replaceChildren(el('div', { class: 'section-head' }, el('h2', {}, `Faturas de freelancers${data.invoices.length ? ` (${data.invoices.length})` : ''}`), el('a', { class: 'link-btn', href: '#/freelancers' }, 'Ver todas ›')),
        data.invoices.length ? el('div', {}, ...data.invoices.map((i) => invoiceCard(i, { manage: true, reload: load }))) : el('p', { class: 'muted' }, 'Nenhuma fatura enviada para este evento.'));
    }
    load();
    return card;
  }

  window.AV_FIN = { eventCard };
  return [[/^faturas$/, myInvoicesView], [/^freelancers$/, freelancersView]];
});
