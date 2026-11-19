'use strict';
// AVCREW — Faturas de freelancers: o freelancer envia (com os eventos a que se refere);
// Moderação e Admin vêem tudo no separador "Freelancers" (por evento e por fatura) e marcam o estado.
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, toast, errorBox } = ctx;
  const lvl = () => ctx.state.me.role.level;
  const isFin = () => lvl() >= 60 || !!ctx.state.me.finance;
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
    : el('a', { class: 'exp-photo pdf', href: `/api/files/${i.file_id}`, target: '_blank', rel: 'noopener', title: i.file_name || 'Fatura', onclick: (ev) => { ev.preventDefault(); AV.viewFile(`/api/files/${i.file_id}`, i.file_name || 'fatura.pdf'); } }, 'PDF')) : el('div', { class: 'my-date' }, '—'));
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

  const dlBtn = (i) => (i.file_id ? el('button', { class: 'ghost sm', onclick: async (ev) => {
    const btn = ev.currentTarget; btn.disabled = true;
    const ext = i.file_mime === 'application/pdf' ? '.pdf' : i.file_mime && i.file_mime.startsWith('image/') ? '.' + i.file_mime.split('/')[1].replace('jpeg', 'jpg') : '';
    await AV.saveFile(`/api/files/${i.file_id}?download=1`, i.file_name || `fatura_${String(i.number).replace(/[^\w.-]+/g, '_')}${ext}`);
    btn.disabled = false;
  } }, '⬇ Descarregar') : '');
  const fmtDT = (s) => { if (!s) return ''; const d = new Date(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z')); return isNaN(d) ? '' : d.toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

  // Painel para mudar o estado (com opção de avisar por email)
  function statusPanel(i, status, done) {
    const box = el('div', { class: 'inline-form card form' });
    const paid = inp('date', i.paid_at || today(), { max: today() });
    const note = inp('text', '', { maxlength: '500', placeholder: status === 'recusada' ? 'Motivo (o freelancer vê)' : 'Nota (opcional)' });
    const demo = !!ctx.state.me.demo;
    const mail = el('input', { type: 'checkbox' }); mail.checked = status !== 'em_analise' && !demo;
    const msgI = el('textarea', { rows: '2', maxlength: '1500', placeholder: 'Mensagem extra no email (opcional)' });
    const err = el('div', { class: 'msg error', hidden: '' });
    const go = el('button', { class: 'btn' }, status === 'paga' ? '✔ Marcar como paga' : status === 'recusada' ? 'Recusar fatura' : 'Pôr em análise');
    go.addEventListener('click', async () => {
      if (status === 'recusada' && !note.value.trim()) { err.textContent = 'Indique o motivo.'; err.hidden = false; return; }
      go.disabled = true;
      const r = await api('POST', `/api/finvoices/${i.id}/status`, { status, note: note.value, paid_at: status === 'paga' ? paid.value : undefined, email: mail.checked, message: msgI.value });
      go.disabled = false;
      if (!r.ok) { err.textContent = r.data.message; err.hidden = false; return; }
      const e = r.data.emailed;
      toast(e ? (e.ok ? `Estado actualizado · email enviado para ${e.to}` : `Estado actualizado, mas o email falhou: ${e.message}`) : 'Estado actualizado');
      done();
    });
    box.append(el('h3', {}, `${(ST[status] || [status])[0]} — fatura n.º ${i.number}`),
      el('div', { class: 'grid2' }, status === 'paga' ? field('Data do pagamento', paid) : '', field(status === 'recusada' ? 'Motivo' : 'Nota', note)),
      demo ? '' : el('label', { class: 'check' }, mail, ' ✉ Enviar email ao freelancer a avisar'), demo ? '' : msgI, err,
      el('div', { class: 'form-actions' }, go, el('button', { class: 'ghost', onclick: () => box.remove() }, 'Cancelar')));
    return box;
  }

  function invoiceCard(i, opts) {
    const acts = el('div', { class: 'my-actions' }, pill(i.status));
    const extra = el('div');
    const card = el('div', { class: 'my-svc' + (i.status === 'recusada' ? ' declined' : '') });
    if (opts.manage) {
      const set = (status) => { extra.replaceChildren(statusPanel(i, status, opts.reload)); };
      if (i.status !== 'paga') acts.append(el('button', { class: 'btn sm', onclick: () => set('paga') }, '✔ Paga'));
      if (i.status !== 'em_analise') acts.append(el('button', { class: 'ghost sm', onclick: () => set('em_analise') }, 'Em análise'));
      if (i.status === 'em_analise') acts.append(el('button', { class: 'ghost sm', onclick: () => set('recusada') }, 'Recusar'));
    } else if (i.status === 'em_analise') {
      acts.append(el('button', { class: 'link-btn', onclick: () => opts.edit(i) }, 'Editar'),
        el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Apagar esta fatura?')) return; const r = await api('DELETE', `/api/finvoices/${i.id}`); toast(r.ok ? 'Apagada' : r.data.message); opts.reload(); } }, 'Apagar'));
    }
    const mailBtn = opts.manage && !ctx.state.me.demo ? el('button', { class: 'ghost sm', onclick: async (ev) => {
      const label = { paga: 'a confirmar que está paga', em_analise: 'a dizer que está em análise', recusada: 'a dizer que foi recusada' }[i.status];
      if (!window.confirm(`Enviar email ao freelancer ${label}?`)) return;
      const btn = ev.currentTarget; btn.disabled = true;
      const r = await api('POST', `/api/finvoices/${i.id}/email`, {});
      btn.disabled = false;
      toast(r.ok ? `Email enviado para ${r.data.to}` : r.data.message); if (r.ok) opts.reload();
    } }, '✉ Enviar email') : '';
    card.append(fileLink(i),
      el('div', { class: 'grow' },
        opts.manage && !opts.hidePerson ? el('a', { class: 'pname-link', href: `#/freelancers/${i.person_id}` }, AV.personName({ id: i.person_id, name: i.person, photo_v: i.photo_v, type: i.type, cls: 'xs' }), ' ') : '',
        el('div', {}, el('strong', {}, eur(i.amount)), el('span', { class: 'muted' }, ` · n.º ${i.number} · ${fmtD(i.issue_date)}`)),
        evChips(i.events),
        i.paid_at ? el('div', { class: 'muted' }, `Paga em ${fmtD(i.paid_at)}${i.decided_by ? ' · ' + i.decided_by : ''}`) : '',
        i.status_note ? el('div', { class: 'muted' }, `“${i.status_note}”`) : '',
        i.notes ? el('div', { class: 'muted' }, i.notes) : '',
        opts.manage && i.emailed_at && !ctx.state.me.demo ? el('div', { class: 'mailed' }, `✉ email enviado ${fmtDT(i.emailed_at)}`) : '',
        el('div', { class: 'inv-actions' }, dlBtn(i), mailBtn),
        extra),
      acts);
    return card;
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
    if (!isFin()) { view.append(errorBox('Só Moderação, Admin e Financeiro.')); return; }
    let tab = sessionStorage.getItem('av_fl_tab') || 'pessoas'; let status = '';
    const d = new Date(); const to = today(); const from0 = new Date(d.getFullYear(), d.getMonth() - 2, 1);
    let from = `${from0.getFullYear()}-${pad(from0.getMonth() + 1)}-01`;
    const fromI = inp('date', from); const toI = inp('date', to);
    const statusSel = el('select', {}, el('option', { value: '' }, 'Todos os estados'), el('option', { value: 'em_analise' }, 'Em análise / por pagar'), el('option', { value: 'paga' }, 'Pagas'), el('option', { value: 'recusada' }, 'Recusadas'));
    const tabs = el('div', { class: 'tabs' });
    for (const [v, t] of [['pessoas', 'Freelancers'], ['evento', 'Por evento'], ['faturas', 'Faturas']]) {
      const b = el('button', { class: 'tab' + (tab === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { tab = v; sessionStorage.setItem('av_fl_tab', v); tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); load(); });
      tabs.append(b);
    }
    const xl = el('a', { class: 'ghost', download: '' }, '⬇ Excel');
    const bar = el('div', { class: 'toolbar period' }, el('span', { class: 'muted' }, 'De'), fromI, el('span', { class: 'muted' }, 'até'), toI, statusSel, xl);
    const box = el('div');
    view.append(tabs, bar, box);
    for (const x of [fromI, toI, statusSel]) x.addEventListener('change', () => { from = fromI.value; status = statusSel.value; load(); });

    async function load() {
      xl.href = `/api/finvoices/export.xlsx?from=${fromI.value}&to=${toI.value}`;
      bar.style.display = tab === 'pessoas' ? 'none' : '';
      if (tab === 'pessoas') {
        const { ok, data } = await api('GET', '/api/finvoices/people');
        if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
        const q = el('input', { type: 'search', class: 'search', placeholder: 'Procurar freelancer…', 'aria-label': 'Procurar' });
        const list = el('div', { class: 'fl-people' });
        const draw = () => {
          const t = q.value.trim().toLowerCase();
          const rows = data.people.filter((p) => !t || `${p.name} ${p.company_name || ''}`.toLowerCase().includes(t));
          list.replaceChildren(...(rows.length ? rows.map((p) => el('a', { class: 'fl-person', href: `#/freelancers/${p.id}` },
            AV.avatar(p.id, p.name, p.photo_v, ''),
            el('div', { class: 'grow' }, el('strong', {}, p.name), ' ', AV.typeTag(p.type), !p.is_active ? el('span', { class: 'pill off' }, 'inactivo') : '',
              el('div', { class: 'muted' }, [p.company_name, `${p.n_invoices} fatura${p.n_invoices === 1 ? '' : 's'}`, p.last_invoice ? `última ${fmtD(p.last_invoice)}` : ''].filter(Boolean).join(' · '))),
            el('div', { class: 'amt' }, p.em_analise ? el('div', {}, el('span', { class: 'pill warn' }, `${eur(p.em_analise)} por pagar`)) : '', el('div', { class: 'muted' }, `pago ${eur(p.paga)}`)),
            el('span', { class: 'muted' }, '›'))) : [el('p', { class: 'muted' }, 'Sem freelancers ou prestadores registados.')]));
        };
        q.addEventListener('input', draw); draw();
        box.replaceChildren(el('div', { class: 'toolbar' }, q), list);
        return;
      }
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
            el('a', { class: 'grow', href: `#/freelancers/${p.id}` }, AV.personName({ id: p.id, name: p.name, photo_v: p.photo_v, type: p.type, cls: 'xs' })),
            el('span', { class: 'fl-inv' }, ...p.invoices.map((i) => el('span', { class: 'muted' }, `n.º ${i.number} · ${eur(i.amount)}${i.shared ? ' (vários eventos)' : ''}  `))),
            pill(p.state))))) : [el('div', { class: 'card' }, el('p', { class: 'muted' }, 'Nenhum freelancer trabalhou em eventos neste período.'))]));
    }
    load();
  }

  // ---------- Ficha financeira de um freelancer: todas as faturas, condições e eventos por faturar ----------
  const RATE = { hora: 'À hora', dia: 'Ao dia' };
  function conditionsBlock(p) {
    const c = (label, v) => el('div', { class: 'c' }, el('small', {}, label), el('b', {}, v === null || v === undefined || v === '' ? '—' : v));
    return el('div', { class: 'cond-grid' },
      c('Forma de pagamento', RATE[p.rate_type] || p.rate_type),
      c('Valor por dia', p.daily_rate !== null ? eur(p.daily_rate) : null),
      c('Valor por hora', p.hourly_rate !== null ? eur(p.hourly_rate) : null),
      c('Horas incluídas no dia', p.day_hours !== null ? `${String(p.day_hours).replace('.', ',')} h` : null),
      c('Hora extra', p.overtime_rate !== null ? `${eur(p.overtime_rate)}/h` : null),
      c('Valor por km', p.km_rate !== null ? `${String(p.km_rate).replace('.', ',')} €/km` : null),
      c('Horário acordado', p.work_schedule),
      p.conditions_note ? el('div', { class: 'c wide' }, el('small', {}, 'Outras condições'), el('div', {}, p.conditions_note)) : '');
  }

  function conditionsForm(p, done) {
    const sel = el('select', {}, ...Object.entries(RATE).map(([v, l]) => el('option', { value: v }, l))); sel.value = p.rate_type || 'hora';
    const n = (v, attrs) => inp('number', v ?? '', { min: '0', step: '0.01', inputmode: 'decimal', ...attrs });
    const f = { daily_rate: n(p.daily_rate), hourly_rate: n(p.hourly_rate), day_hours: n(p.day_hours, { step: '0.5', max: '24' }), overtime_rate: n(p.overtime_rate),
      km_rate: n(p.km_rate, { step: '0.001' }), weekly_hours: n(p.weekly_hours, { step: '0.5', max: '80' }),
      work_schedule: inp('text', p.work_schedule, { maxlength: '150', placeholder: 'Ex.: 09:00–18:00, seg. a sex.' }) };
    const note = el('textarea', { rows: '3', maxlength: '1000', placeholder: 'Ex.: almoço incluído, deslocações acima de 50 km pagas à parte…' }); note.value = p.conditions_note || '';
    const err = el('div', { class: 'msg error', hidden: '' });
    const save = el('button', { type: 'submit', class: 'btn' }, 'Guardar condições');
    const form = el('form', { class: 'card form inline-form', novalidate: '' }, el('h3', {}, `Condições acordadas — ${p.name}`),
      el('div', { class: 'grid2' }, field('Forma de pagamento', sel), field('Valor por dia (€)', f.daily_rate), field('Valor por hora (€)', f.hourly_rate),
        field('Horas incluídas no dia (acima = extra)', f.day_hours), field('Valor da hora extra (€)', f.overtime_rate), field('Valor por km (€)', f.km_rate),
        field('Horas semanais (funcionários)', f.weekly_hours), field('Horário acordado', f.work_schedule)),
      field('Outras condições', note, true), err,
      el('div', { class: 'form-actions' }, save, el('button', { type: 'button', class: 'ghost', onclick: () => form.remove() }, 'Cancelar')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); err.hidden = true; save.disabled = true;
      const body = { rate_type: sel.value, conditions_note: note.value };
      for (const [k, i] of Object.entries(f)) body[k] = i.value;
      const r = await api('PUT', `/api/finance/people/${p.id}/conditions`, body);
      save.disabled = false;
      if (!r.ok) { err.textContent = r.data.message; err.hidden = false; return; }
      toast('Condições guardadas'); done();
    });
    return form;
  }

  async function freelancerDetailView(m) {
    const id = Number(m[1]);
    setTitle('Freelancer', [el('a', { class: 'ghost', href: '#/freelancers' }, '‹ Freelancers')]);
    if (!isFin()) { view.append(errorBox('Só Moderação, Admin e Financeiro.')); return; }
    const box = el('div'); view.append(box);
    let status = '';
    async function load() {
      const { ok, data } = await api('GET', `/api/finvoices/person/${id}`);
      if (!ok) { box.replaceChildren(errorBox(data.message || 'Não foi possível carregar.')); return; }
      const p = data.person;
      setTitle(p.name, [el('a', { class: 'ghost', href: '#/freelancers' }, '‹ Freelancers')]);
      const condBox = el('div');
      const editBtn = el('button', { class: 'ghost sm', onclick: () => condBox.replaceChildren(conditionsForm(p, load)) }, '✎ Alterar condições');
      const filt = el('div', { class: 'chips' });
      const listBox = el('div');
      const drawList = () => {
        const inv = data.invoices.filter((i) => !status || i.status === status);
        listBox.replaceChildren(...(inv.length ? inv.map((i) => invoiceCard(i, { manage: true, hidePerson: true, reload: load })) : [el('p', { class: 'muted' }, status ? 'Nenhuma fatura com este estado.' : 'Ainda não enviou faturas.')]));
        filt.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.v === status));
      };
      for (const [v, l] of [['', `Todas (${data.totals.count})`], ['em_analise', 'Em análise'], ['paga', 'Pagas'], ['recusada', 'Recusadas']]) {
        filt.append(el('button', { class: 'chip', 'data-v': v, onclick: () => { status = v; drawList(); } }, l));
      }
      box.replaceChildren(
        el('div', { class: 'card' },
          el('div', { class: 'fin-head' }, AV.avatar(p.id, p.name, p.photo_v, 'avatar-lg'),
            el('div', { class: 'grow' }, el('h2', {}, p.name, ' ', AV.typeTag(p.type)),
              el('div', { class: 'muted' }, [p.company_name, p.email, p.phone].filter(Boolean).join(' · ')),
              el('div', { class: 'muted' }, [p.nif ? `NIF ${p.nif}` : '', p.iban ? `IBAN ${p.iban}` : ''].filter(Boolean).join(' · '))),
            el('div', { class: 'inv-actions' }, el('a', { class: 'ghost sm', href: `#/pessoas/${p.id}/eventos` }, '📅 Eventos realizados'),
              ctx.state.me.role.level >= 50 ? el('a', { class: 'ghost sm', href: `#/dados/people/${p.id}` }, 'Ficha completa ›') : '')),
          el('div', { class: 'fin-kpis' },
            el('div', { class: 'k' }, el('b', {}, eur(data.totals.em_analise)), el('small', {}, 'por pagar (em análise)')),
            el('div', { class: 'k' }, el('b', {}, eur(data.totals.paga)), el('small', {}, 'pago no total')),
            el('div', { class: 'k' }, el('b', {}, String(data.totals.count)), el('small', {}, 'faturas emitidas')),
            el('div', { class: 'k' }, el('b', {}, String(data.pendingEvents.length)), el('small', {}, 'eventos por faturar (12 meses)')))),
        el('div', { class: 'card' }, el('div', { class: 'section-head' }, el('h2', {}, 'Condições acordadas'), editBtn), conditionsBlock(p), condBox),
        el('div', { class: 'card' }, el('div', { class: 'section-head' }, el('h2', {}, 'Faturas'), filt), listBox),
        data.pendingEvents.length ? el('div', { class: 'card' }, el('h2', {}, 'Eventos em que trabalhou sem fatura'),
          evChips(data.pendingEvents), el('p', { class: 'muted' }, 'Eventos dos últimos 12 meses (já terminados) que ainda não estão em nenhuma fatura.')) : '');
      drawList();
    }
    load();
  }

  // ---------- Pessoas & condições (Moderação, Admin e Financeiro) ----------
  async function financePeopleView() {
    setTitle('Pessoas & condições');
    if (!isFin()) { view.append(errorBox('Só Moderação, Admin e Financeiro.')); return; }
    const { ok, data } = await api('GET', '/api/finance/people');
    if (!ok) { view.append(errorBox(data.message)); return; }
    let type = ''; let showInactive = false;
    const q = el('input', { type: 'search', class: 'search', placeholder: 'Procurar pessoa…', 'aria-label': 'Procurar' });
    const tSel = el('select', { 'aria-label': 'Tipo' }, el('option', { value: '' }, 'Todos os tipos'), el('option', { value: 'funcionario' }, 'Funcionários'), el('option', { value: 'freelancer' }, 'Freelancers'), el('option', { value: 'prestador' }, 'Prestadores'));
    const inact = el('input', { type: 'checkbox' });
    const formBox = el('div'); const list = el('div', { class: 'fl-people' });
    const short = (p) => {
      if (p.rate_type === 'dia') return [p.daily_rate !== null ? `${eur(p.daily_rate)}/dia` : 'sem valor/dia', p.day_hours ? `${String(p.day_hours).replace('.', ',')} h incluídas` : '', p.overtime_rate !== null ? `extra ${eur(p.overtime_rate)}/h` : ''];
      return [p.hourly_rate !== null ? `${eur(p.hourly_rate)}/h` : 'sem valor/hora', p.overtime_rate !== null ? `extra ${eur(p.overtime_rate)}/h` : ''];
    };
    const draw = () => {
      const t = q.value.trim().toLowerCase();
      const rows = data.people.filter((p) => (showInactive || p.is_active) && (!type || p.type === type) && (!t || p.name.toLowerCase().includes(t)));
      list.replaceChildren(...(rows.length ? rows.map((p) => {
        const row = el('div', { class: 'fl-person' },
          AV.avatar(p.id, p.name, p.photo_v, ''),
          el('div', { class: 'grow' }, el('strong', {}, p.name), ' ', AV.typeTag(p.type), !p.is_active ? el('span', { class: 'pill off' }, 'inactivo') : '',
            el('div', { class: 'muted' }, [...short(p), p.work_schedule].filter(Boolean).join(' · ')),
            p.conditions_note ? el('div', { class: 'muted' }, p.conditions_note) : ''),
          el('div', { class: 'amt' },
            ['freelancer', 'prestador'].includes(p.type) ? el('a', { class: 'ghost sm', href: `#/freelancers/${p.id}` }, 'Faturas ›') : '',
            el('button', { class: 'ghost sm', onclick: () => { formBox.replaceChildren(conditionsForm(p, () => location.reload())); formBox.scrollIntoView({ behavior: 'smooth' }); } }, '✎')));
        return row;
      }) : [el('p', { class: 'muted' }, 'Ninguém encontrado.')]));
    };
    q.addEventListener('input', draw);
    tSel.addEventListener('change', () => { type = tSel.value; draw(); });
    inact.addEventListener('change', () => { showInactive = inact.checked; draw(); });
    view.append(el('p', { class: 'muted' }, 'O que está acordado com cada pessoa: valor por dia ou hora, horas incluídas no dia, hora extra, km e horário. Usado no apuramento de horas.'),
      el('div', { class: 'toolbar' }, q, tSel, el('label', { class: 'check' }, inact, ' mostrar inactivos')), formBox, list);
    draw();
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
  return [[/^faturas$/, myInvoicesView], [/^freelancers$/, freelancersView], [/^freelancers\/(\d+)$/, freelancerDetailView], [/^financas\/pessoas$/, financePeopleView]];
});
