'use strict';
// AVCREW — Fase 3: horas (ponto e registos), banco de horas, despesas, faturação e estatísticas
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, toast, errorBox } = ctx;
  const lvl = () => ctx.state.me.role.level;
  const isMgr = () => lvl() >= 50 || !!ctx.state.me.finance; const isFin = () => lvl() >= 60 || !!ctx.state.me.finance;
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
  const csvLink = (name, from, to, extra = '', label) => el('a', { class: 'ghost', href: `/api/export/${name}.xlsx?from=${from}&to=${to}${extra}`, download: '' }, label || `⬇ ${CSV_NAMES[name]} (Excel)`);
  // Exporta uma tabela do ecrã para Excel formatado (gerado no servidor)
  async function exportTable(filename, sheets) {
    const r = await AV.download('/api/export/table', { filename, sheets }, `${filename}.xlsx`);
    if (!r.ok) toast(r.message);
  }
  const printBtn = () => el('button', { class: 'ghost', onclick: () => window.print() }, '🖨 Imprimir / PDF');
  const STATUS_T = { registado: ['Por aprovar', 'warn'], aprovado: ['Aprovado', 'on'], rejeitado: ['Recusado', 'off'] };
  const STATUS_X = { pendente: ['Por aprovar', 'warn'], aprovada: ['Aprovada', 'on'], rejeitada: ['Recusada', 'off'], paga: ['Paga', 'accent'] };
  const STATUS_I = { rascunho: ['Rascunho', ''], emitida: ['Emitida', 'warn'], paga: ['Paga', 'on'], anulada: ['Anulada', 'off'] };
  const pill = (map, s) => el('span', { class: 'pill ' + ((map[s] || [])[1] || '') }, (map[s] || [s])[0]);
  const KIND_T = { ponto: 'Ponto', servico: 'Serviço', manual: 'Manual' };
  const ACT_LABEL = { evento: 'Evento', viagem: 'Viagem', conducao: 'Condução', trabalho: 'Armazém / escritório' };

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

  // ---------------- Livro de ponto (entrada/saída com tipo de trabalho) ----------------
  const ACT_ICON = { evento: '🎤', viagem: '🧳', conducao: '🚐', trabalho: '🏢' };
  const hhmm = (d) => d.slice(11, 16);
  // Converte "HH:MM" escolhido na hora local completa (se for depois de agora, é de ontem)
  const timeToDT = (t, nowIso) => {
    if (!/^\d{2}:\d{2}$/.test(t || '')) return null;
    const day0 = nowIso.slice(0, 10);
    return t > hhmm(nowIso) ? `${addDays(day0, -1)}T${t}` : `${day0}T${t}`;
  };
  const timeField = (label, nowIso) => {
    const i = inp('time', hhmm(nowIso), { step: '60' });
    const hint = el('small', { class: 'muted' });
    const upd = () => { const d = timeToDT(i.value, nowIso); hint.textContent = d && d.slice(0, 10) !== nowIso.slice(0, 10) ? ' (ontem)' : (i.value === hhmm(nowIso) ? ' (agora)' : ''); };
    i.addEventListener('input', upd); upd();
    return { node: el('div', { class: 'field' }, el('label', {}, label, hint), i), value: () => timeToDT(i.value, nowIso) };
  };
  const choice = (opts, onPick) => {
    const box = el('div', { class: 'choice' });
    for (const o of opts) {
      const b = el('button', { type: 'button', class: 'choice-btn' + (o.disabled ? ' disabled' : '') }, el('span', { class: 'ic' }, o.icon || ''), el('span', {}, el('strong', {}, o.label), o.sub ? el('small', {}, o.sub) : ''));
      b.addEventListener('click', () => { if (o.disabled) { toast(o.why || 'Indisponível'); return; } box.querySelectorAll('.choice-btn').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(o.value); });
      box.append(b);
    }
    return box;
  };

  async function clockCard(onChange) {
    const card = el('div', { class: 'card clock-card' });
    const panel = el('div', { class: 'clock-panel' });
    let data = null;

    function startPanel(switching) {
      let act = null; let pickId = null;
      const sub = el('div');
      const start = timeField(switching ? 'Hora da mudança' : 'Hora de entrada', data.now);
      const msg = el('div', { class: 'msg error', hidden: '' });
      const go = el('button', { class: 'btn big', disabled: '' }, switching ? '⇄ Mudar' : '▶ Começar');
      const evs = data.events; const vhs = data.vehicles;
      const acts = data.activities.map(([v, l]) => ({
        value: v, label: l, icon: ACT_ICON[v],
        disabled: (v === 'evento' && !evs.length) || (v === 'conducao' && !vhs.length),
        why: v === 'evento' ? 'Não está escalado em nenhum evento hoje.' : 'Não tem viatura atribuída hoje (o responsável tem de o pôr como motorista no evento).',
        sub: v === 'conducao' ? (vhs.length ? vhs.map((x) => x.name).join(', ') : 'sem viatura atribuída') : v === 'evento' ? (evs.length ? `${evs.length} serviço(s)` : 'sem serviço hoje') : '',
      }));
      const ready = () => { go.disabled = !(act && (act === 'trabalho' || act === 'viagem' || pickId)); };
      const picker = choice(acts, (v) => {
        act = v; pickId = null;
        if (v === 'evento') {
          sub.replaceChildren(el('label', { class: 'lbl' }, 'Em que serviço?'), choice(evs.map((e) => ({ value: e.assignment_id, label: `${e.code} · ${e.title}`, sub: `${e.service_title || e.kind}${e.department ? ' · ' + e.department : ''} · ${fmtD(e.start_at)} ${fmtT(e.start_at)}–${fmtT(e.end_at)}` })), (id) => { pickId = id; ready(); }));
          if (evs.length === 1) sub.querySelector('.choice-btn').click();
        } else if (v === 'conducao') {
          sub.replaceChildren(el('label', { class: 'lbl' }, 'Que viatura?'), choice(vhs.map((x) => ({ value: x.vehicle_id, label: `${x.name}${x.plate ? ' · ' + x.plate : ''}`, sub: `${x.code} · ${x.title}` })), (id) => { pickId = id; ready(); }));
          if (vhs.length === 1) sub.querySelector('.choice-btn').click();
        } else if (v === 'viagem' && evs.length) {
          sub.replaceChildren(el('label', { class: 'lbl' }, 'Viagem para (opcional)'), choice(evs.map((e) => ({ value: e.assignment_id, label: `${e.code} · ${e.title}` })), (id) => { pickId = id; ready(); }));
        } else sub.replaceChildren();
        ready();
      });
      go.addEventListener('click', async () => {
        go.disabled = true; msg.hidden = true;
        const body = { action: 'in', activity: act, start_at: start.value(), switch: !!switching };
        if (act === 'conducao') body.vehicle_id = pickId; else if (pickId) body.assignment_id = pickId;
        const r = await api('POST', '/api/time/clock', body);
        if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; go.disabled = false; return; }
        toast(switching ? 'Actividade mudada' : 'Bom trabalho! Entrada registada'); draw(); if (onChange) onChange();
      });
      panel.replaceChildren(el('label', { class: 'lbl' }, switching ? 'Mudar para:' : 'O que vai fazer?'), picker, sub, start.node, msg,
        el('div', { class: 'clock-actions' }, go, el('button', { class: 'ghost', onclick: () => panel.replaceChildren() }, 'Cancelar')));
    }

    function stopPanel() {
      const o = data.open;
      const end = timeField('Hora de saída', data.now);
      const brk = inp('number', '', { min: '0', max: '600', step: '5', inputmode: 'numeric', placeholder: '0' });
      const kmIn = o.activity === 'conducao' ? inp('number', '', { min: '0', step: '1', inputmode: 'numeric', placeholder: 'km do conta-quilómetros' }) : null;
      const msg = el('div', { class: 'msg error', hidden: '' });
      const ok = el('button', { class: 'btn big danger' }, '■ Terminar');
      ok.addEventListener('click', async () => {
        ok.disabled = true; msg.hidden = true;
        const r = await api('POST', '/api/time/clock', { action: 'out', end_at: end.value(), break_minutes: brk.value });
        if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; ok.disabled = false; return; }
        if (kmIn && kmIn.value && r.data.vehicle) {
          const k = await api('POST', '/api/km', { vehicle_id: r.data.vehicle.id, log_date: r.data.end_at.slice(0, 10), odometer_end: kmIn.value, event_id: r.data.event_id, time_entry_id: r.data.id });
          toast(k.ok ? `Saída registada · ${k.data.distance != null ? k.data.distance + ' km' : 'km guardados'}` : `Saída registada, mas os km não: ${k.data.message}`);
        } else toast('Saída registada. Até amanhã!');
        draw(); if (onChange) onChange();
      });
      panel.replaceChildren(
        el('div', { class: 'grid2' }, end.node, field('Pausas (minutos)', brk), kmIn ? field(`Km no fim (${o.vehicle})`, kmIn, true) : ''),
        msg, el('div', { class: 'clock-actions' }, ok, el('button', { class: 'ghost', onclick: () => panel.replaceChildren() }, 'Cancelar')));
    }

    // Notificação do ponto: mostrada UMA vez por trabalho, silenciosa, com a hora de início como "hora" da notificação
    // (o Android mostra "há X min/h" e vai actualizando sozinho). O relógio ao segundo fica aqui, no ecrã.
    let ticker = null;
    const P = window.AV_PWA_PUSH;
    let startMs = 0;
    const shownKey = 'av_clock_notified';
    const notifyOnce = () => {
      const o = data && data.open; if (!o || !P) return;
      let last = null; try { last = localStorage.getItem(shownKey); } catch { /* sem armazenamento */ }
      if (last === String(o.id)) return;
      try { localStorage.setItem(shownKey, String(o.id)); } catch { /* ignorar */ }
      P.showClock(`${ACT_ICON[o.activity] || '⏱'} ${o.activity_label} — desde ${fmtT(o.start_at)}`,
        [o.event_code, o.vehicle, 'Toque para ver o tempo ou terminar'].filter(Boolean).join(' · '), startMs);
    };
    const live = el('span', { class: 'clock-live' });
    const tick = () => {
      const sec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      live.textContent = `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    };
    function startTicker() {
      clearInterval(ticker);
      if (!data.open) { try { localStorage.removeItem(shownKey); } catch { /* ignorar */ } if (P) P.clearClock(); return; }
      startMs = Date.now() - (new Date(data.now) - new Date(data.open.start_at));
      tick();
      ticker = setInterval(() => { if (!card.isConnected) { clearInterval(ticker); return; } tick(); }, 1000);
      notifyOnce();
    }

    async function draw() {
      const r = await api('GET', '/api/time/clock');
      if (!r.ok) { card.replaceChildren(errorBox(r.data.message)); return; }
      data = r.data;
      panel.replaceChildren();
      if (!data.linked) { card.replaceChildren(el('p', { class: 'muted' }, 'A sua conta não está ligada a uma ficha de pessoa — peça a um responsável.')); return; }
      if (data.open) {
        const o = data.open;
        card.replaceChildren(
          el('div', { class: 'clock-state on' }, el('span', { class: 'dot' }),
            el('div', {}, el('strong', {}, `${ACT_ICON[o.activity] || '⏱'} ${o.activity_label}`), el('div', { class: 'muted' },
              `desde ${fmtT(o.start_at)}${o.start_at.slice(0, 10) !== data.now.slice(0, 10) ? ' de ontem' : ''}`,
              o.event_code ? ` · ${o.event_code}` : '', o.vehicle ? ` · ${o.vehicle}` : ''))),
          live,
          el('div', { class: 'clock-actions' }, el('button', { class: 'btn big danger', onclick: stopPanel }, '■ Terminar'), el('button', { class: 'ghost', onclick: () => startPanel(true) }, '⇄ Mudar')),
          panel);
      } else {
        card.replaceChildren(
          el('div', { class: 'clock-state' }, el('span', { class: 'dot' }), el('div', {}, el('strong', {}, 'Fora de serviço'), data.todayMinutes ? el('div', { class: 'muted' }, `Hoje: ${hm(data.todayMinutes)}`) : '')),
          el('div', { class: 'clock-actions' }, el('button', { class: 'btn big', onclick: () => startPanel(false) }, '▶ Iniciar trabalho')),
          panel);
      }
      startTicker();
    }
    await draw();
    return card;
  }

  // Cartão para activar as notificações no telemóvel (só aparece enquanto não estão activas)
  async function pushCard() {
    const P = window.AV_PWA_PUSH;
    if (!P) return '';
    const box = el('div', { class: 'card push-card' });
    const ua = navigator.userAgent;
    const android = /android/i.test(ua);
    const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const host = location.hostname;
    const step = (...t) => el('li', {}, ...t);
    // Passos certos para desbloquear: no Android quem manda é o Chrome (definições do SITE), não as definições da app
    const deniedHelp = () => (android
      ? el('ol', { class: 'push-steps' },
        step('Abra o ', el('strong', {}, 'Chrome'), ' (o browser, não a app AVCREW).'),
        step('Toque em ', el('strong', {}, '⋮'), ' › ', el('strong', {}, 'Definições'), ' › ', el('strong', {}, 'Definições de sites'), ' › ', el('strong', {}, 'Notificações'), '.'),
        step('Em "Bloqueado", toque em ', el('strong', {}, host), ' e escolha ', el('strong', {}, 'Permitir'), '.'),
        step('Confirme também: Definições do Android › Apps › ', el('strong', {}, 'Chrome'), ' › Notificações › ligadas.'),
        step('Volte a esta app e toque em ', el('strong', {}, '"Verificar de novo"'), '.'))
      : ios
        ? el('ol', { class: 'push-steps' },
          step('Abra ', el('strong', {}, 'Definições'), ' do iPhone › ', el('strong', {}, 'Notificações'), ' › ', el('strong', {}, 'AVCREW'), '.'),
          step('Ligue ', el('strong', {}, 'Permitir notificações'), '.'),
          step('Volte a esta app e toque em ', el('strong', {}, '"Verificar de novo"'), '.'))
        : el('ol', { class: 'push-steps' },
          step('Clique no cadeado 🔒 ao lado do endereço, em ', el('strong', {}, 'Notificações'), ' escolha ', el('strong', {}, 'Permitir'), '.'),
          step('Recarregue a página.')));
    const MSG = {
      https: 'As notificações no telemóvel precisam que a plataforma abra com https:// (domínio com certificado). Fale com o administrador.',
      'ios-install': 'No iPhone: primeiro instale a app — no Safari toque em Partilhar (□↑) › "Adicionar ao ecrã principal" — e abra-a pelo ícone.',
      unsupported: 'Este browser não suporta notificações. Use o Chrome (Android) ou instale a app no iPhone.',
    };
    async function draw() {
      const st = await P.status();
      if (st.on) { box.remove(); return; }
      if (st.blocker === 'unsupported') { box.replaceChildren(); box.hidden = true; return; }
      box.hidden = false;
      const msg = el('div', { class: 'msg error', hidden: '' });
      const tryBtn = el('button', { class: 'btn' }, st.blocker === 'denied' ? '↻ Verificar de novo' : '🔔 Activar notificações');
      tryBtn.addEventListener('click', async () => {
        tryBtn.disabled = true;
        const r = await P.enable();
        tryBtn.disabled = false;
        if (r.ok) { toast('Notificações activas ✔'); api('POST', '/api/push/test'); box.remove(); return; }
        if (r.blocker === 'denied') { draw(); toast('Ainda bloqueadas — siga os passos indicados.'); return; }
        msg.textContent = r.message || MSG[r.blocker] || 'Não foi possível activar. Tente de novo.'; msg.hidden = false;
      });
      if (st.blocker === 'https' || st.blocker === 'ios-install') {
        box.replaceChildren(el('strong', {}, '🔔 Notificações no telemóvel'), el('p', { class: 'muted' }, MSG[st.blocker]));
      } else if (st.blocker === 'denied') {
        box.replaceChildren(el('strong', {}, '🔔 As notificações estão bloqueadas'),
          el('p', { class: 'muted' }, android ? 'No Android a autorização é dada no Chrome (definições do site), não nas definições da app. Faça assim:' : 'Para as voltar a ligar:'),
          deniedHelp(), msg, el('div', { class: 'clock-actions' }, tryBtn));
      } else {
        box.replaceChildren(el('div', { class: 'push-row' }, el('div', { class: 'grow' }, el('strong', {}, '🔔 Receber avisos no telemóvel'),
          el('div', { class: 'muted' }, 'Novos serviços, respostas e aprovações.')), tryBtn), msg);
      }
    }
    // Ao voltar das definições, verifica sozinho
    const onVis = () => { if (!document.hidden && box.isConnected) draw(); };
    document.addEventListener('visibilitychange', onVis);
    await draw();
    return box;
  }

  // ---------------- Página: Hoje (início, pensado para o telemóvel) ----------------
  async function todayView() {
    setTitle('Hoje');
    const first = (ctx.state.me.fullName || '').split(' ')[0];
    const h = new Date().getHours();
    view.append(el('p', { class: 'today-hi' }, `${h < 13 ? 'Bom dia' : h < 20 ? 'Boa tarde' : 'Boa noite'}, ${first}`));
    const svcBox = el('div');
    const expBox = el('div');
    view.append(await pushCard(), await clockCard(() => loadSvc()), expBox,
      el('div', { class: 'quick' },
        el('button', { class: 'quick-btn', onclick: () => expenseQuick(expBox) }, el('span', {}, '🧾'), 'Despesa'),
        el('a', { class: 'quick-btn', href: '#/quilometros' }, el('span', {}, '🚐'), 'Km'),
        el('a', { class: 'quick-btn', href: '#/meus-servicos' }, el('span', {}, '🗓'), 'Serviços'),
        el('a', { class: 'quick-btn', href: '#/ausencias' }, el('span', {}, '🏖'), 'Férias')),
      svcBox);
    async function loadSvc() {
      const { ok, data } = await api('GET', `/api/my/services?scope=upcoming&today=${today()}`);
      if (!ok || !data.linked) { svcBox.replaceChildren(); return; }
      const pend = data.items.filter((i) => i.status === 'solicitado');
      const marked = data.items.filter((i) => i.status === 'marcado');
      const t0 = today(); const t1 = addDays(t0, 1);
      const day = (i) => i.start_at.slice(0, 10);
      // Hoje inclui serviços que começaram antes e ainda estão a decorrer
      const hoje = marked.filter((i) => day(i) <= t0);
      const amanha = marked.filter((i) => day(i) === t1);
      const depois = marked.filter((i) => day(i) > t1).slice(0, 5);
      const WD = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
      const row = (i, showDate) => el('div', { class: 'today-svc' },
        el('a', { href: `#/eventos/${i.event_id}`, class: 'grow' },
          el('strong', {}, showDate ? `${WD[new Date(day(i) + 'T12:00:00').getDay()].slice(0, 3)} ${fmtD(i.start_at).slice(0, 5)} · ${fmtT(i.start_at)}` : `${day(i) < t0 ? `desde ${fmtD(i.start_at).slice(0, 5)}` : fmtT(i.start_at)}–${fmtT(i.end_at)}`),
          ` ${i.event_title}`,
          el('small', { class: 'muted' }, `${i.service_title || i.kind}${i.location ? ' · ' + i.location : ''}`)),
        AV.directionsBtn({ name: i.location, address: i.address, city: i.city, gps: i.gps }, 'ghost sm'),
        el('button', { class: 'ghost sm', onclick: () => expenseQuick(expBox, i.event_id) }, '+ Despesa'));
      const section = (title, items, empty, showDate, cls) => el('div', { class: 'card' + (cls ? ' ' + cls : '') },
        el('h2', {}, title, items.length ? el('span', { class: 'pill' + (cls ? ' accent' : '') }, ` ${items.length}`) : ''),
        items.length ? el('div', {}, ...items.map((i) => row(i, showDate))) : el('p', { class: 'muted' }, empty));
      svcBox.replaceChildren(
        pend.length ? el('a', { class: 'card today-alert', href: '#/meus-servicos' }, `⚠ ${pend.length} pedido(s) de serviço à espera da sua resposta ›`) : '',
        section('Hoje', hoje, 'Sem serviços hoje.', false, 'today-now'),
        section(`Amanhã · ${WD[new Date(t1 + 'T12:00:00').getDay()]} ${fmtD(t1).slice(0, 5)}`, amanha, 'Sem serviços amanhã.', false),
        section('Próximos serviços', depois, 'Sem mais serviços marcados.', true),
        depois.length ? el('a', { class: 'link-btn', href: '#/meus-servicos' }, 'Ver todos os meus serviços ›') : '');
    }
    loadSvc();
  }

  // ---------------- Página: Horas ----------------
  async function hoursView() {
    const addBtn = el('button', { class: 'btn' }, '+ Registar horas');
    setTitle('Livro de ponto & horas', [addBtn]);
    let tab = isMgr() && ctx.state.query.get('scope') === 'team' ? 'team' : 'mine';
    let from = `${today().slice(0, 7)}-01`; let to = today();
    const formBox = el('div'); const box = el('div');
    const clock = await clockCard(() => load());
    const items = [['mine', 'Os meus registos'], ['banco', 'Banco de horas']];
    if (isMgr()) items.splice(1, 0, ['team', 'Equipa']);
    const bar = tabsBar(items, tab, (v) => { tab = v; load(); });
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    view.append(clock, formBox, bar, period, box);
    addBtn.addEventListener('click', () => timeForm(formBox, null, load));

    function entryRow(t, data, selectable, chk) {
      const mine = t.person_id === data.myPersonId;
      const canEdit = !t.invoice_id && (isMgr() || (mine && (Date.now() - new Date(t.start_at).getTime()) < 7 * 864e5));
      const acts = el('div', { class: 'my-actions' });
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
          el('strong', {}, t.end_at ? hm(t.minutes) : '…'), el('span', { class: 'muted' }, ` · ${fmtT(t.start_at)}–${t.end_at ? fmtT(t.end_at) : '…'}${t.break_minutes ? ` · pausa ${t.break_minutes} min` : ''} · ${t.activity ? `${ACT_ICON[t.activity] || ''} ${ACT_LABEL[t.activity]}` : KIND_T[t.kind]}${t.vehicle ? ' · ' + t.vehicle : ''}`),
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
          el('span', { class: 'muted' }, ` · ${done.length} registo(s)`)),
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
        el('td', {}, hm(p.planned)), el('td', {}, hm(p.worked)),
        el('td', {}, p.expected === null ? el('span', { class: 'muted' }, '—') : `${hm(p.expected)} (${p.workdays} d.)`),
        el('td', {}, p.balance === null ? '' : el('strong', { class: p.balance < 0 ? 'neg' : 'pos' }, (p.balance > 0 ? '+' : '') + hm(p.balance))))));
      const TYPE_T = { funcionario: 'Funcionário', freelancer: 'Freelancer', prestador: 'Prestador' };
      const exportCsv = () => exportTable(`banco-horas_${data.month}`, [{ name: 'Banco de horas', title: `Banco de horas — ${data.month.slice(5)}/${data.month.slice(0, 4)}`,
        subtitle: 'Esperado = horas semanais ÷ 5 × dias úteis (sem ausências aprovadas). Saldo = registado − esperado.',
        columns: [{ header: 'Pessoa', type: 'text', total: 'label' }, { header: 'Tipo', type: 'text' }, { header: 'Planeado', type: 'duration', total: 'sum' },
          { header: 'Registado', type: 'duration', total: 'sum' },
          { header: 'Dias úteis', type: 'int' }, { header: 'Esperado', type: 'duration', total: 'sum' }, { header: 'Saldo (h)', type: 'hours', total: 'sum' }],
        rows: rows.map((p) => [p.name, TYPE_T[p.type] || p.type, p.planned, p.worked, p.expected === null ? null : p.workdays, p.expected, p.balance === null ? null : Math.round((p.balance / 60) * 100) / 100]) }]);
      box.replaceChildren(el('div', { class: 'card' },
        el('div', { class: 'toolbar' }, el('h2', { class: 'grow' }, 'Banco de horas'), monthSel, el('button', { class: 'ghost', onclick: exportCsv }, '⬇ Excel'), printBtn()),
        el('p', { class: 'muted' }, 'Esperado = horas semanais contratadas ÷ 5 × dias úteis do mês (sem fins de semana e sem ausências aprovadas). Saldo = registado − esperado. Defina as horas semanais na ficha da pessoa.'),
        rows.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['Pessoa', 'Planeado', 'Registado', 'Esperado', 'Saldo'].map((h) => el('th', {}, h)))), tbody))
          : el('p', { class: 'muted' }, 'Sem dados.')));
    }

    function load() { return tab === 'banco' ? loadBank() : loadEntries(); }
    load();
  }

  // ---------------- Despesas: formulário e linha (partilhados) ----------------
  const EXP_ICON = { combustivel: '⛽', portagens: '🛣', km: '🚗', refeicao: '🍽', alojamento: '🛏', transporte: '🚆', estacionamento: '🅿', material: '🧰', outro: '•' };
  let EXP_CATS = [['combustivel', 'Combustível'], ['portagens', 'Portagens'], ['km', 'Quilómetros'], ['refeicao', 'Refeição'], ['alojamento', 'Alojamento'], ['transporte', 'Transporte'], ['estacionamento', 'Estacionamento'], ['material', 'Material'], ['outro', 'Outro']];
  const catLabel = (c) => (EXP_CATS.find(([k]) => k === c) || [, c])[1];

  // Reduz fotografias antes de enviar (telemóveis fracos / dados móveis): máx. 1600 px, JPEG
  function shrinkImage(file, max = 1600, quality = 0.8) {
    return new Promise((resolve) => {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 350 * 1024) { resolve(file); return; }
      const fr = new FileReader();
      fr.onerror = () => resolve(file);
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => resolve(file);
        img.onload = () => {
          const k = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((b) => resolve(b && b.size < file.size ? b : file), 'image/jpeg', quality);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  async function expenseForm(box, x, done, preset = {}) {
    const [opt, services] = await Promise.all([api('GET', '/api/expenses/options'), myServiceOptions()]);
    if (!opt.ok) { box.replaceChildren(errorBox(opt.data.message)); return; }
    const o = opt.data;
    EXP_CATS = o.allCategories;
    const evMap = new Map(services.map((sv) => [sv.event_id, `${sv.code} · ${sv.event_title}`]));
    for (const e of o.events || []) if (!evMap.has(e.id)) evMap.set(e.id, `${e.code} · ${e.title}`);
    const evId = x ? x.event_id : preset.event_id;
    if (evId && !evMap.has(evId)) evMap.set(evId, x && x.event_code ? `${x.event_code} · ${x.event_title}` : `Evento #${evId}`);
    const cats = isMgr() ? o.allCategories : o.categories;
    let cat = x ? x.category : (cats.some(([c]) => c === 'refeicao') ? 'refeicao' : cats[0][0]);
    const f = {
      spent_on: inp('date', x ? x.spent_on : today(), { max: today() }),
      km: inp('number', x && x.km !== null ? x.km : '', { min: '0', step: '0.1', inputmode: 'decimal' }),
      amount: inp('number', x ? x.amount : '', { min: '0', step: '0.01', inputmode: 'decimal', placeholder: '0,00' }),
      event_id: sel([...evMap], evId || '', '— nenhum —'),
      description: inp('text', x ? x.description || '' : '', { maxlength: '300', placeholder: 'Ex.: almoço da equipa na montagem' }),
    };
    const catBox = el('div', { class: 'chips' });
    const kmField = field('Quilómetros', f.km);
    const photoReq = el('small', {});
    const syncCat = () => {
      catBox.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === cat));
      kmField.hidden = cat !== 'km';
      f.amount.placeholder = cat === 'km' ? 'vazio = km × valor/km' : '0,00';
      const need = o.photoRequired.includes(cat);
      photoReq.textContent = need ? ' — obrigatória' : ' — opcional';
      photoReq.className = need ? 'req' : 'muted';
    };
    for (const [v, l] of cats) {
      const c = el('button', { type: 'button', class: 'chip', 'data-v': v }, `${EXP_ICON[v] || ''} ${l}`);
      c.addEventListener('click', () => { cat = v; syncCat(); });
      catBox.append(c);
    }
    let fileId = x ? x.file_id : null;
    const thumb = el('div', { class: 'receipt-thumb' }, x && x.file_id ? el('a', { href: `/api/files/${x.file_id}`, target: '_blank', rel: 'noopener' }, `📎 ${x.file_name || 'Recibo'}`) : '');
    const cam = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden-file' });
    const gal = el('input', { type: 'file', accept: 'image/*,.pdf', class: 'hidden-file' });
    const status = el('small', { class: 'muted' });
    async function sendFile(file) {
      if (!file) return;
      status.textContent = 'A preparar…';
      const blob = await shrinkImage(file);
      const name = blob !== file ? file.name.replace(/\.[^.]+$/, '') + '.jpg' : file.name;
      const r = await AV.upload(`/api/files?scope=expense&name=${encodeURIComponent(name || 'recibo.jpg')}`, blob, (p) => { status.textContent = `A enviar… ${p}%`; });
      if (!r.ok) { status.textContent = r.data.message; return; }
      fileId = r.data.id; status.textContent = '✔ Foto guardada';
      thumb.replaceChildren();
      if (blob.type && blob.type.startsWith('image/')) {
        const fr = new FileReader();
        fr.onload = () => thumb.replaceChildren(el('img', { src: fr.result, alt: 'Recibo' }));
        fr.readAsDataURL(blob);
      } else thumb.replaceChildren(el('span', {}, `📎 ${name}`));
    }
    cam.addEventListener('change', () => sendFile(cam.files[0]));
    gal.addEventListener('change', () => sendFile(gal.files[0]));
    const msg = el('div', { class: 'msg error', hidden: '' });
    const save = el('button', { type: 'submit', class: 'btn big' }, 'Guardar despesa');
    const form = el('form', { class: 'card form inline-form expense-form', novalidate: '' },
      el('h3', {}, x ? 'Editar despesa' : '🧾 Nova despesa'),
      el('label', { class: 'lbl' }, 'Tipo'), catBox,
      el('div', { class: 'photo-row' },
        el('label', { class: 'lbl' }, 'Foto da fatura', photoReq),
        el('div', { class: 'photo-btns' },
          el('button', { type: 'button', class: 'btn', onclick: () => cam.click() }, '📷 Tirar foto'),
          el('button', { type: 'button', class: 'ghost', onclick: () => gal.click() }, '🖼 Galeria / PDF')),
        cam, gal, status, thumb),
      el('div', { class: 'grid2' }, field('Valor (€)', f.amount), kmField, field('Data', f.spent_on), field('Evento', f.event_id), field('Descrição', f.description, true)),
      msg,
      el('div', { class: 'form-actions' }, save, el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (o.photoRequired.includes(cat) && !fileId) { msg.textContent = 'Esta despesa precisa da fotografia da fatura.'; msg.hidden = false; return; }
      save.disabled = true;
      const body = { spent_on: f.spent_on.value, category: cat, km: f.km.value, amount: f.amount.value, event_id: f.event_id.value || null, description: f.description.value, file_id: fileId };
      if (preset.person_id) body.person_id = preset.person_id;
      const r = x ? await api('PUT', `/api/expenses/${x.id}`, body) : await api('POST', '/api/expenses', body);
      save.disabled = false;
      if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
      box.replaceChildren(); toast('Despesa enviada para aprovação'); if (done) done();
    });
    box.replaceChildren(form); syncCat();
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const expenseQuick = (box, eventId) => expenseForm(box, null, null, { event_id: eventId || null });

  function expenseRow(x, data, reload, edit, showPerson) {
    const mine = x.person_id === data.myPersonId;
    const acts = el('div', { class: 'my-actions' }, pill(STATUS_X, x.status));
    if (x.invoice_id) acts.append(el('span', { class: 'pill accent' }, 'Faturada'));
    if (data.canManage && x.status === 'pendente' && (!mine || lvl() >= 80)) {
      acts.append(el('button', { class: 'btn sm', onclick: async () => { const r = await api('POST', `/api/expenses/${x.id}/decide`, { approve: true }); toast(r.ok ? 'Aprovada' : r.data.message); reload(); } }, 'Aprovar'),
        el('button', { class: 'ghost sm', onclick: async () => { const note = window.prompt('Motivo (enviado à pessoa):'); if (note === null) return; const r = await api('POST', `/api/expenses/${x.id}/decide`, { approve: false, note }); toast(r.ok ? 'Recusada' : r.data.message); reload(); } }, 'Recusar'));
    }
    if (data.canPay && x.status === 'aprovada' && !x.invoice_id) {
      acts.append(el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Marcar como reembolsada/paga?')) return; const r = await api('POST', `/api/expenses/${x.id}/paid`); toast(r.ok ? 'Marcada como paga' : r.data.message); reload(); } }, 'Marcar paga'));
    }
    if (!x.invoice_id && (data.canManage || (mine && x.status === 'pendente'))) {
      acts.append(el('button', { class: 'link-btn', onclick: () => edit(x) }, 'Editar'),
        el('button', { class: 'link-btn', onclick: async () => { if (!window.confirm('Apagar esta despesa?')) return; const r = await api('DELETE', `/api/expenses/${x.id}`); toast(r.ok ? 'Apagada' : r.data.message); reload(); } }, 'Apagar'));
    }
    const isImg = x.file_mime && x.file_mime.startsWith('image/');
    return el('div', { class: 'my-svc' + (x.status === 'rejeitada' ? ' declined' : '') },
      x.file_id && isImg ? el('a', { class: 'exp-photo', href: `/api/files/${x.file_id}`, target: '_blank', rel: 'noopener' }, el('img', { src: `/api/files/${x.file_id}`, alt: 'Recibo', loading: 'lazy' }))
        : el('div', { class: 'my-date' }, el('strong', {}, x.spent_on.slice(8, 10)), el('span', {}, `${x.spent_on.slice(5, 7)}/${x.spent_on.slice(2, 4)}`)),
      el('div', { class: 'grow' },
        showPerson ? el('strong', {}, x.person + ' ') : '',
        el('strong', {}, eur(x.amount)), el('span', { class: 'muted' }, ` · ${EXP_ICON[x.category] || ''} ${catLabel(x.category)}${x.km ? ` · ${num(x.km)} km` : ''} · ${fmtD(x.spent_on)}`),
        x.description ? el('div', {}, x.description) : '',
        x.event_code && !data.hideEvent ? el('div', {}, el('a', { href: `#/eventos/${x.event_id}` }, `${x.event_code} · ${x.event_title}`)) : '',
        x.file_id ? (isImg ? '' : el('div', {}, el('a', { href: `/api/files/${x.file_id}`, target: '_blank', rel: 'noopener' }, `📎 ${x.file_name || 'Recibo'}`))) : el('div', { class: 'muted' }, 'Sem recibo'),
        x.decision_note ? el('div', { class: 'muted' }, `${x.decided_by || ''}: “${x.decision_note}”`) : ''),
      acts);
  }

  // ---------------- Página: Despesas ----------------
  async function expensesView() {
    const addBtn = el('button', { class: 'btn' }, '+ Nova despesa');
    setTitle('Despesas', [addBtn]);
    let tab = isMgr() && ctx.state.query.get('scope') === 'team' ? 'team' : 'mine'; let from = addDays(today(), -90); let to = today();
    const formBox = el('div'); const box = el('div');
    const items = [['mine', 'As minhas']];
    if (isMgr()) items.push(['pending', 'Por aprovar'], ['team', 'Equipa']);
    const bar = tabsBar(items, tab, (v) => { tab = v; load(); });
    const period = periodPicker(from, to, (a, b) => { from = a; to = b; load(); });
    view.append(formBox, bar, period, box);

    const expenseFormHere = (x) => expenseForm(formBox, x, load);
    addBtn.addEventListener('click', () => expenseFormHere(null));

    async function load() {
      period.hidden = tab === 'pending';
      const { ok, data } = await api('GET', `/api/expenses?scope=${tab}&from=${from}&to=${to}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      const total = data.expenses.filter((x) => x.status !== 'rejeitada').reduce((s, x) => s + x.amount, 0);
      const rows = data.expenses.map((x) => expenseRow(x, data, load, expenseFormHere, tab !== 'mine'));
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
          el('td', {}, eur(p.amount_work), p.overtime_hours ? el('div', { class: 'muted' }, `inclui ${String(p.overtime_hours).replace('.', ',')} h extra (${eur(p.amount_overtime)})`) : ''), el('td', {}, eur(p.amount_expenses)), el('td', {}, el('strong', {}, eur(p.total))), el('td', {}, go));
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

  // ---------------- No ecrã do evento: despesas e horas ----------------
  function eventMoneyCard(eventId) {
    const wrap = el('div');
    const formBox = el('div');
    const expCard = el('div', { class: 'card' });
    const hrsCard = el('div', { class: 'card' });
    wrap.append(formBox, expCard);
    if (isMgr()) wrap.append(hrsCard);
    const addBtn = el('button', { class: 'btn sm', onclick: () => expenseForm(formBox, null, loadExp, { event_id: eventId }) }, '+ Despesa');

    async function loadExp() {
      const { ok, data } = await api('GET', `/api/expenses?event=${eventId}&scope=${isMgr() ? 'team' : 'mine'}`);
      if (!ok) { expCard.replaceChildren(errorBox(data.message)); return; }
      data.hideEvent = true;
      const list = data.expenses;
      const pend = list.filter((x) => x.status === 'pendente');
      const approved = list.filter((x) => ['aprovada', 'paga'].includes(x.status)).reduce((s, x) => s + x.amount, 0);
      const head = el('div', { class: 'section-head' }, el('h2', {}, isMgr() ? `Despesas da equipa${list.length ? ` (${list.length})` : ''}` : 'As minhas despesas'), addBtn);
      const tools = [];
      if (isMgr() && list.length) {
        if (pend.length) {
          tools.push(el('button', { class: 'btn sm', onclick: async () => {
            if (!window.confirm(`Aprovar as ${pend.length} despesa(s) pendentes?`)) return;
            const r = await api('POST', '/api/expenses/decide-bulk', { ids: pend.map((x) => x.id), approve: true });
            toast(r.ok ? `${r.data.count} aprovada(s)` : r.data.message); loadExp();
          } }, `✔ Aprovar todas (${pend.length})`));
        }
        tools.push(el('a', { class: 'ghost sm', href: `#/eventos/${eventId}/despesas` }, '📄 Relatório PDF'),
          el('a', { class: 'ghost sm', href: `/api/events/${eventId}/expenses.zip`, download: '' }, '⬇ Excel + fotos (ZIP)'));
      }
      expCard.replaceChildren(head,
        list.length ? el('div', { class: 'sum-line' }, 'Aprovado: ', el('strong', {}, eur(approved)), pend.length ? el('span', { class: 'pill warn' }, ` ${pend.length} por aprovar`) : (isMgr() ? el('span', { class: 'pill on' }, ' tudo decidido ✔') : '')) : '',
        tools.length ? el('div', { class: 'toolbar wrap' }, ...tools) : '',
        list.length ? el('div', {}, ...list.map((x) => expenseRow(x, data, loadExp, (y) => expenseForm(formBox, y, loadExp), isMgr()))) : el('p', { class: 'muted' }, 'Sem despesas neste evento.'));
    }

    async function loadHrs() {
      const { ok, data } = await api('GET', `/api/time?scope=team&event=${eventId}`);
      if (!ok) { hrsCard.replaceChildren(errorBox(data.message)); return; }
      const done = data.entries.filter((t) => t.end_at);

      const byP = new Map();
      for (const t of done) { if (t.status === 'rejeitado') continue; const k = t.person; byP.set(k, (byP.get(k) || 0) + t.minutes); }
      hrsCard.replaceChildren(el('div', { class: 'section-head' }, el('h2', {}, 'Horas da equipa'),
        el('a', { class: 'ghost sm', href: '#/horas' }, 'Corrigir horas ›')),
        done.length ? el('div', { class: 'hours-sum' }, ...[...byP].sort((a, b) => b[1] - a[1]).map(([n, m]) => el('div', {}, el('span', {}, n), el('strong', {}, hm(m)))))
          : el('p', { class: 'muted' }, 'Ainda sem horas registadas neste evento.'),
        data.entries.length ? el('details', {}, el('summary', {}, `Ver registos (${data.entries.length})`),
          ...data.entries.map((t) => el('div', { class: 'mini-row' }, el('span', {}, `${t.person} · ${fmtD(t.start_at).slice(0, 5)} ${fmtT(t.start_at)}–${t.end_at ? fmtT(t.end_at) : '…'}`),
            el('span', {}, t.end_at ? hm(t.minutes) : 'em curso')))) : '');
    }
    loadExp(); if (isMgr()) loadHrs();
    return wrap;
  }

  // Relatório de despesas do evento (para imprimir / guardar PDF, com as fotografias)
  async function eventExpensesReport(eventId) {
    const { ok, data } = await api('GET', `/api/events/${eventId}/expenses-report`);
    if (!ok) { setTitle('Despesas'); view.append(errorBox(data.message)); return; }
    const e = data.event;
    setTitle(`Despesas · ${e.code}`, [el('a', { class: 'ghost', href: `#/eventos/${eventId}` }, '‹ Evento'), printBtn(),
      el('a', { class: 'ghost', href: `/api/events/${eventId}/expenses.zip`, download: '' }, '⬇ Excel + fotos')]);
    const cat = (c) => (data.categories.find(([k]) => k === c) || [, c])[1];
    const people = [...new Set(data.expenses.map((x) => x.person))];
    view.append(
      data.pending ? el('div', { class: 'card today-alert no-print' }, `⚠ Ainda há ${data.pending} despesa(s) por aprovar. O relatório mostra o estado actual.`) : '',
      el('div', { class: 'card invoice-doc' },
        el('div', { class: 'inv-head' }, el('div', {}, el('h2', {}, 'Relatório de despesas'), el('div', { class: 'muted' }, `${data.company} · ${e.code} — ${e.title}`)),
          el('div', { class: 'muted' }, `${fmtD(e.start_d)} a ${fmtD(e.end_d)}`, e.client ? el('div', {}, e.client) : '', e.location ? el('div', {}, e.location) : '')),
        el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['N.º', 'Data', 'Pessoa', 'Categoria', 'Descrição', 'Valor', 'Estado'].map((h) => el('th', {}, h)))),
          el('tbody', {}, ...data.expenses.map((x, i) => el('tr', {}, el('td', {}, String(i + 1)), el('td', {}, fmtD(x.spent_on)), el('td', {}, x.person), el('td', {}, cat(x.category) + (x.km ? ` (${num(x.km)} km)` : '')),
            el('td', {}, x.description || ''), el('td', {}, eur(x.amount)), el('td', {}, pill(STATUS_X, x.status)))))),
        el('div', { class: 'inv-totals' },
          ...people.map((p) => el('div', {}, el('span', {}, p), el('span', {}, eur(data.expenses.filter((x) => x.person === p && ['aprovada', 'paga'].includes(x.status)).reduce((s, x) => s + x.amount, 0))))),
          el('div', { class: 'grand' }, el('span', {}, 'Total aprovado'), el('span', {}, eur(data.totals.aprovado))),
          data.totals.pendente ? el('div', {}, el('span', { class: 'muted' }, 'Por aprovar'), el('span', { class: 'muted' }, eur(data.totals.pendente))) : ''),
        el('h3', {}, 'Faturas'),
        el('div', { class: 'receipts' }, ...data.expenses.filter((x) => x.file_id).map((x) => {
          const i = data.expenses.indexOf(x) + 1;
          const cap = el('figcaption', {}, `N.º ${i} · ${x.person} · ${fmtD(x.spent_on)} · ${cat(x.category)} · ${eur(x.amount)}`);
          return el('figure', {}, x.file_mime && x.file_mime.startsWith('image/') ? el('img', { src: `/api/files/${x.file_id}`, alt: `Fatura ${i}` })
            : el('a', { href: `/api/files/${x.file_id}`, target: '_blank', rel: 'noopener' }, `📎 ${x.file_name || 'PDF'} (abrir)`), cap);
        }))));
  }

  // ---------------- Aprovar (tudo o que está pendente num só ecrã; pensado para o telemóvel) ----------------
  async function approveView() {
    setTitle('Aprovar');
    if (!isMgr()) { view.append(errorBox('Só para responsáveis.')); return; }
    const xBox = el('div', { class: 'card' }); const aBox = el('div', { class: 'card' });
    const formBox = el('div');
    view.append(formBox, xBox, aBox);
    const note = () => { const n = window.prompt('Motivo (enviado à pessoa):'); return n; };

    async function loadX() {
      const { ok, data } = await api('GET', '/api/expenses?scope=pending');
      if (!ok) { xBox.replaceChildren(errorBox(data.message)); return; }
      const list = data.expenses.filter((x) => x.person_id !== data.myPersonId || lvl() >= 80);
      xBox.replaceChildren(el('div', { class: 'section-head' }, el('h2', {}, `🧾 Despesas (${list.length})`),
        list.length ? el('button', { class: 'btn sm', onclick: async () => {
          if (!window.confirm(`Aprovar ${list.length} despesa(s), ${eur(list.reduce((sum, x) => sum + x.amount, 0))}?`)) return;
          const r = await api('POST', '/api/expenses/decide-bulk', { ids: list.map((x) => x.id), approve: true }); toast(r.ok ? `${r.data.count} aprovada(s)` : r.data.message); loadX();
        } }, '✔ Aprovar todas') : ''),
        list.length ? el('div', {}, ...list.slice(0, 60).map((x) => expenseRow(x, data, loadX, (y) => expenseForm(formBox, y, loadX), true)))
          : el('p', { class: 'muted' }, 'Nada por aprovar. 👍'));
    }
    async function loadA() {
      const { ok, data } = await api('GET', '/api/absences?scope=pending');
      if (!ok) { aBox.replaceChildren(errorBox(data.message)); return; }
      const list = data.absences.filter((a) => a.person_id !== data.myPersonId || lvl() >= 80);
      const K = Object.fromEntries(data.kinds);
      aBox.replaceChildren(el('h2', {}, `🏖 Férias e ausências (${list.length})`),
        list.length ? el('div', {}, ...list.map((a) => el('div', { class: 'appr-row' },
          el('div', { class: 'grow' }, el('strong', {}, a.person), el('small', { class: 'muted' }, ` ${K[a.kind] || a.kind}`),
            el('small', { class: 'block' }, a.start_date === a.end_date ? fmtD(a.start_date) : `${fmtD(a.start_date)} → ${fmtD(a.end_date)}`, ` · ${a.half_day ? '½' : a.workdays} dia(s) úteis`),
            a.note ? el('small', { class: 'block muted' }, `“${a.note}”`) : ''),
          el('div', { class: 'appr-btns' },
            el('button', { class: 'btn sm', onclick: async () => { const r = await api('POST', `/api/absences/${a.id}/decide`, { approve: true }); toast(r.ok ? 'Aprovado' : r.data.message); loadA(); } }, '✔'),
            el('button', { class: 'ghost sm', onclick: async () => { const n = note(); if (n === null) return; const r = await api('POST', `/api/absences/${a.id}/decide`, { approve: false, note: n }); toast(r.ok ? 'Recusado' : r.data.message); loadA(); } }, '✖')))))
          : el('p', { class: 'muted' }, 'Nada por aprovar. 👍'));
    }
    loadX(); loadA();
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
  function statTable(title, file, rows, cols, periodLabel) {
    const card = el('div', { class: 'card' });
    let sortKey = cols[2] ? cols[2][0] : cols[0][0]; let dir = -1;
    const fmtCell = (k, v) => (typeof v === 'number' ? (k === 'hours' || k === 'approved' ? `${num(v)} h` : k === 'km' ? num(v, 0) : num(v, 1)) : v);
    function draw() {
      const sorted = [...rows].sort((a, b) => (typeof a[sortKey] === 'number' ? (a[sortKey] - b[sortKey]) : String(a[sortKey]).localeCompare(String(b[sortKey]))) * dir);
      const tot = {}; for (const [k] of cols.slice(1)) tot[k] = rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
      const TYPE = { hours: 'hours', approved: 'hours', km: 'int', name: 'text' };
      const exportCsv = () => exportTable(`estatisticas_${file}`, [{ name: title, title: `Estatísticas — ${title.toLowerCase()}`, subtitle: periodLabel ? periodLabel() : '',
        columns: cols.map(([k, h], i) => ({ header: h, type: TYPE[k] || (i === 0 ? 'text' : 'int'), total: i === 0 ? 'label' : 'sum' })),
        rows: sorted.map((r) => cols.map(([k]) => r[k])) }]);
      card.replaceChildren(el('div', { class: 'toolbar' }, el('h2', { class: 'grow' }, title), el('button', { class: 'ghost no-print', onclick: exportCsv }, '⬇ Excel')),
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
    // Um só Excel com todas as tabelas das estatísticas (uma folha por tema)
    function exportAll(data) {
      const per = `${fmtD(from)} a ${fmtD(to)}`;
      const T = (k) => ({ hours: 'hours', approved: 'hours' }[k] || 'int');
      const simple = (name, title, h1, h2, rows, type = 'int') => ({ name, title, subtitle: per,
        columns: [{ header: h1, type: 'text', total: 'label' }, { header: h2, type, total: 'sum' }], rows: rows.map((r) => [r.k, r.n]) });
      const P = [['name', 'Pessoa'], ['days', 'Dias trabalhados'], ['hours', 'Horas'], ['events', 'Eventos'], ['event_days', 'Dias de evento'], ['km', 'Km conduzidos']];
      const D = [['name', 'Departamento'], ['people', 'Pessoas'], ['days', 'Dias com trabalho'], ['person_days', 'Dias-pessoa'], ['hours', 'Horas'], ['events', 'Eventos'], ['event_days', 'Dias de evento'], ['km', 'Km']];
      const tab = (name, title, cols, rows) => ({ name, title, subtitle: per,
        columns: cols.map(([k, h], i) => ({ header: h, type: i === 0 ? 'text' : T(k), total: i === 0 ? 'label' : 'sum' })), rows: rows.map((r) => cols.map(([k]) => r[k])) });
      exportTable(`estatisticas_${from}_${to}`, [
        tab('Por pessoa', 'Estatísticas por pessoa', P, data.people),
        tab('Por departamento', 'Estatísticas por departamento', D, data.departments),
        simple('Eventos por mês', 'Eventos por mês', 'Mês', 'Eventos', data.byMonth),
        simple('Clientes', 'Clientes com mais eventos', 'Cliente', 'Eventos', data.topClients),
        simple('Km por mês', 'Quilómetros por mês', 'Mês', 'Km', data.kmByMonth),
        simple('Km por viatura', 'Quilómetros por viatura', 'Viatura', 'Km', data.kmByVehicle),
        simple('Despesas', 'Despesas aprovadas por categoria', 'Categoria', 'Valor', data.expByCat, 'money'),
      ]);
    }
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
          [['name', 'Pessoa'], ['days', 'Dias trabalhados'], ['hours', 'Horas'], ['events', 'Eventos'], ['event_days', 'Dias de evento'], ['km', 'Km conduzidos']], () => `${fmtD(from)} a ${fmtD(to)}`),
        statTable('Por departamento', 'departamentos', data.departments,
          [['name', 'Departamento'], ['people', 'Pessoas'], ['days', 'Dias com trabalho'], ['person_days', 'Dias-pessoa'], ['hours', 'Horas'], ['events', 'Eventos'], ['event_days', 'Dias de evento'], ['km', 'Km']], () => `${fmtD(from)} a ${fmtD(to)}`),
        el('div', { class: 'toolbar no-print' }, el('span', { class: 'muted grow' }, 'Exportar dados do período:'),
          el('button', { class: 'btn', onclick: () => exportAll(data) }, '⬇ Estatísticas completas (Excel)'),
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
          el('tbody', {}, ...data.people.map((p) => el('tr', {}, el('td', {}, p.name), el('td', {}, num(p.hours, 2)), el('td', {}, String(p.days)), el('td', {}, eur(p.cost)))))) : '',
        el('p', { class: 'muted small' }, 'Planeado = duração dos serviços marcados × valor/hora. Registado = horas registadas × valor/hora (ou dias × valor/dia).'));
    });
    return card;
  }

  window.AV_MONEY = { timeForm, clockCard, costsCard, kmForm, hm, eventMoneyCard, expenseQuick, pushCard, shrinkImage };
  return [
    [/^hoje$/, todayView],
    [/^aprovar$/, approveView],
    [/^horas$/, hoursView],
    [/^despesas$/, expensesView],
    [/^faturacao$/, billingView],
    [/^faturacao\/(\d+)$/, (m) => invoiceView(Number(m[1]))],
    [/^estatisticas$/, statsView],
    [/^eventos\/(\d+)\/despesas$/, (m) => eventExpensesReport(Number(m[1]))],
    [/^quilometros$/, kmView],
  ];
});
