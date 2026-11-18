'use strict';
// AVCREW — Área de Cliente (aplicação de página única, rotas por #hash)
(async () => {
  const { el, api } = AV;
  const $ = (id) => document.getElementById(id);
  const view = $('view');
  const state = { me: null, meta: null, optionsCache: {} };

  // ---------- Utilitários ----------
  function toast(text) {
    const t = $('toast');
    t.textContent = text; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600);
  }
  const fmtDate = (v) => {
    if (!v) return '';
    const d = new Date(String(v).length === 10 ? v + 'T00:00:00' : v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-PT');
  };
  const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const fmtDateTime = (v) => (v ? new Date(v).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  function setTitle(t, actions = []) {
    $('page-title').textContent = t;
    document.title = `${t} · AVCREW`;
    $('top-actions').replaceChildren(...actions);
  }
  function errorBox(text) { return el('div', { class: 'msg error', role: 'alert' }, text); }
  async function getOptions(res) {
    if (!state.optionsCache[res]) {
      const { ok, data } = await api('GET', `/api/options/${res}`);
      state.optionsCache[res] = ok ? data.options : [];
    }
    return state.optionsCache[res];
  }

  // Lista de sugestões partilhada (ex.: capacidades já usadas na empresa)
  function ensureDatalist(name) {
    const id = 'dl-' + name;
    if (!document.getElementById(id)) {
      const dl = el('datalist', { id });
      document.body.append(dl);
      api('GET', `/api/suggest/${name}`).then(({ ok, data }) => {
        if (ok) dl.replaceChildren(...data.items.map((v) => el('option', { value: v })));
      });
    }
    return id;
  }
  const refreshDatalist = (name) => document.getElementById('dl-' + name)?.remove();

  // ---------- Arranque ----------
  const me = await api('GET', '/api/me');
  if (!me.ok) return;
  if (me.data.mustChangePassword) { location.href = '/alterar-password'; return; }
  state.me = me.data;
  const metaRes = await api('GET', '/api/meta');
  state.meta = metaRes.ok ? metaRes.data : { resources: {}, departments: [] };

  $('company-name').textContent = state.me.company.name;
  $('user-name').textContent = state.me.fullName;
  $('user-role').textContent = state.me.role.name;
  $('avatar').textContent = initials(state.me.fullName);

  // Menu: esconde o que o perfil não pode ver (o servidor valida sempre)
  document.querySelectorAll('[data-res]').forEach((a) => { if (!state.meta.resources[a.dataset.res]) a.remove(); });
  if (!Object.keys(state.meta.resources).length) document.querySelector('[data-need="dados"]')?.remove();
  document.querySelectorAll('[data-min-level]').forEach((n) => { if (state.me.role.level < Number(n.dataset.minLevel)) n.remove(); });

  $('logout').addEventListener('click', AV.logout);
  $('theme').addEventListener('click', () => {
    const t = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('avcrew_theme', t); } catch { /* ignorar */ }
  });
  const closeMenu = () => { $('side').classList.remove('open'); $('scrim').classList.remove('open'); };
  $('burger').addEventListener('click', () => { $('side').classList.add('open'); $('scrim').classList.add('open'); });
  $('scrim').addEventListener('click', closeMenu);

  // ---------- Notificações ----------
  async function loadNotifications() {
    const { ok, data } = await api('GET', '/api/notifications');
    if (!ok) return;
    const badge = $('bell-count');
    badge.hidden = !data.unread;
    badge.textContent = data.unread > 99 ? '99+' : String(data.unread);
    const list = $('notif-list');
    if (!data.items.length) { list.replaceChildren(el('div', { class: 'notif-empty' }, 'Sem notificações.')); return; }
    list.replaceChildren(...data.items.map((n) => {
      const b = el('button', { class: 'notif-item' + (n.read_at ? '' : ' unread') },
        el('strong', {}, n.title), el('small', {}, n.body || ''), el('small', {}, fmtDateTime(n.created_at)));
      b.addEventListener('click', async () => {
        if (!n.read_at) await api('POST', '/api/notifications/read', { id: n.id });
        toggleNotif(false);
        if (n.link) location.hash = n.link;
        loadNotifications();
      });
      return b;
    }));
  }
  function toggleNotif(open) {
    const p = $('notif');
    const show = open ?? p.hidden;
    p.hidden = !show;
    $('bell').setAttribute('aria-expanded', String(show));
  }
  $('bell').addEventListener('click', (e) => { e.stopPropagation(); toggleNotif(); });
  $('notif').addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => toggleNotif(false));
  $('notif-all').addEventListener('click', async () => { await api('POST', '/api/notifications/read', {}); loadNotifications(); });
  loadNotifications();
  setInterval(loadNotifications, 60000);

  // ---------- Router ----------
  const routes = [
    [/^$/, dashboard],
    [/^dados\/([a-z_]+)$/, (m) => resourceList(m[1])],
    [/^dados\/([a-z_]+)\/novo$/, (m) => resourceForm(m[1], null)],
    [/^dados\/([a-z_]+)\/(\d+)$/, (m) => resourceForm(m[1], Number(m[2]))],
    [/^utilizadores$/, usersView],
    [/^conta$/, accountView],
  ];
  // Módulos extra (ex.: events.js) registam as suas rotas aqui
  const ctx = { el, api, $, view, state, setTitle, toast, errorBox, fmtDate, fmtDateTime, debounce, getOptions, ensureDatalist, initials, loadNotifications };
  for (const ext of window.AV_EXT || []) routes.push(...ext(ctx));
  async function route() {
    const path = location.hash.replace(/^#\/?/, '');
    closeMenu();
    document.querySelectorAll('#nav a, .me').forEach((a) => {
      const r = a.dataset.route;
      a.classList.toggle('active', r !== undefined && (r === path || (r && path.startsWith(r + '/'))));
    });
    view.replaceChildren();
    for (const [re, fn] of routes) {
      const m = path.match(re);
      if (m) { await fn(m); view.focus({ preventScroll: true }); window.scrollTo(0, 0); return; }
    }
    setTitle('Página não encontrada');
    view.append(el('div', { class: 'card' }, 'Esta página não existe. ', el('a', { href: '#/' }, 'Voltar ao painel')));
  }
  window.addEventListener('hashchange', route);

  // ================= PAINEL =================
  async function dashboard() {
    setTitle('Painel');
    const hour = new Date().getHours();
    const greet = hour < 13 ? 'Bom dia' : hour < 20 ? 'Boa tarde' : 'Boa noite';
    view.append(el('div', { class: 'hello' },
      el('h2', {}, `${greet}, ${state.me.fullName.split(' ')[0]}`),
      el('p', { class: 'muted' }, `${state.me.company.name} · ${state.me.role.name}`)));

    const tiles = el('div', { class: 'tiles' });
    view.append(tiles);
    for (const [key, r] of Object.entries(state.meta.resources)) {
      const tile = el('a', { class: 'tile', href: `#/dados/${key}` },
        r.canEdit ? el('span', { class: 'add' }, '+ Novo') : '',
        el('span', { class: 'n' }, '…'), el('span', { class: 'l' }, r.label));
      tiles.append(tile);
      tile.querySelector('.add')?.addEventListener('click', (e) => { e.preventDefault(); location.hash = `#/dados/${key}/novo`; });
      api('GET', `/api/r/${key}?f_is_active=1`).then(({ ok, data }) => { tile.querySelector('.n').textContent = ok ? data.total : '—'; });
    }

    const mine = el('div', { class: 'card' }, el('h2', {}, 'Os meus próximos serviços'), el('p', { class: 'muted' }, 'A carregar…'));
    view.append(mine);
    api('GET', `/api/my/services?today=${localToday()}`).then(({ ok, data }) => {
      if (!ok || !data.linked) { mine.remove(); return; }
      const pending = data.items.filter((i) => i.status === 'solicitado').length;
      const next = data.items.filter((i) => i.status !== 'rejeitado').slice(0, 5);
      mine.replaceChildren(el('h2', {}, 'Os meus próximos serviços'),
        pending ? el('p', {}, el('a', { href: '#/meus-servicos', class: 'pill warn' }, `${pending} pedido${pending > 1 ? 's' : ''} à espera da sua resposta`)) : '',
        next.length
          ? el('div', { class: 'alert-list' }, ...next.map((i) => el('a', { href: `#/eventos/${i.event_id}` },
            el('strong', {}, `${fmtDateTime(i.start_at)} · ${i.event_title}`),
            el('small', {}, `${i.service_title || i.kind}${i.department ? ' · ' + i.department : ''}${i.location ? ' · ' + i.location : ''}`))))
          : el('p', { class: 'muted' }, 'Sem serviços marcados.'),
        el('p', {}, el('a', { href: '#/meus-servicos', class: 'link-btn' }, 'Ver todos ›')));
    });

    const alerts = el('div', { class: 'card' }, el('h2', {}, 'Alertas'), el('p', { class: 'muted' }, 'A carregar…'));
    view.append(alerts);
    api('GET', '/api/notifications').then(({ ok, data }) => {
      const unread = ok ? data.items.filter((n) => !n.read_at).slice(0, 6) : [];
      alerts.replaceChildren(el('h2', {}, 'Alertas'), unread.length
        ? el('div', { class: 'alert-list' }, ...unread.map((n) => el('a', { href: n.link || '#/' }, el('strong', {}, n.title), el('small', {}, n.body || ''))))
        : el('p', { class: 'muted' }, 'Sem alertas pendentes. 👍'));
    });

    view.append(el('div', { class: 'card' },
      el('h2', {}, 'A caminho'),
      el('p', { class: 'muted' }, 'Os próximos módulos da plataforma:'),
      el('ul', { class: 'roadmap' },
        el('li', {}, 'Calendário (anual, mensal, semanal, barras e planeamento)'),
        el('li', {}, 'Painel com widgets: aniversários, aprovações, tarefas, ausências'))));
  }

  // ================= LISTA GENÉRICA =================
  function cellValue(f, row) {
    const v = row[f.name];
    if (f.type === 'extra' && f.name === 'skills') {
      if (!v) return '';
      const span = el('span', { class: 'skill-col' });
      String(v).split(' · ').forEach((part, i) => {
        const m = part.match(/^(.*?)\s*(★*)$/);
        if (i) span.append(' · ');
        span.append(m ? m[1] : part, ' ', el('b', {}, m ? m[2] || '☆' : ''));
      });
      return span;
    }
    if (f.type === 'boolean') return el('span', { class: 'pill ' + (v ? 'on' : 'off') }, v ? 'Activo' : 'Inactivo');
    if (f.type === 'select') return (f.options.find(([o]) => o === v) || [, v || ''])[1];
    if (f.type === 'date') {
      const txt = fmtDate(v);
      if (v && /_due$/.test(f.name)) {
        const days = (new Date(v + 'T00:00:00') - new Date()) / 864e5;
        if (days < 0) return el('span', { class: 'pill off' }, txt);
        if (days < 30) return el('span', { class: 'pill warn' }, txt);
      }
      return txt;
    }
    if (f.type === 'ref') return row[f.name + '__label'] || '';
    return v ?? '';
  }

  async function resourceList(key) {
    const r = state.meta.resources[key];
    if (!r) { setTitle('Sem acesso'); view.append(errorBox('Não tem permissão para ver esta área.')); return; }
    const addBtn = r.canEdit ? el('a', { class: 'btn', href: `#/dados/${key}/novo` }, `+ ${r.singular}`) : '';
    setTitle(r.label, addBtn ? [addBtn] : []);

    const listFields = [
      ...r.fields.filter((f) => f.list && !f.encrypted),
      ...(r.listExtras || []).map((x) => ({ ...x, type: 'extra' })),
    ];
    const params = { q: '', page: 1, filters: { is_active: '1' } };

    const toolbar = el('div', { class: 'toolbar' });
    const search = el('input', { class: 'search', type: 'search', placeholder: `Pesquisar ${r.label.toLowerCase()}…`, 'aria-label': 'Pesquisar' });
    toolbar.append(search);
    for (const f of r.fields.filter((x) => x.filter)) {
      let sel;
      if (f.type === 'boolean') {
        sel = el('select', { 'aria-label': f.label },
          el('option', { value: '1' }, 'Activos'), el('option', { value: '0' }, 'Inactivos'), el('option', { value: '' }, 'Todos'));
      } else if (f.type === 'select') {
        sel = el('select', { 'aria-label': f.label }, el('option', { value: '' }, `${f.label}: todos`),
          ...f.options.map(([v, l]) => el('option', { value: v }, l)));
      } else if (f.type === 'multi') {
        sel = el('select', { 'aria-label': f.label }, el('option', { value: '' }, `${f.label}: todos`),
          ...state.meta.departments.map((d) => el('option', { value: String(d.id) }, d.name)));
      }
      if (!sel) continue;
      sel.value = params.filters[f.name] ?? '';
      sel.addEventListener('change', () => { params.filters[f.name] = sel.value; params.page = 1; load(); });
      toolbar.append(sel);
    }
    search.addEventListener('input', debounce(() => { params.q = search.value; params.page = 1; load(); }, 250));

    // Procurar quem tem uma capacidade (e nível mínimo) — ordena pelos mais qualificados
    if (r.skillFilter) {
      const skill = el('input', { type: 'text', placeholder: 'Capacidade (ex.: Editor de imagem)', 'aria-label': 'Capacidade', list: ensureDatalist('skills') });
      const min = el('select', { 'aria-label': 'Nível mínimo' },
        el('option', { value: '' }, 'Qualquer nível'),
        ...[1, 2, 3, 4, 5].map((n) => el('option', { value: String(n) }, `${'★'.repeat(n)} ou mais`)));
      const apply = debounce(() => { params.filters.skill = skill.value.trim(); params.filters.skill_min = min.value; params.page = 1; load(); }, 250);
      skill.addEventListener('input', apply);
      min.addEventListener('change', apply);
      toolbar.append(el('div', { class: 'skill-search' }, el('span', { class: 'muted' }, '★'), skill, min));
    }

    const box = el('div');
    view.append(toolbar, box);

    async function load() {
      const qs = new URLSearchParams({ q: params.q, page: params.page });
      for (const [k, v] of Object.entries(params.filters)) if (v !== '') qs.set('f_' + k, v);
      const { ok, data } = await api('GET', `/api/r/${key}?${qs}`);
      if (!ok) { box.replaceChildren(errorBox(data.message || 'Não foi possível carregar.')); return; }

      if (!data.rows.length) {
        box.replaceChildren(el('div', { class: 'card empty-state' },
          el('h2', {}, params.q ? 'Sem resultados' : `Ainda não há ${r.label.toLowerCase()}`),
          el('p', {}, params.q ? 'Tente outra pesquisa ou limpe os filtros.' : 'Comece por criar o primeiro registo.'),
          !params.q && r.canEdit ? el('a', { class: 'btn', href: `#/dados/${key}/novo` }, `+ ${r.singular}`) : ''));
        return;
      }
      const tbody = el('tbody');
      for (const row of data.rows) {
        const tr = el('tr', { tabindex: '0' }, ...listFields.map((f, i) => el('td', { class: i === 0 ? 'first' : '' }, cellValue(f, row))));
        const open = () => { location.hash = `#/dados/${key}/${row.id}`; };
        tr.addEventListener('click', open);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
        tbody.append(tr);
      }
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      const prev = el('button', { class: 'ghost' }, '‹ Anterior');
      const next = el('button', { class: 'ghost' }, 'Seguinte ›');
      prev.disabled = data.page <= 1; next.disabled = data.page >= pages;
      prev.addEventListener('click', () => { params.page--; load(); });
      next.addEventListener('click', () => { params.page++; load(); });
      box.replaceChildren(el('div', { class: 'table-card' },
        el('div', { class: 'table-scroll' },
          el('table', { class: 'data' },
            el('thead', {}, el('tr', {}, ...listFields.map((f) => el('th', {}, f.label)))),
            tbody)),
        el('div', { class: 'pager' },
          el('span', {}, `${data.total} registo${data.total === 1 ? '' : 's'} · página ${data.page} de ${pages}`),
          el('div', {}, prev, next))));
    }
    load();
  }

  // ================= FORMULÁRIO GENÉRICO =================
  function inputFor(f, value, disabled) {
    const id = 'f_' + f.name;
    const common = { id, name: f.name };
    let input;
    switch (f.type) {
      case 'textarea': input = el('textarea', common); input.value = value ?? ''; break;
      case 'select':
        input = el('select', common, f.required ? '' : el('option', { value: '' }, '—'),
          ...f.options.map(([v, l]) => el('option', { value: v }, l)));
        input.value = value ?? (f.default ?? '');
        break;
      case 'boolean': {
        input = el('input', { ...common, type: 'checkbox' });
        input.checked = value === undefined || value === null ? !!f.default : !!value;
        if (disabled) input.disabled = true;
        return el('div', { class: 'field' }, el('label', { class: 'switch' }, input, f.label));
      }
      case 'ref': {
        input = el('select', common, el('option', { value: '' }, 'A carregar…'));
        getOptions(f.ref).then((opts) => {
          input.replaceChildren(el('option', { value: '' }, '—'), ...opts.map((o) => el('option', { value: String(o.id) }, o.label)));
          input.value = value ? String(value) : '';
        });
        break;
      }
      case 'rating': {
        const hidden = el('input', { ...common, type: 'hidden' });
        const max = f.max || 5;
        let val = Math.max(0, Math.min(max, Number(value ?? f.default ?? 0) || 0));
        hidden.value = String(val);
        const stars = el('div', { class: 'stars', role: 'radiogroup', 'aria-label': f.label });
        const paint = () => stars.querySelectorAll('[data-v]').forEach((b) => {
          b.classList.toggle('on', Number(b.dataset.v) <= val);
          b.setAttribute('aria-checked', String(Number(b.dataset.v) === val));
        });
        for (let i = 1; i <= max; i++) {
          const b = el('button', { type: 'button', 'data-v': String(i), role: 'radio', 'aria-label': `${i} estrela${i > 1 ? 's' : ''}` }, '★');
          if (disabled) b.disabled = true;
          b.addEventListener('click', () => { val = val === i ? i - 1 : i; hidden.value = String(val); paint(); });
          stars.append(b);
        }
        if (!disabled) {
          const clear = el('button', { type: 'button', class: 'clear' }, '0');
          clear.addEventListener('click', () => { val = 0; hidden.value = '0'; paint(); });
          stars.append(clear);
        }
        paint();
        return el('div', { class: 'field' }, hidden, el('label', {}, f.label), stars);
      }
      case 'multi': {
        const chips = el('div', { class: 'chips', id, role: 'group', 'aria-label': f.label });
        const sel = new Set((value || []).map(Number));
        for (const d of state.meta.departments) {
          const cb = el('input', { type: 'checkbox', value: String(d.id), 'data-multi': f.name });
          cb.checked = sel.has(d.id);
          if (disabled) cb.disabled = true;
          chips.append(el('label', { class: 'chip' }, cb, el('span', {}, d.name)));
        }
        return el('div', { class: 'field wide' }, el('label', {}, f.label), chips);
      }
      default: {
        const type = { email: 'email', tel: 'tel', date: 'date', number: 'number' }[f.type] || 'text';
        input = el('input', { ...common, type });
        if (f.max && type === 'text') input.maxLength = f.max;
        if (f.type === 'number') { if (f.min !== undefined) input.min = f.min; if (f.max !== undefined) input.max = f.max; }
        input.value = value ?? (f.default ?? '');
        if (f.encrypted) input.autocomplete = 'off';
        if (f.suggest) { input.setAttribute('list', ensureDatalist(f.suggest)); input.autocomplete = 'off'; }
      }
    }
    if (disabled) input.disabled = true;
    const label = el('label', { for: id }, f.label, f.required ? el('span', { class: 'req' }, ' *') : '',
      f.encrypted ? el('span', { class: 'lock' }, '  🔒 cifrado') : '');
    return el('div', { class: 'field' + (f.type === 'textarea' ? ' wide' : '') }, label, input);
  }

  let kidSeq = 0;
  function childRow(c, data, disabled) {
    const row = el('div', { class: 'kid' });
    const n = ++kidSeq;
    for (const f of c.fields) {
      const fld = inputFor({ ...f, name: `${c.name}__${f.name}__${n}` }, data ? data[f.name] : '', disabled);
      fld.querySelector('input,select,textarea').dataset.child = f.name;
      row.append(fld);
    }
    if (!disabled) {
      const rm = el('button', { type: 'button', class: 'rm', title: 'Remover', 'aria-label': 'Remover' }, '✕');
      rm.addEventListener('click', () => row.remove());
      row.append(rm);
    }
    return row;
  }

  async function resourceForm(key, id) {
    const r = state.meta.resources[key];
    if (!r) { setTitle('Sem acesso'); view.append(errorBox('Não tem permissão para ver esta área.')); return; }
    let record = {};
    if (id) {
      const { ok, data } = await api('GET', `/api/r/${key}/${id}`);
      if (!ok) { setTitle(r.label); view.append(errorBox(data.message || 'Registo não encontrado.')); return; }
      record = data.record;
    }
    const ro = !r.canEdit;
    const back = el('a', { class: 'ghost', href: `#/dados/${key}` }, '‹ Voltar');
    setTitle(id ? `${r.singular}` : `Novo registo · ${r.singular}`, [back]);

    const form = el('form', { class: 'form', novalidate: '' });
    const groups = new Map();
    for (const f of r.fields) {
      const g = f.group || 'Dados';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(f);
    }
    for (const [g, fields] of groups) {
      form.append(el('fieldset', {}, el('legend', {}, g),
        el('div', { class: 'grid2' }, ...fields.map((f) => inputFor(f, record[f.name], ro)))));
    }
    for (const c of r.children) {
      const kids = el('div', { class: 'kids' });
      (record[c.name] || []).forEach((k) => kids.append(childRow(c, k, ro)));
      const add = ro ? '' : el('button', { type: 'button', class: 'ghost' }, `+ Adicionar`);
      if (add) add.addEventListener('click', () => kids.append(childRow(c, null, false)));
      form.append(el('fieldset', { 'data-children': c.name }, el('legend', {}, c.label), kids, add ? el('div', {}, add) : ''));
    }

    const msg = el('div', { class: 'msg error', role: 'alert', hidden: '' });
    const save = el('button', { type: 'submit', class: 'btn' }, id ? 'Guardar alterações' : `Criar ${r.singular.toLowerCase()}`);
    const del = id && r.canDelete ? el('button', { type: 'button', class: 'danger-btn' }, 'Apagar') : '';
    const metaLine = id ? el('span', { class: 'meta-line' }, `Criado ${fmtDateTime(record.created_at)} · Alterado ${fmtDateTime(record.updated_at)}`) : '';
    form.append(msg);
    if (!ro) form.append(el('div', { class: 'form-actions' }, save, el('a', { class: 'ghost', href: `#/dados/${key}` }, 'Cancelar'), el('span', { class: 'spacer' }), metaLine, del));
    view.append(form);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {};
      for (const f of r.fields) {
        if (f.type === 'multi') {
          body[f.name] = [...form.querySelectorAll(`[data-multi="${f.name}"]:checked`)].map((x) => Number(x.value));
        } else if (f.type === 'boolean') {
          body[f.name] = form.querySelector(`#f_${f.name}`).checked;
        } else {
          body[f.name] = form.querySelector(`#f_${f.name}`).value;
        }
      }
      for (const c of r.children) {
        body[c.name] = [...form.querySelectorAll(`[data-children="${c.name}"] .kid`)].map((row) => {
          const o = {};
          row.querySelectorAll('[data-child]').forEach((inp) => { o[inp.dataset.child] = inp.value; });
          return o;
        });
      }
      save.disabled = true; msg.hidden = true;
      const { ok, data } = id ? await api('PUT', `/api/r/${key}/${id}`, body) : await api('POST', `/api/r/${key}`, body);
      save.disabled = false;
      if (!ok) { msg.textContent = data.message || 'Não foi possível guardar.'; msg.hidden = false; msg.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      delete state.optionsCache[key];
      refreshDatalist('skills');
      if (key === 'vehicles') setTimeout(loadNotifications, 1500);
      toast(id ? 'Alterações guardadas' : `${r.singular} criado(a)`);
      location.hash = `#/dados/${key}`;
    });

    if (del) del.addEventListener('click', async () => {
      if (!window.confirm(`Apagar este registo definitivamente? Se só deixou de o usar, prefira desmarcar "Activo".`)) return;
      const { ok, data } = await api('DELETE', `/api/r/${key}/${id}`);
      if (!ok) { msg.textContent = data.message || 'Não foi possível apagar.'; msg.hidden = false; return; }
      delete state.optionsCache[key];
      toast('Registo apagado');
      location.hash = `#/dados/${key}`;
    });
  }

  // ================= UTILIZADORES =================
  async function usersView() {
    if (state.me.role.level < 50) { setTitle('Sem acesso'); view.append(errorBox('Sem permissão.')); return; }
    const newBtn = el('button', { class: 'btn' }, '+ Dar acesso');
    setTitle('Utilizadores & acessos', [newBtn]);

    const [rolesRes, candRes] = await Promise.all([api('GET', '/api/users/roles'), api('GET', '/api/users/candidates')]);
    const roles = rolesRes.ok ? rolesRes.data.roles : [];
    const people = candRes.ok ? candRes.data.people : [];

    const panel = el('div');
    const box = el('div');
    view.append(el('p', { class: 'muted' },
      'Quem tem conta consegue entrar na plataforma. Pode dar acesso a uma pessoa dos Dados base ou criar uma conta avulsa.'), panel, box);

    function showSecret(title, username, pass) {
      panel.replaceChildren(el('div', { class: 'secret' },
        el('strong', {}, title),
        el('dl', {}, el('dt', {}, 'Empresa'), el('dd', {}, state.me.company.slug),
          el('dt', {}, 'Utilizador'), el('dd', {}, username),
          el('dt', {}, 'Password temporária'), el('dd', {}, el('code', {}, pass))),
        el('p', { class: 'muted' }, 'Envie por um canal seguro. Não volta a ser mostrada. Será pedida uma nova password no primeiro login.'),
        el('button', { class: 'ghost', onclick: () => panel.replaceChildren() }, 'Fechar')));
    }

    newBtn.addEventListener('click', () => {
      const person = el('select', { id: 'u-person' }, el('option', { value: '' }, '— Conta avulsa (sem ficha) —'),
        ...people.map((p) => el('option', { value: String(p.id) }, `${p.name}${p.email ? ' · ' + p.email : ''}`)));
      const fullName = el('input', { id: 'u-name', type: 'text', maxlength: '150' });
      const username = el('input', { id: 'u-user', type: 'text', maxlength: '64', autocapitalize: 'none', spellcheck: 'false' });
      const email = el('input', { id: 'u-email', type: 'email', maxlength: '190' });
      const role = el('select', { id: 'u-role' }, ...roles.map((r) => el('option', { value: r.code }, r.name)));
      role.value = roles.some((r) => r.code === 'funcionario') ? 'funcionario' : (roles[0] && roles[0].code) || '';
      const msg = el('div', { class: 'msg error', hidden: '' });
      const toUser = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().split(/\s+/).filter(Boolean)
        .reduce((a, w, i, arr) => (i === 0 ? w : i === arr.length - 1 ? `${a}.${w}` : a), '').replace(/[^a-z0-9._-]/g, '');
      person.addEventListener('change', () => {
        const p = people.find((x) => String(x.id) === person.value);
        if (p) { fullName.value = p.name; email.value = p.email || ''; username.value = toUser(p.name); }
      });
      fullName.addEventListener('input', () => { if (!username.dataset.touched) username.value = toUser(fullName.value); });
      username.addEventListener('input', () => { username.dataset.touched = '1'; });

      const form = el('form', { class: 'card form', novalidate: '' },
        el('h2', {}, 'Dar acesso à plataforma'),
        el('div', { class: 'grid2' },
          el('div', { class: 'field wide' }, el('label', { for: 'u-person' }, 'Pessoa dos Dados base'), person),
          el('div', { class: 'field' }, el('label', { for: 'u-name' }, 'Nome completo *'), fullName),
          el('div', { class: 'field' }, el('label', { for: 'u-user' }, 'Utilizador *'), username),
          el('div', { class: 'field' }, el('label', { for: 'u-email' }, 'Email'), email),
          el('div', { class: 'field' }, el('label', { for: 'u-role' }, 'Perfil *'), role)),
        msg,
        el('div', { class: 'form-actions' },
          el('button', { type: 'submit', class: 'btn' }, 'Criar conta'),
          el('button', { type: 'button', class: 'ghost', onclick: () => panel.replaceChildren() }, 'Cancelar')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const { ok, data } = await api('POST', '/api/users', {
          personId: person.value || null, fullName: fullName.value, username: username.value, email: email.value, roleCode: role.value,
        });
        if (!ok) { msg.textContent = data.message || 'Não foi possível criar.'; msg.hidden = false; return; }
        showSecret('Conta criada ✔', data.username, data.tempPassword);
        const idx = people.findIndex((p) => String(p.id) === person.value);
        if (idx >= 0) people.splice(idx, 1);
        load();
      });
      panel.replaceChildren(form);
      (people.length ? person : fullName).focus();
    });

    async function load() {
      const { ok, data } = await api('GET', '/api/users');
      if (!ok) { box.replaceChildren(errorBox(data.message || 'Erro ao carregar.')); return; }
      const tbody = el('tbody');
      for (const u of data.users) {
        const locked = u.locked_until && new Date(u.locked_until) > new Date();
        const status = !u.is_active ? el('span', { class: 'pill off' }, 'Desactivado')
          : locked ? el('span', { class: 'pill warn' }, 'Bloqueado')
          : u.must_change_password ? el('span', { class: 'pill' }, 'A aguardar 1.º login')
          : el('span', { class: 'pill on' }, 'Activo');
        let actions = el('td', { class: 'muted' }, u.id === state.me.id ? 'Você' : '');
        if (u.canManage) {
          const roleSel = el('select', { 'aria-label': 'Perfil' }, ...roles.map((r) => el('option', { value: r.code }, r.name)));
          roleSel.value = u.role_code;
          roleSel.addEventListener('change', async () => {
            const { ok: k, data: d } = await api('PUT', `/api/users/${u.id}`, { roleCode: roleSel.value });
            toast(k ? 'Perfil alterado' : d.message || 'Erro'); load();
          });
          const toggle = el('button', { class: 'ghost' }, u.is_active ? 'Desactivar' : 'Activar');
          toggle.addEventListener('click', async () => {
            if (u.is_active && !window.confirm(`Desactivar ${u.full_name}? Deixa de conseguir entrar.`)) return;
            await api('PUT', `/api/users/${u.id}`, { isActive: !u.is_active }); load();
          });
          const reset = el('button', { class: 'ghost' }, 'Nova password');
          reset.addEventListener('click', async () => {
            if (!window.confirm(`Gerar uma nova password temporária para ${u.full_name}?`)) return;
            const { ok: k, data: d } = await api('POST', `/api/users/${u.id}/reset-password`);
            if (k) { showSecret('Nova password gerada', d.username, d.tempPassword); window.scrollTo(0, 0); } else toast(d.message || 'Erro');
          });
          const extra = locked ? el('button', { class: 'ghost', onclick: async () => { await api('PUT', `/api/users/${u.id}`, { unlock: true }); load(); } }, 'Desbloquear') : '';
          actions = el('td', {}, el('div', { class: 'toolbar' }, roleSel, toggle, reset, extra));
        }
        tbody.append(el('tr', {},
          el('td', { class: 'first' }, u.full_name, el('div', { class: 'muted' }, u.username)),
          el('td', {}, el('span', { class: 'pill accent' }, u.role_name)),
          el('td', {}, status),
          el('td', {}, fmtDateTime(u.last_login_at)),
          actions));
      }
      box.replaceChildren(el('div', { class: 'table-card' }, el('div', { class: 'table-scroll' },
        el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['Nome', 'Perfil', 'Estado', 'Último acesso', ''].map((h) => el('th', {}, h)))),
          tbody))));
    }
    load();
  }

  // ================= A MINHA CONTA =================
  async function accountView() {
    setTitle('A minha conta');
    view.append(
      el('div', { class: 'card' },
        el('div', { class: 'toolbar' },
          el('span', { class: 'avatar' }, initials(state.me.fullName)),
          el('div', {}, el('h2', {}, state.me.fullName), el('div', { class: 'muted' }, `${state.me.username} · ${state.me.role.name}`))),
        el('div', { class: 'grid2' },
          el('div', {}, el('div', { class: 'muted' }, 'Empresa'), state.me.company.name),
          el('div', {}, el('div', { class: 'muted' }, 'Código da empresa'), state.me.company.slug),
          el('div', {}, el('div', { class: 'muted' }, 'Email'), state.me.email || '—'))),
      el('div', { class: 'card' },
        el('h2', {}, 'Segurança'),
        el('p', { class: 'muted' }, 'Altere a sua password regularmente. Ao alterar, todas as outras sessões abertas são terminadas.'),
        el('a', { class: 'btn', href: '/alterar-password' }, 'Alterar password')),
      el('div', { class: 'card' },
        el('h2', {}, 'Em breve'),
        el('p', { class: 'muted' }, 'Perfil completo, foto, contactos de emergência, documentos, férias, certificados e calendários externos.')));
  }

  route();
})();
