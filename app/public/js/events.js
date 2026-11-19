'use strict';
// AVCREW — Eventos & serviços, escalas, viaturas e "Os meus serviços"
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, toast, errorBox, debounce, getOptions, ensureDatalist } = ctx;
  let META = null;

  const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const fmtD = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
  const fmtT = (s) => (s ? s.slice(11, 16) : '');
  const fmtRange = (a, b) => {
    if (!a) return '';
    const wd = WD[new Date(a.slice(0, 10) + 'T12:00:00').getDay()];
    return a.slice(0, 10) === (b || '').slice(0, 10)
      ? `${wd} ${fmtD(a)} · ${fmtT(a)}–${fmtT(b)}`
      : `${wd} ${fmtD(a)} ${fmtT(a)} → ${fmtD(b)} ${fmtT(b)}`;
  };
  const lbl = (list, v) => (list.find(([k]) => k === v) || [, v || ''])[1];
  const STATUS_CLASS = { proposta: '', confirmado: 'on', concluido: 'accent', cancelado: 'off' };
  const A_CLASS = { solicitado: 'warn', marcado: 'on', rejeitado: 'off', cancelado: '' };

  async function meta() {
    if (!META) {
      const { ok, data } = await api('GET', '/api/events-meta');
      META = ok ? data : { statuses: [], kinds: [], assignmentStatuses: [], departments: [], managers: [], eventTypes: [] };
    }
    return META;
  }

  function field(labelText, input, wide) {
    if (input.id === undefined || !input.id) input.id = 'x' + Math.random().toString(36).slice(2, 8);
    return el('div', { class: 'field' + (wide ? ' wide' : '') }, el('label', { for: input.id }, labelText), input);
  }
  function select(options, value, placeholder) {
    const s = el('select', {}, placeholder !== undefined ? el('option', { value: '' }, placeholder) : '',
      ...options.map(([v, l]) => el('option', { value: String(v) }, l)));
    s.value = value === null || value === undefined ? '' : String(value);
    return s;
  }
  const input = (type, value, attrs = {}) => { const i = el('input', { type, ...attrs }); i.value = value ?? ''; return i; };

  // ======================= LISTA DE EVENTOS =======================
  async function eventsList() {
    const m = await meta();
    if (!m.canManage) { setTitle('Eventos'); view.append(errorBox('Sem permissão. Veja os seus serviços em “Os meus serviços”.')); return; }
    setTitle('Eventos & serviços', [el('a', { class: 'btn', href: '#/eventos/novo' }, '+ Evento')]);
    const params = { q: '', scope: 'upcoming', status: '', page: 1 };
    const search = el('input', { class: 'search', type: 'search', placeholder: 'Pesquisar por nome, código, cliente, local…', 'aria-label': 'Pesquisar' });
    const scope = select([['upcoming', 'Próximos e a decorrer'], ['past', 'Passados'], ['all', 'Todos']], 'upcoming');
    const status = select(m.statuses, '', 'Estado: todos');
    search.addEventListener('input', debounce(() => { params.q = search.value; params.page = 1; load(); }, 250));
    scope.addEventListener('change', () => { params.scope = scope.value; params.page = 1; load(); });
    status.addEventListener('change', () => { params.status = status.value; params.page = 1; load(); });
    const box = el('div');
    view.append(el('div', { class: 'toolbar' }, search, scope, status), box);

    async function load() {
      const qs = new URLSearchParams({ ...params, today: localToday() });
      const { ok, data } = await api('GET', `/api/events?${qs}`);
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      if (!data.rows.length) {
        box.replaceChildren(el('div', { class: 'card empty-state' }, el('h2', {}, params.q ? 'Sem resultados' : 'Sem eventos'),
          el('p', {}, 'Crie um evento e depois acrescente os serviços e a equipa.'), el('a', { class: 'btn', href: '#/eventos/novo' }, '+ Evento')));
        return;
      }
      const tbody = el('tbody');
      for (const r of data.rows) {
        const team = r.needed
          ? el('span', { class: 'pill ' + (r.confirmed >= r.needed ? 'on' : 'warn') }, `${r.confirmed}/${r.needed}${r.pending ? ` · ${r.pending} pend.` : ''}`)
          : el('span', { class: 'muted' }, r.confirmed ? `${r.confirmed} marcados` : '—');
        const tr = el('tr', { tabindex: '0' },
          el('td', { class: 'first' }, r.title, el('div', { class: 'muted' }, `${r.code}${r.event_type ? ' · ' + r.event_type : ''}`)),
          el('td', {}, fmtRange(r.start_at, r.end_at)),
          el('td', {}, r.client || '—'),
          el('td', {}, [r.location, r.city].filter(Boolean).join(', ') || '—'),
          el('td', {}, team),
          el('td', {}, el('span', { class: 'pill ' + (STATUS_CLASS[r.status] || '') }, lbl(m.statuses, r.status))));
        const open = () => { location.hash = `#/eventos/${r.id}`; };
        tr.addEventListener('click', open);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
        tbody.append(tr);
      }
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      const prev = el('button', { class: 'ghost' }, '‹ Anterior'); prev.disabled = data.page <= 1;
      const next = el('button', { class: 'ghost' }, 'Seguinte ›'); next.disabled = data.page >= pages;
      prev.addEventListener('click', () => { params.page--; load(); });
      next.addEventListener('click', () => { params.page++; load(); });
      box.replaceChildren(el('div', { class: 'table-card' },
        el('div', { class: 'table-scroll' }, el('table', { class: 'data' },
          el('thead', {}, el('tr', {}, ...['Evento', 'Datas', 'Cliente', 'Local', 'Equipa', 'Estado'].map((h) => el('th', {}, h)))), tbody)),
        el('div', { class: 'pager' }, el('span', {}, `${data.total} evento${data.total === 1 ? '' : 's'}`), el('div', {}, prev, next))));
    }
    load();
  }

  // ======================= FORMULÁRIO DO EVENTO =======================
  async function eventForm(id) {
    const m = await meta();
    if (!m.canManage) { setTitle('Eventos'); view.append(errorBox('Sem permissão.')); return; }
    let ev = { status: 'proposta' };
    if (id) {
      const { ok, data } = await api('GET', `/api/events/${id}`);
      if (!ok) { setTitle('Evento'); view.append(errorBox(data.message)); return; }
      ev = data.event;
    }
    setTitle(id ? `Editar ${ev.code}` : 'Novo evento', [el('a', { class: 'ghost', href: id ? `#/eventos/${id}` : '#/eventos' }, '‹ Voltar')]);
    const [clients, locations, eventTypesDl] = await Promise.all([getOptions('clients'), getOptions('locations'), Promise.resolve()]);
    void eventTypesDl;

    const today = localToday();
    const f = {
      title: input('text', ev.title, { maxlength: '200' }),
      status: select(m.statuses, ev.status),
      event_type: input('text', ev.event_type, { maxlength: '60', list: 'dl-event-types', placeholder: 'ex.: Congresso, Concerto, Gala' }),
      client_id: select(clients.map((c) => [c.id, c.label]), ev.client_id, '—'),
      location_id: select([...locations.map((c) => [c.id, c.label]), ['__outro', '✎ Outro local (escrever)']], ev.location_id || (ev.place_name || ev.place_address ? '__outro' : ''), '—'),
      place_name: input('text', ev.place_name, { maxlength: '150', placeholder: 'Ex.: Quinta do Lago' }),
      place_address: input('text', ev.place_address, { maxlength: '255', placeholder: 'Morada completa (rua, n.º, localidade)' }),
      place_gps: input('text', ev.place_gps, { maxlength: '300', placeholder: 'Opcional: 38.7223, -9.1393 ou link do Google Maps' }),
      start_at: input('datetime-local', ev.start_at || `${today}T09:00`),
      end_at: input('datetime-local', ev.end_at || `${today}T23:00`),
      planner_id: select(m.managers.map((u) => [u.id, u.name]), ev.planner_id ?? (id ? null : ctx.state.me.id), '—'),
      manager_id: select(m.managers.map((u) => [u.id, u.name]), ev.manager_id, '—'),
      notes: el('textarea', {}),
    };
    f.notes.value = ev.notes || '';
    if (!document.getElementById('dl-event-types')) document.body.append(el('datalist', { id: 'dl-event-types' }, ...m.eventTypes.map((v) => el('option', { value: v }))));
    f.start_at.addEventListener('change', () => { if (!f.end_at.value || f.end_at.value < f.start_at.value) f.end_at.value = f.start_at.value.slice(0, 11) + '23:00'; });

    // Local manual: quando o local não está na lista da empresa
    const placeBox = el('div', { class: 'grid2 place-manual' }, field('Nome do local', f.place_name), field('Morada', f.place_address), field('GPS (coordenadas ou link)', f.place_gps, true),
      el('small', { class: 'hint wide' }, 'Dica: no Google Maps, carregue no sítio › Partilhar › Copiar link, e cole aqui. A equipa vê o botão "Obter direcções".'));
    const syncPlace = () => { placeBox.hidden = f.location_id.value !== '__outro'; };
    f.location_id.addEventListener('change', () => { syncPlace(); if (f.location_id.value === '__outro') f.place_name.focus(); });
    syncPlace();
    const msg = el('div', { class: 'msg error', hidden: '' });
    const save = el('button', { type: 'submit', class: 'btn' }, id ? 'Guardar alterações' : 'Criar evento');
    const del = id && m.canDelete ? el('button', { type: 'button', class: 'danger-btn' }, 'Apagar evento') : '';
    const form = el('form', { class: 'form', novalidate: '' },
      el('fieldset', {}, el('legend', {}, 'Evento'), el('div', { class: 'grid2' },
        field('Nome do evento *', f.title, true), field('Estado', f.status), field('Tipo de evento', f.event_type))),
      el('fieldset', {}, el('legend', {}, 'Quando e onde'), el('div', { class: 'grid2' },
        field('Início *', f.start_at), field('Fim *', f.end_at), field('Cliente', f.client_id), field('Local', f.location_id)),
        placeBox),
      el('fieldset', {}, el('legend', {}, 'Responsáveis'), el('div', { class: 'grid2' },
        field('Planeador', f.planner_id), field('Gestor de projeto', f.manager_id))),
      el('fieldset', {}, el('legend', {}, 'Notas'), el('div', { class: 'grid2' }, field('Notas internas', f.notes, true))),
      msg,
      el('div', { class: 'form-actions' }, save, el('a', { class: 'ghost', href: id ? `#/eventos/${id}` : '#/eventos' }, 'Cancelar'), el('span', { class: 'spacer' }), del));
    view.append(form);
    f.title.focus();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]));
      if (body.location_id === '__outro') body.location_id = ''; else { body.place_name = ''; body.place_address = ''; body.place_gps = ''; }
      save.disabled = true; msg.hidden = true;
      const { ok, data } = id ? await api('PUT', `/api/events/${id}`, body) : await api('POST', '/api/events', body);
      save.disabled = false;
      if (!ok) { msg.textContent = data.message; msg.hidden = false; return; }
      META = null;
      toast(id ? 'Evento guardado' : `Evento ${data.code} criado`);
      location.hash = `#/eventos/${id || data.id}`;
    });
    if (del) del.addEventListener('click', async () => {
      if (!window.confirm('Apagar este evento, com todos os serviços e escalas? Não há forma de recuperar. Para manter histórico, mude o estado para "Cancelado".')) return;
      const { ok, data } = await api('DELETE', `/api/events/${id}`);
      if (!ok) { msg.textContent = data.message; msg.hidden = false; return; }
      toast('Evento apagado'); location.hash = '#/eventos';
    });
  }

  // ======================= FICHA DO EVENTO =======================
  async function eventView(id) {
    const m = await meta();
    const { ok, data } = await api('GET', `/api/events/${id}`);
    if (!ok) { setTitle('Evento'); view.append(errorBox(data.message || 'Sem acesso a este evento.')); return; }
    const { event: ev, services, assignments, vehicles, canEdit } = data;
    setTitle(`${ev.code} · ${ev.title}`, [
      el('a', { class: 'ghost', href: canEdit ? '#/eventos' : '#/meus-servicos' }, '‹ Voltar'),
      canEdit ? el('a', { class: 'btn', href: `#/eventos/${id}/editar` }, 'Editar') : '',
    ].filter(Boolean));
    const reload = () => { view.replaceChildren(); eventView(id); };

    // ----- Resumo -----
    const info = (k, v) => (v ? el('div', {}, el('div', { class: 'muted' }, k), v) : '');
    view.append(el('div', { class: 'card ev-head' },
      el('div', { class: 'ev-title' },
        el('span', { class: 'pill ' + (STATUS_CLASS[ev.status] || '') }, lbl(m.statuses, ev.status)),
        ev.event_type ? el('span', { class: 'pill' }, ev.event_type) : '',
        el('span', { class: 'muted' }, ev.code)),
      el('div', { class: 'grid2 ev-info' },
        info('Datas', fmtRange(ev.start_at, ev.end_at)),
        info('Cliente', ev.client ? [ev.client, ev.client_phone, ev.client_email].filter(Boolean).join(' · ') : ''),
        info('Local', ev.location || ev.place_name || ev.place_address ? el('div', { class: 'place-line' },
          el('span', {}, ev.location ? [ev.location, ev.location_address, ev.location_city].filter(Boolean).join(', ') : [ev.place_name, ev.place_address].filter(Boolean).join(', ')),
          AV.directionsBtn(ev.location ? { name: ev.location, address: ev.location_address, postal: ev.location_postal, city: ev.location_city, gps: ev.location_gps }
            : { name: ev.place_name, address: ev.place_address, gps: ev.place_gps })) : ''),
        info('Contacto no local', ev.location_contact ? `${ev.location_contact}${ev.location_phone ? ' · ' + ev.location_phone : ''}` : ''),
        info('Planeador', ev.planner), info('Gestor de projeto', ev.manager)),
      ev.access_info ? el('div', { class: 'note-box' }, el('strong', {}, 'Acessos, cargas e descargas: '), ev.access_info) : '',
      ev.notes ? el('div', { class: 'note-box' }, el('strong', {}, 'Notas: '), ev.notes) : ''));

    // ----- Serviços & escalas -----
    const svcSection = el('div', { class: 'card' });
    const addSvc = canEdit ? el('button', { class: 'btn' }, '+ Serviço') : '';
    const svcFormBox = el('div');
    svcSection.append(el('div', { class: 'section-head' }, el('h2', {}, 'Serviços & equipa'), addSvc), svcFormBox);
    if (addSvc) addSvc.addEventListener('click', () => serviceForm(svcFormBox, ev, services, null, reload));

    const byParent = (pidv) => services.filter((s) => (s.parent_id || null) === pidv);
    const mainSvcs = byParent(null);
    if (!services.length) {
      svcSection.append(el('p', { class: 'muted' }, canEdit
        ? 'Ainda não há serviços. Crie por exemplo "Montagem", "Evento" e "Desmontagem", por departamento, e depois escale a equipa.'
        : 'Sem serviços.'));
    }
    for (const s of mainSvcs) {
      svcSection.append(serviceCard(s, false));
      for (const sub of byParent(s.id)) svcSection.append(serviceCard(sub, true));
    }
    view.append(svcSection);

    function serviceCard(s, isSub) {
      const list = assignments.filter((a) => a.service_id === s.id);
      const booked = list.filter((a) => a.status === 'marcado').length;
      const pending = list.filter((a) => a.status === 'solicitado').length;
      const card = el('div', { class: 'svc' + (isSub ? ' sub' : '') });
      const head = el('div', { class: 'svc-head' },
        el('div', {},
          el('span', { class: 'pill accent' }, lbl(m.kinds, s.kind)),
          s.department ? el('span', { class: 'pill' }, s.department) : '',
          el('strong', {}, ' ', s.title || ''),
          el('div', { class: 'muted' }, fmtRange(s.start_at, s.end_at))),
        el('div', { class: 'svc-count' },
          s.needed ? el('span', { class: 'pill ' + (booked >= s.needed ? 'on' : 'warn') }, `${booked}/${s.needed} marcados`) : '',
          pending ? el('span', { class: 'pill warn' }, `${pending} a aguardar`) : ''));
      card.append(head);
      if (s.notes) card.append(el('div', { class: 'muted svc-notes' }, s.notes));

      const people = el('div', { class: 'people' });
      for (const a of list) {
        const mineRow = data.myPersonId && a.person_id === data.myPersonId;
        const row = el('div', { class: 'person-row' + (mineRow ? ' mine' : '') + (['freelancer', 'prestador'].includes(a.person_type) ? ' fl' : '') },
          AV.avatar(a.person_id, a.name, a.photo_v, 'sm'),
          el('div', { class: 'grow' }, canEdit ? el('a', { href: `#/dados/people/${a.person_id}`, class: 'plain-link' }, el('strong', {}, a.name)) : el('strong', {}, a.name), ' ', AV.typeTag(a.person_type), el('div', { class: 'muted' },
            [a.role, a.phone, a.response_note ? `“${a.response_note}”` : ''].filter(Boolean).join(' · '))));
        if (canEdit) {
          const st = select(m.assignmentStatuses, a.status);
          st.className = 'st-select ' + (A_CLASS[a.status] || '');
          st.addEventListener('change', async () => {
            const r = await api('PUT', `/api/assignments/${a.id}`, { status: st.value });
            toast(r.ok ? 'Estado alterado' : r.data.message); reload();
          });
          const rm = el('button', { class: 'icon-btn', title: 'Remover da escala', 'aria-label': 'Remover' }, '✕');
          rm.addEventListener('click', async () => {
            if (!window.confirm(`Remover ${a.name} deste serviço?`)) return;
            const r = await api('DELETE', `/api/assignments/${a.id}`);
            toast(r.ok ? 'Removido' : r.data.message); reload();
          });
          row.append(st, rm);
        } else {
          row.append(el('span', { class: 'pill ' + (A_CLASS[a.status] || '') }, lbl(m.assignmentStatuses, a.status)));
        }
        people.append(row);
      }
      card.append(people);

      if (canEdit) {
        const pickBox = el('div');
        const add = el('button', { class: 'ghost' }, '+ Pessoas');
        const edit = el('button', { class: 'ghost' }, 'Editar serviço');
        const addSub = !isSub ? el('button', { class: 'ghost' }, '+ Subserviço') : '';
        const del = el('button', { class: 'danger-btn' }, 'Apagar');
        add.addEventListener('click', () => picker(pickBox, s, reload));
        edit.addEventListener('click', () => serviceForm(pickBox, ev, services, s, reload));
        if (addSub) addSub.addEventListener('click', () => serviceForm(pickBox, ev, services, { parent_id: s.id, kind: s.kind, department_id: s.department_id, start_at: s.start_at, end_at: s.end_at, needed: 1 }, reload, true));
        del.addEventListener('click', async () => {
          if (!window.confirm('Apagar este serviço (e subserviços e escalas)?')) return;
          const r = await api('DELETE', `/api/services/${s.id}`);
          toast(r.ok ? 'Serviço apagado' : r.data.message); reload();
        });
        card.append(el('div', { class: 'svc-actions' }, add, edit, addSub, el('span', { class: 'spacer' }), del), pickBox);
      }
      return card;
    }

    // ----- Custos (Moderação e Admin) -----
    if (window.AV_MONEY) view.append(window.AV_MONEY.eventMoneyCard(id));
    if (window.AV_MONEY && ctx.state.me.role.level >= 60) view.append(window.AV_MONEY.costsCard(id));
    if (window.AV_FIN && ctx.state.me.role.level >= 60) view.append(window.AV_FIN.eventCard(id));

    // ----- Documentos -----
    const dSection = el('div', { class: 'card' });
    view.append(dSection);
    async function loadDocs() {
      const r = await api('GET', `/api/events/${id}/files`);
      if (!r.ok) { dSection.replaceChildren(el('h2', {}, 'Documentos'), errorBox(r.data.message)); return; }
      const { files, categories } = r.data;
      const catLabel = (c) => (categories.find(([k]) => k === c) || [, 'Outro'])[1];
      const head = el('div', { class: 'section-head' }, el('h2', {}, `Documentos${files.length ? ` (${files.length})` : ''}`));
      const upBox = el('div');
      if (canEdit) {
        const btn = el('button', { class: 'btn' }, '+ Documento');
        btn.addEventListener('click', () => {
          const file = el('input', { type: 'file', multiple: '' });
          const title = el('input', { type: 'text', maxlength: '200', placeholder: 'Opcional (por omissão, o nome do ficheiro)' });
          const cat = select(categories, 'ficha_tecnica');
          const dept = select(m.departments.map((d) => [d.id, d.name]), '', 'Toda a equipa');
          const vis = select([['equipa', 'Equipa escalada'], ['responsaveis', 'Só responsáveis']], 'equipa');
          const prog = el('span', { class: 'muted' });
          const go = el('button', { type: 'submit', class: 'btn' }, 'Carregar');
          const f = el('form', { class: 'inline-form', novalidate: '' }, el('h3', {}, 'Carregar documentos'),
            el('div', { class: 'grid2' }, field('Ficheiro(s) *', file, true), field('Título', title), field('Categoria', cat),
              field('Departamento', dept), field('Quem pode ver', vis)),
            el('p', { class: 'muted' }, 'PDF, imagens, Word, Excel, PowerPoint, DWG/DXF, ZIP… até 25 MB por ficheiro. “Departamento”: só quem está escalado nesse departamento vê (os responsáveis vêem sempre tudo).'),
            el('div', { class: 'form-actions' }, go, el('button', { type: 'button', class: 'ghost', onclick: () => upBox.replaceChildren() }, 'Cancelar'), prog));
          f.addEventListener('submit', async (e) => {
            e.preventDefault();
            const list = [...file.files];
            if (!list.length) return toast('Escolha pelo menos um ficheiro');
            go.disabled = true;
            for (const [n, fl] of list.entries()) {
              const qs = new URLSearchParams({ scope: 'event', scopeId: id, name: fl.name, category: cat.value, department: dept.value, visibility: vis.value, title: list.length === 1 ? title.value : '' });
              const up = await AV.upload(`/api/files?${qs}`, fl, (p) => { prog.textContent = `${n + 1}/${list.length} · ${p}%`; });
              if (!up.ok) { toast(`${fl.name}: ${up.data.message}`); }
            }
            go.disabled = false; upBox.replaceChildren(); toast('Documentos carregados'); loadDocs();
          });
          upBox.replaceChildren(f);
        });
        head.append(btn);
      }
      const groups = new Map();
      for (const f of files) { const k = f.category || 'outro'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
      const body = files.length ? el('div', { class: 'doc-groups' }, ...[...groups].map(([k, list]) => el('div', { class: 'doc-group' },
        el('h3', {}, catLabel(k)),
        ...list.map((f) => el('div', { class: 'doc-row' },
          el('span', { class: 'doc-ext' }, f.ext.toUpperCase()),
          el('div', { class: 'grow' },
            el('a', { href: `/api/files/${f.id}`, target: '_blank', rel: 'noopener', onclick: (ev) => { ev.preventDefault(); AV.viewFile(`/api/files/${f.id}`, f.original_name); } }, el('strong', {}, f.title || f.original_name)),
            el('div', { class: 'muted' }, [f.title ? f.original_name : '', AV.fmtSize(f.size), f.department ? `🔒 ${f.department}` : 'toda a equipa',
              f.visibility === 'responsaveis' ? 'só responsáveis' : '', f.uploaded_by].filter(Boolean).join(' · '))),
          el('div', { class: 'doc-btns' },
            el('a', { class: 'ghost sm', href: `/api/files/${f.id}`, target: '_blank', rel: 'noopener', onclick: (ev) => { ev.preventDefault(); AV.viewFile(`/api/files/${f.id}`, f.original_name); } }, '👁 Ver'),
            el('button', { class: 'ghost sm', onclick: async (ev) => { const b = ev.currentTarget; b.disabled = true; b.textContent = '…'; await AV.saveFile(`/api/files/${f.id}?download=1`, f.original_name); b.disabled = false; b.textContent = '⬇ Descarregar'; } }, '⬇ Descarregar')),
          canEdit ? el('button', { class: 'icon-btn', title: 'Apagar', 'aria-label': 'Apagar', onclick: async () => {
            if (!window.confirm(`Apagar "${f.original_name}"?`)) return;
            const x = await api('DELETE', `/api/files/${f.id}`); toast(x.ok ? 'Documento apagado' : x.data.message); loadDocs();
          } }, '✕') : ''))))) : el('p', { class: 'muted' }, canEdit ? 'Sem documentos. Carregue o projeto, fichas técnicas, riders, plantas…' : 'Sem documentos disponíveis para si.');
      dSection.replaceChildren(head, upBox, body);
    }
    loadDocs();

    // ----- Tarefas do evento -----
    const tSection = el('div', { class: 'card' });
    view.append(tSection);
    async function loadTasks() {
      const r = await api('GET', `/api/tasks?scope=event&eventId=${id}`);
      if (!r.ok) { tSection.remove(); return; }
      const box = el('div');
      const add = canEdit && window.AV_TASKS ? el('button', { class: 'btn' }, '+ Tarefa') : '';
      if (add) add.addEventListener('click', () => window.AV_TASKS.taskForm(box, null, loadTasks, { event_id: id, assignee_id: null }));
      tSection.replaceChildren(el('div', { class: 'section-head' }, el('h2', {}, 'Tarefas'), add), box,
        r.data.tasks.length && window.AV_TASKS
          ? el('div', { class: 'task-list' }, ...r.data.tasks.map((t) => window.AV_TASKS.taskRow(t, r.data.me, loadTasks, box)))
          : el('p', { class: 'muted' }, 'Sem tarefas para este evento.'));
    }
    loadTasks();

    // ----- Viaturas -----
    const vSection = el('div', { class: 'card' }, el('div', { class: 'section-head' }, el('h2', {}, 'Viaturas')));
    if (!vehicles.length) vSection.append(el('p', { class: 'muted' }, 'Sem viaturas atribuídas.'));
    for (const v of vehicles) {
      const row = el('div', { class: 'person-row' },
        el('span', { class: 'avatar sm' }, '🚐'),
        el('div', { class: 'grow' }, el('strong', {}, [v.name, v.plate].filter(Boolean).join(' · ')),
          el('div', { class: 'muted' }, [v.driver ? `Motorista: ${v.driver}` : 'Sem motorista', v.notes].filter(Boolean).join(' · '))));
      if (canEdit) {
        const rm = el('button', { class: 'icon-btn', title: 'Retirar', 'aria-label': 'Retirar' }, '✕');
        rm.addEventListener('click', async () => { const r = await api('DELETE', `/api/event-vehicles/${v.id}`); toast(r.ok ? 'Viatura retirada' : r.data.message); reload(); });
        row.append(rm);
      }
      vSection.append(row);
    }
    if (canEdit) {
      const [vOpts, pOpts] = await Promise.all([getOptions('vehicles'), getOptions('people')]);
      const vs = select(vOpts.map((o) => [o.id, o.label]), '', 'Escolher viatura…');
      const ds = select(pOpts.map((o) => [o.id, o.label]), '', 'Motorista (opcional)');
      const notes = input('text', '', { placeholder: 'Notas (opcional)', maxlength: '500' });
      const add = el('button', { class: 'btn' }, 'Adicionar');
      add.addEventListener('click', async () => {
        if (!vs.value) return toast('Escolha uma viatura');
        const r = await api('POST', `/api/events/${id}/vehicles`, { vehicleId: vs.value, driverPersonId: ds.value || null, notes: notes.value });
        if (!r.ok) return toast(r.data.message);
        if (r.data.conflicts && r.data.conflicts.length) {
          window.alert(`Atenção: esta viatura também está noutro evento nas mesmas datas:\n${r.data.conflicts.map((c) => `${c.code} · ${c.title}`).join('\n')}`);
        }
        reload();
      });
      vSection.append(el('div', { class: 'toolbar add-row' }, vs, ds, notes, add));
    }
    view.append(vSection);
  }

  // ----- Formulário de serviço (inline) -----
  async function serviceForm(box, ev, services, s, done, isNewSub) {
    const m = await meta();
    const editing = s && s.id;
    s = s || { kind: 'evento', start_at: ev.start_at, end_at: ev.end_at, needed: 1 };
    const parents = services.filter((x) => !x.parent_id && x.id !== s.id).map((x) => [x.id, `${lbl(m.kinds, x.kind)}${x.title ? ' — ' + x.title : ''}${x.department ? ' · ' + x.department : ''}`]);
    const f = {
      kind: select(m.kinds, s.kind),
      title: input('text', s.title, { maxlength: '150', placeholder: 'ex.: FOH, Palco 2, Carga no armazém' }),
      department_id: select(m.departments.map((d) => [d.id, d.name]), s.department_id, 'Geral (todos)'),
      parent_id: select(parents, s.parent_id, '— (serviço principal)'),
      start_at: input('datetime-local', s.start_at),
      end_at: input('datetime-local', s.end_at),
      needed: input('number', s.needed ?? 1, { min: '0', max: '500' }),
      notes: el('textarea', {}),
    };
    f.notes.value = s.notes || '';
    // Só permite datas dentro do evento (o selector do browser desactiva as restantes)
    for (const i of [f.start_at, f.end_at]) { i.min = ev.start_at; i.max = ev.end_at; }
    const clamp = (val) => (val < ev.start_at ? ev.start_at : val > ev.end_at ? ev.end_at : val);
    f.start_at.value = clamp(f.start_at.value || ev.start_at);
    f.end_at.value = clamp(f.end_at.value || ev.end_at);
    f.start_at.addEventListener('change', () => {
      f.start_at.value = clamp(f.start_at.value);
      f.end_at.min = f.start_at.value;
      if (f.end_at.value < f.start_at.value) f.end_at.value = f.start_at.value;
    });
    f.end_at.addEventListener('change', () => { f.end_at.value = clamp(f.end_at.value); });
    const range = el('p', { class: 'muted' }, `📅 Datas do evento: ${fmtRange(ev.start_at, ev.end_at)}. O serviço tem de ficar dentro deste período.`);
    const msg = el('div', { class: 'msg error', hidden: '' });
    const form = el('form', { class: 'inline-form', novalidate: '' },
      el('h3', {}, editing ? 'Editar serviço' : isNewSub ? 'Novo subserviço' : 'Novo serviço'), range,
      el('div', { class: 'grid2' },
        field('Tipo', f.kind), field('Descrição', f.title), field('Departamento', f.department_id),
        field('Pertence a', f.parent_id), field('Início *', f.start_at), field('Fim *', f.end_at),
        field('Pessoas necessárias', f.needed), field('Notas', f.notes, true)),
      msg,
      el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, editing ? 'Guardar' : 'Criar serviço'),
        el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (f.start_at.value < ev.start_at || f.end_at.value > ev.end_at) {
        msg.textContent = `As datas têm de estar entre ${fmtRange(ev.start_at, ev.end_at)}.`; msg.hidden = false; return;
      }
      const body = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]));
      if (body.location_id === '__outro') body.location_id = ''; else { body.place_name = ''; body.place_address = ''; body.place_gps = ''; }
      const r = editing ? await api('PUT', `/api/services/${s.id}`, body) : await api('POST', `/api/events/${ev.id}/services`, body);
      if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
      toast(editing ? 'Serviço guardado' : 'Serviço criado'); done();
    });
    box.replaceChildren(form);
    f.title.focus();
  }

  // ----- Escolher pessoas para um serviço -----
  function picker(box, s, done) {
    const params = { q: '', skill: '', min: '', onlyDept: s.department_id ? '1' : '', free: '', type: '' };
    const q = input('search', '', { placeholder: 'Nome…', class: 'search' });
    const skill = input('text', '', { placeholder: 'Capacidade', list: ensureDatalist('skills') });
    const min = select([1, 2, 3, 4, 5].map((n) => [n, `${'★'.repeat(n)}+`]), '', 'Nível');
    const type = select([['funcionario', 'Funcionários'], ['freelancer', 'Freelancers'], ['prestador', 'Prestadores']], '', 'Todos os tipos');
    const onlyDept = el('input', { type: 'checkbox' }); onlyDept.checked = !!s.department_id;
    const free = el('input', { type: 'checkbox' });
    const role = input('text', '', { placeholder: 'Função (ex.: Técnico FOH)', maxlength: '80' });
    const status = select([['solicitado', 'Pedir confirmação'], ['marcado', 'Marcar directamente']], 'solicitado');
    const go = el('button', { class: 'btn' }, 'Adicionar');
    const chosen = new Set();
    const list = el('div', { class: 'pick-list' });
    const upd = () => { go.textContent = chosen.size ? `Adicionar ${chosen.size}` : 'Adicionar'; go.disabled = !chosen.size; };
    upd();

    const reload = debounce(load, 250);
    q.addEventListener('input', () => { params.q = q.value; reload(); });
    skill.addEventListener('input', () => { params.skill = skill.value; reload(); });
    min.addEventListener('change', () => { params.min = min.value; load(); });
    type.addEventListener('change', () => { params.type = type.value; load(); });
    onlyDept.addEventListener('change', () => { params.onlyDept = onlyDept.checked ? '1' : ''; load(); });
    free.addEventListener('change', () => { params.free = free.checked ? '1' : ''; load(); });

    async function load() {
      const r = await api('GET', `/api/services/${s.id}/candidates?${new URLSearchParams(params)}`);
      if (!r.ok) { list.replaceChildren(errorBox(r.data.message)); return; }
      if (!r.data.people.length) { list.replaceChildren(el('p', { class: 'muted' }, 'Ninguém corresponde aos filtros.')); return; }
      list.replaceChildren(...r.data.people.map((p) => {
        const already = p.current_status && p.current_status !== 'cancelado' && p.current_status !== 'rejeitado';
        const blocked = !!p.absent_blocked;
        const cb = el('input', { type: 'checkbox' });
        cb.checked = chosen.has(p.id) && !blocked;
        if (already || blocked) cb.disabled = true;
        cb.addEventListener('change', () => { if (cb.checked) chosen.add(p.id); else chosen.delete(p.id); upd(); });
        return el('label', { class: 'pick' + (p.conflicts || p.absent ? ' busy' : '') + (already ? ' done' : '') + (blocked ? ' blocked' : ''), title: blocked ? 'Ausente nestas datas — não pode ser escalado' : '' },
          cb,
          AV.avatar(p.id, p.name, p.photo_v, 'sm'),
          el('div', { class: 'grow' },
            el('strong', {}, p.name), ' ',
            p.type === 'funcionario' ? el('span', { class: 'pill' }, 'Funcionário') : AV.typeTag(p.type),
            p.in_dept ? el('span', { class: 'pill on' }, 'do departamento') : '',
            already ? el('span', { class: 'pill accent' }, `já ${p.current_status}`) : '',
            blocked ? el('span', { class: 'pill off' }, '⛔ Ausente') : '',
            !p.has_account ? el('span', { class: 'pill', title: 'Sem conta: não recebe notificações' }, 'sem conta') : '',
            el('div', { class: 'muted' }, [p.departments, p.skills].filter(Boolean).join(' · ') || 'Sem departamentos/capacidades registados'),
            p.conflicts ? el('div', { class: 'conflict' }, `⚠ Ocupado: ${p.conflicts}`) : '',
            p.absent ? el('div', { class: 'conflict absent' }, `⛔ Ausente: ${p.absent}`) : ''));
      }));
    }

    go.addEventListener('click', async () => {
      const r = await api('POST', `/api/services/${s.id}/assignments`, { personIds: [...chosen], role: role.value, status: status.value });
      if (!r.ok) return toast(r.data.message);
      toast(status.value === 'solicitado' ? 'Pedido enviado' : 'Pessoas marcadas');
      done();
    });

    box.replaceChildren(el('div', { class: 'inline-form picker' },
      el('h3', {}, 'Escolher pessoas'),
      el('div', { class: 'toolbar' }, q, skill, min, type),
      el('div', { class: 'toolbar' },
        el('label', { class: 'switch' }, onlyDept, 'Só do departamento do serviço'),
        el('label', { class: 'switch' }, free, 'Só quem está livre')),
      list,
      el('div', { class: 'form-actions' }, role, status, go, el('button', { class: 'ghost', onclick: () => box.replaceChildren() }, 'Fechar'))));
    load();
  }

  // ======================= OS MEUS SERVIÇOS =======================
  async function myServices() {
    const m = await meta();
    setTitle('Os meus serviços');
    let scope = 'upcoming';
    const tabs = el('div', { class: 'tabs' });
    const box = el('div');
    const mk = (v, t) => {
      const b = el('button', { class: 'tab' + (scope === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { scope = v; tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); load(); });
      return b;
    };
    tabs.append(mk('upcoming', 'Próximos'), mk('past', 'Passados'));
    view.append(tabs, box);

    async function respond(a, accept) {
      let note = '';
      if (!accept) {
        note = window.prompt('Motivo (opcional) — será enviado ao responsável:') ?? null;
        if (note === null) return;
      }
      const r = await api('POST', `/api/my/assignments/${a.id}/respond`, { accept, note });
      toast(r.ok ? (accept ? 'Serviço aceite ✔' : 'Serviço recusado') : r.data.message);
      load(); ctx.loadNotifications();
    }

    const formBox = el('div');
    view.insertBefore(formBox, box);
    async function load() {
      const [{ ok, data }, hrs] = await Promise.all([api('GET', `/api/my/services?scope=${scope}&today=${localToday()}`), api('GET', '/api/time/by-assignment')]);
      const H = hrs.ok ? hrs.data.items : {};
      const hoursLine = (i) => {
        if (i.status !== 'marcado' || !window.AV_MONEY) return '';
        const planned = (new Date(i.end_at) - new Date(i.start_at)) / 60000;
        const h = H[i.id];
        const started = i.start_at.slice(0, 10) <= localToday();
        return el('div', { class: 'hours-line' },
          el('span', { class: 'muted' }, `Planeado ${window.AV_MONEY.hm(planned)}`),
          h ? el('span', { class: 'pill ' + (h.approved ? 'on' : 'warn') }, `Registado ${window.AV_MONEY.hm(h.minutes)}${h.approved ? ' ✔' : ''}`) : '',
          started ? el('button', { class: 'link-btn', onclick: () => window.AV_MONEY.timeForm(formBox, null, load, { assignment_id: i.id, start_at: i.start_at, end_at: i.end_at }) }, h ? '+ Mais horas' : '⏱ Registar horas') : '');
      };
      if (!ok) { box.replaceChildren(errorBox(data.message)); return; }
      if (!data.linked) {
        box.replaceChildren(el('div', { class: 'card empty-state' }, el('h2', {}, 'Conta sem ficha de pessoa'),
          el('p', {}, 'A sua conta ainda não está ligada a uma ficha em Dados base › Pessoas. Peça a um responsável para lhe dar acesso a partir da sua ficha.')));
        return;
      }
      if (!data.items.length) { box.replaceChildren(el('div', { class: 'card empty-state' }, el('h2', {}, scope === 'past' ? 'Sem serviços passados' : 'Sem serviços marcados'), el('p', {}, 'Quando for escalado para um evento, aparece aqui.'))); return; }
      const pending = data.items.filter((i) => i.status === 'solicitado');
      const rest = data.items.filter((i) => i.status !== 'solicitado');
      const card = (i, withActions) => el('div', { class: 'my-svc' + (i.status === 'rejeitado' ? ' declined' : '') },
        el('div', { class: 'my-date' }, el('strong', {}, i.start_at.slice(8, 10)), el('span', {}, ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][+i.start_at.slice(5, 7) - 1])),
        el('div', { class: 'grow' },
          el('a', { href: `#/eventos/${i.event_id}` }, el('strong', {}, i.event_title)), ' ', el('span', { class: 'muted' }, i.code),
          el('div', {}, `${lbl(m.kinds, i.kind)}${i.service_title ? ' — ' + i.service_title : ''}${i.department ? ' · ' + i.department : ''}${i.role ? ' · ' + i.role : ''}`),
          el('div', { class: 'muted' }, `${fmtRange(i.start_at, i.end_at)}${i.location ? ' · ' + [i.location, i.city].filter(Boolean).join(', ') : ''}`),
          AV.directionsBtn({ name: i.location, address: i.address, city: i.city, gps: i.gps }, 'ghost sm dir-btn'),
          i.event_status === 'cancelado' ? el('span', { class: 'pill off' }, 'Evento cancelado') : '', hoursLine(i)),
        withActions && scope === 'upcoming'
          ? el('div', { class: 'my-actions' },
            el('button', { class: 'btn', onclick: () => respond(i, true) }, 'Aceitar'),
            el('button', { class: 'ghost', onclick: () => respond(i, false) }, 'Recusar'))
          : el('div', { class: 'my-actions' }, el('span', { class: 'pill ' + (A_CLASS[i.status] || '') }, lbl(m.assignmentStatuses, i.status)),
            scope === 'upcoming' && i.status === 'marcado' ? el('button', { class: 'link-btn', onclick: () => respond(i, false) }, 'Já não posso') : '',
            scope === 'upcoming' && i.status === 'rejeitado' ? el('button', { class: 'link-btn', onclick: () => respond(i, true) }, 'Afinal posso') : ''));
      box.replaceChildren(
        pending.length ? el('div', { class: 'card' }, el('h2', {}, `À espera da sua resposta (${pending.length})`), ...pending.map((i) => card(i, true))) : '',
        rest.length ? el('div', { class: 'card' }, el('h2', {}, scope === 'past' ? 'Histórico' : 'Agenda'), ...rest.map((i) => card(i, false))) : '');
    }
    load();
  }

  // ---------- Eventos de uma pessoa (histórico com pesquisa) ----------
  async function personEvents(personId) {
    const m = await meta();
    let scope = 'past'; let q = '';
    const box = el('div');
    const search = el('input', { type: 'search', class: 'search', placeholder: 'Pesquisar por evento, código, cliente, local ou serviço…', 'aria-label': 'Pesquisar' });
    const tabs = el('div', { class: 'tabs' });
    for (const [v, t] of [['past', 'Realizados'], ['future', 'Próximos'], ['all', 'Todos']]) {
      const b = el('button', { class: 'tab' + (scope === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { scope = v; tabs.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === b)); load(); });
      tabs.append(b);
    }
    setTitle('Eventos', [el('a', { class: 'ghost', href: `#/dados/people/${personId}` }, '‹ Ficha')]);
    view.append(tabs, el('div', { class: 'toolbar' }, search), box);
    search.addEventListener('input', debounce(() => { q = search.value.trim(); load(); }, 250));
    const hm = (m) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
    async function load() {
      const { ok, data } = await api('GET', `/api/people/${personId}/events?scope=${scope}&q=${encodeURIComponent(q)}`);
      if (!ok) { box.replaceChildren(errorBox(data.message || 'Não foi possível carregar.')); return; }
      setTitle(`Eventos de ${data.person.name}`, [el('a', { class: 'ghost', href: ctx.state.me.role.level >= 50 ? `#/dados/people/${personId}` : '#/conta' }, '‹ Voltar')]);
      const ev = data.events;
      const totalMin = ev.reduce((a, e) => a + e.minutes, 0);
      if (!ev.length) { box.replaceChildren(el('div', { class: 'card empty-state' }, el('h2', {}, q ? 'Sem resultados' : 'Sem eventos'), el('p', {}, q ? 'Tente outra pesquisa.' : scope === 'past' ? 'Ainda não trabalhou em nenhum evento já terminado.' : 'Nenhum evento encontrado.'))); return; }
      const tbody = el('tbody');
      for (const e of ev) {
        const tr = el('tr', { tabindex: '0', class: 'clickable' },
          el('td', { class: 'first' }, el('strong', {}, e.title), el('div', { class: 'muted' }, e.code)),
          el('td', {}, fmtRange(e.start_at, e.end_at)),
          el('td', {}, [e.client, e.location].filter(Boolean).join(' · ') || '—'),
          el('td', {}, e.services || '—', e.roles ? el('div', { class: 'muted' }, e.roles) : ''),
          el('td', {}, e.minutes ? hm(e.minutes) : '—'),
          el('td', {}, el('span', { class: 'pill ' + (STATUS_CLASS[e.status] || '') }, lbl(m.statuses, e.status))));
        const open = () => { location.hash = `#/eventos/${e.id}`; };
        tr.addEventListener('click', open);
        tr.addEventListener('keydown', (x) => { if (x.key === 'Enter') open(); });
        tbody.append(tr);
      }
      box.replaceChildren(
        el('div', { class: 'tiles mini' },
          el('div', { class: 'tile' }, el('span', { class: 'n' }, String(ev.length)), el('span', { class: 'l' }, ev.length === 500 ? 'eventos (primeiros 500)' : 'eventos')),
          el('div', { class: 'tile' }, el('span', { class: 'n' }, hm(totalMin)), el('span', { class: 'l' }, 'horas registadas'))),
        el('div', { class: 'table-card' }, el('div', { class: 'table-scroll' }, el('table', { class: 'data' },
          el('thead', {}, el('tr', {}, ...['Evento', 'Datas', 'Cliente / local', 'Serviços', 'Horas', 'Estado'].map((h) => el('th', {}, h)))), tbody))));
    }
    load();
  }

  return [
    [/^pessoas\/(\d+)\/eventos$/, (mm) => personEvents(Number(mm[1]))],
    [/^eventos$/, eventsList],
    [/^eventos\/novo$/, () => eventForm(null)],
    [/^eventos\/(\d+)$/, (mm) => eventView(Number(mm[1]))],
    [/^eventos\/(\d+)\/editar$/, (mm) => eventForm(Number(mm[1]))],
    [/^meus-servicos$/, myServices],
  ];
});
