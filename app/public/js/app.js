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
  buildTabbar(); applyMode();
  window.matchMedia('(max-width: 760px)').addEventListener('change', applyMode);
  // Telemóvel: confirma o registo das notificações deste dispositivo (se já autorizou)
  if (window.AV_PWA_PUSH) setTimeout(() => window.AV_PWA_PUSH.sync(), 2500);
  const metaRes = await api('GET', '/api/meta');
  state.meta = metaRes.ok ? metaRes.data : { resources: {}, departments: [] };

  $('company-name').textContent = state.me.company.name;
  // Logotipo da empresa no lugar da marca AVCREW (se existir)
  function applyBrand(url) {
    const logo = document.querySelector('.side-head .logo');
    if (url) {
      logo.replaceChildren(el('img', { src: url, alt: state.me.company.name, class: 'brand-logo' }));
      logo.classList.add('has-img');
    } else {
      logo.replaceChildren(el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', {}, 'AV', el('b', {}, 'CREW')));
      logo.classList.remove('has-img');
    }
  }
  applyBrand(state.me.logo);
  $('user-name').textContent = state.me.fullName;
  $('user-role').textContent = state.me.role.name;
  // Demo pública: aviso fixo (tudo é reposto ao sair) e sem nada que envie emails
  if (state.me.demo) {
    document.body.classList.add('is-demo');
    const bar = el('div', { class: 'demo-bar' }, el('b', {}, 'DEMO'), ' Está numa empresa de demonstração com dados inventados — mexa à vontade, tudo volta ao início quando sair. ',
      el('a', { href: '/#demo' }, 'Trocar de papel'));
    view.parentNode.insertBefore(bar, view.parentNode.firstChild);
  }
  $('avatar').textContent = initials(state.me.fullName);

  // Menu: esconde o que o perfil não pode ver (o servidor valida sempre)
  document.querySelectorAll('[data-res]').forEach((a) => { if (!state.meta.resources[a.dataset.res]) a.remove(); });
  if (!Object.keys(state.meta.resources).length) document.querySelector('[data-need="dados"]')?.remove();
  document.querySelectorAll('[data-min-level]').forEach((n) => { if (state.me.role.level < Number(n.dataset.minLevel)) n.remove(); });
  // Área de finanças: Moderação/Admin e o grupo Financeiro; os atalhos "da equipa" só aparecem ao Financeiro
  document.querySelectorAll('[data-cap="finance"]').forEach((n) => { if (!state.me.finance || (n.dataset.onlyFin && state.me.role.code !== 'financeiro')) n.remove(); });
  // Botão "Instalar app" (Android/iPhone/computador)
  const instBtn = document.getElementById('install-app');
  if (instBtn && window.AV_PWA) {
    const sync = () => { instBtn.hidden = !window.AV_PWA.canInstall(); };
    document.addEventListener('av-installable', sync); sync();
    instBtn.addEventListener('click', async () => {
      const r = await window.AV_PWA.install();
      if (r === 'ios') window.alert('No iPhone/iPad (Safari): toque em Partilhar (□↑) e depois em "Adicionar ao ecrã principal".');
      else if (r === 'https') window.alert('Para instalar a aplicação o site tem de abrir com https:// (domínio com certificado). Peça ao administrador para activar o domínio seguro.');
      else if (r === 'menu') window.alert('Abra o menu do browser (⋮) e escolha "Instalar aplicação" ou "Adicionar ao ecrã principal".');
      sync();
    });
  }
  document.querySelectorAll('[data-ptype]').forEach((n) => { if (!n.dataset.ptype.split(',').includes(state.me.personType)) n.remove(); });
  document.querySelectorAll('[data-max-level]').forEach((n) => { if (state.me.role.level > Number(n.dataset.maxLevel)) n.remove(); });
  // Menu em leque: secções fechadas, abrem ao tocar (fica lembrado); grupos vazios desaparecem
  const NAV_KEY = 'avcrew_nav_open';
  let navOpen = [];
  try { navOpen = JSON.parse(localStorage.getItem(NAV_KEY) || '[]'); } catch { navOpen = []; }
  document.querySelectorAll('#nav .nav-group').forEach((g) => {
    if (!g.querySelector('.nav-items a')) { g.remove(); return; }
    const btn = g.querySelector('.nav-sec');
    btn.setAttribute('aria-expanded', 'false');
    const set = (open) => { g.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); };
    set(navOpen.includes(g.dataset.group));
    btn.addEventListener('click', () => {
      const open = !g.classList.contains('open');
      set(open);
      navOpen = open ? [...new Set([...navOpen, g.dataset.group])] : navOpen.filter((x) => x !== g.dataset.group);
      try { localStorage.setItem(NAV_KEY, JSON.stringify(navOpen)); } catch { /* ignorar */ }
    });
  });

  $('logout').addEventListener('click', AV.logout);
  $('theme').addEventListener('click', () => {
    const t = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('avcrew_theme', t); } catch { /* ignorar */ }
  });
  const closeMenu = () => { $('side').classList.remove('open'); $('scrim').classList.remove('open'); };

  // ---------- Telemóvel: experiência própria (barra de navegação em baixo) ----------
  function buildTabbar() {
    const bar = $('tabbar');
    const mgr = state.me.role.level >= 50;
    const fin = state.me.role.code === 'financeiro';
    const items = fin
      ? [['freelancers', '🧾', 'Faturas'], ['despesas?scope=team', '💶', 'Despesas'], ['horas?scope=team', '⏱', 'Horas'], ['financas/pessoas', '👥', 'Pessoas']]
      : mgr
      ? [['hoje', '⏱', 'Hoje'], ['calendario', '📅', 'Calendário'], ['aprovar', '✔', 'Aprovar'], ['eventos', '🎤', 'Eventos']]
      : [['hoje', '⏱', 'Hoje'], ['calendario', '📅', 'Calendário'], ['meus-servicos', '🗓', 'Serviços'],
        ['freelancer', 'prestador'].includes(state.me.personType) ? ['faturas', '🧾', 'Faturas'] : ['despesas', '🧾', 'Despesas']];
    bar.replaceChildren(...items.map(([r, ic, t]) => el('a', { href: `#/${r}`, 'data-route': r.split('?')[0] }, el('span', { class: 'tb-i' }, ic), el('span', { class: 'tb-l' }, t))),
      el('button', { type: 'button', class: 'more', onclick: () => { $('side').classList.add('open'); $('scrim').classList.add('open'); } }, el('span', { class: 'tb-i' }, '☰'), el('span', { class: 'tb-l' }, 'Mais')));
  }
  function applyMode() {
    const m = window.matchMedia('(max-width: 760px)').matches;
    document.body.classList.toggle('m', m);
    $('tabbar').hidden = !m;
  }
  $('burger').addEventListener('click', () => { $('side').classList.add('open'); $('scrim').classList.add('open'); });
  $('scrim').addEventListener('click', closeMenu);

  // ---------- Notificações ----------
  // Contadores no menu: o que precisa de atenção (pedidos, aprovações) + notificações por ler dessa secção
  let lastNotifs = [];
  async function loadBadges(notifs = lastNotifs) {
    lastNotifs = notifs || [];
    const r = await api('GET', '/api/badges');
    const counts = { ...(r.ok ? r.data.badges : {}) };
    const extra = {};
    for (const n of notifs || []) {
      if (n.read_at || !n.link) continue;
      const route = n.link.replace(/^#\/?/, '').split(/[/?]/)[0];
      if (route) extra[route] = (extra[route] || 0) + 1;
    }
    for (const [k, v] of Object.entries(extra)) if (!counts[k]) counts[k] = v;
    let any = 0;
    counts.aprovar = (counts.despesas || 0) + (counts.ausencias || 0);
    document.querySelectorAll('#nav a[data-route], #tabbar a[data-route]').forEach((a) => {
      const key = a.dataset.route.split('/')[0];
      let b = a.querySelector('.badge');
      const n = counts[key] || 0;
      if (!n) { if (b) b.remove(); return; }
      if (!b) { b = el('span', { class: 'badge' }); a.append(b); }
      b.textContent = n > 99 ? '99+' : String(n);
      if (a.closest('#nav')) any += n;
    });
    // Secção fechada: mostra a soma dos contadores lá dentro
    document.querySelectorAll('#nav .nav-group').forEach((g) => {
      const sum = [...g.querySelectorAll('.nav-items .badge')].reduce((t, b) => t + (parseInt(b.textContent, 10) || 0), 0);
      const btn = g.querySelector('.nav-sec');
      let b = btn.querySelector('.badge');
      if (!sum) { if (b) b.remove(); return; }
      if (!b) { b = el('span', { class: 'badge' }); btn.insertBefore(b, btn.querySelector('.chev')); }
      b.textContent = sum > 99 ? '99+' : String(sum);
    });
    const burger = $('burger');
    if (burger) {
      let d = burger.querySelector('.dot-badge');
      if (any && !d) burger.append(el('span', { class: 'dot-badge' }));
      if (!any && d) d.remove();
    }
  }

  async function loadNotifications() {
    const { ok, data } = await api('GET', '/api/notifications');
    if (!ok) return;
    loadBadges(data.items);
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
    // Início: "Hoje" (ponto) para quem trabalha no terreno e no telemóvel; calendário para responsáveis no computador
    [/^$/, () => { location.replace(state.me.role.code === 'financeiro' ? '#/freelancers' : state.me.role.level < 50 || window.innerWidth < 760 ? '#/hoje' : '#/calendario'); }],
    [/^painel$/, dashboard],
    [/^dados\/([a-z_]+)$/, (m) => resourceList(m[1])],
    [/^dados\/([a-z_]+)\/novo$/, (m) => resourceForm(m[1], null)],
    [/^dados\/([a-z_]+)\/(\d+)$/, (m) => resourceDetail(m[1], Number(m[2]))],
    [/^dados\/([a-z_]+)\/(\d+)\/editar$/, (m) => resourceForm(m[1], Number(m[2]))],
    [/^utilizadores$/, usersView],
    [/^conta$/, accountView],
    [/^definicoes$/, settingsView],
  ];
  // Módulos extra (events.js, calendar.js) registam as suas rotas aqui
  const ctx = { el, api, $, view, state, setTitle, toast, errorBox, fmtDate, fmtDateTime, debounce, getOptions, ensureDatalist, initials, loadNotifications, route };
  for (const ext of window.AV_EXT || []) routes.push(...ext(ctx));
  let badgeTimer = null;
  async function route() {
    clearTimeout(badgeTimer); badgeTimer = setTimeout(() => loadBadges(), 1500);
    const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
    state.query = new URLSearchParams(qs || '');
    closeMenu();
    document.querySelectorAll('#nav a, #tabbar a, .me').forEach((a) => {
      const r = a.dataset.route;
      a.classList.toggle('active', r !== undefined && (r === path || (r && path.startsWith(r + '/'))));
    });
    // A secção da página aberta mostra-se aberta (sem mudar a preferência guardada)
    document.querySelectorAll('#nav .nav-group').forEach((g) => {
      const has = !!g.querySelector('.nav-items a.active');
      g.classList.toggle('has-active', has);
      if (has) { g.classList.add('open'); g.querySelector('.nav-sec').setAttribute('aria-expanded', 'true'); }
    });
    view.replaceChildren();
    for (const [re, fn] of routes) {
      const m = path.match(re);
      if (m) { await fn(m); view.focus({ preventScroll: true }); window.scrollTo(0, 0); return; }
    }
    setTitle('Página não encontrada');
    view.append(el('div', { class: 'card' }, 'Esta página não existe. ', el('a', { href: '#/calendario' }, 'Ir para o calendário')));
  }
  window.addEventListener('hashchange', route);

  // ================= PAINEL (widgets personalizáveis) =================
  const listBody = (items, empty) => (items.length ? el('div', { class: 'alert-list' }, ...items) : el('p', { class: 'muted' }, empty));
  const linkItem = (href, strong, small, cls = '') => el('a', { href, class: cls }, el('strong', {}, strong), el('small', {}, small || ''));
  const shortDate = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}${s.length > 10 ? ' ' + s.slice(11, 16) : ''}` : '');
  const TIPS = [
    ['Capacidades com estrelas', 'Na ficha de cada pessoa registe o que ela sabe fazer (ex.: "Editor de imagem ★★★★"). Ao escalar, filtre por capacidade e nível.'],
    ['Pedir confirmação ou marcar', 'Ao escalar pode "pedir confirmação" (a pessoa aceita ou recusa em Os meus serviços) ou "marcar directamente".'],
    ['Planeamento', 'No Calendário › Planeamento vê quem está ocupado em cada dia — ideal para montar equipas sem sobreposições.'],
    ['Alertas de viaturas', 'Preencha as validades do seguro e da inspeção: a Moderação e o Admin são avisados um mês antes.'],
    ['Acessos por email', 'Ao dar acesso a alguém pode copiar a mensagem pronta ou enviá-la por email com o texto da empresa.'],
    ['Telemóvel', 'A plataforma funciona no telemóvel: os técnicos podem aceitar serviços e ver a morada do local no terreno.'],
    ['Livro de ponto', 'No telemóvel, adicione o widget "Livro de ponto" ao painel: um toque para registar a entrada e outro para a saída.'],
    ['Quilómetros', 'Motoristas: no fim do dia registem os km do conta-quilómetros em Quilómetros — a distância é calculada sozinha.'],
    ['Modo claro/escuro', 'Use o botão "◐ Tema" no menu para alternar entre claro e escuro.'],
  ];
  const isMgr = () => state.me.role.level >= 50;

  // Catálogo de widgets: id → { título, descrição, ícone, quem pode, desenhar }
  const WIDGETS = {
    welcome: { title: 'Boas-vindas', icon: '👋', desc: 'Saudação com o nome, a empresa e o perfil.', render: async (body) => {
      const hour = new Date().getHours();
      const greet = hour < 13 ? 'Bom dia' : hour < 20 ? 'Boa tarde' : 'Boa noite';
      body.append(el('h2', { class: 'greet' }, `${greet}, ${state.me.fullName.split(' ')[0]}`),
        el('p', { class: 'muted' }, `${state.me.company.name} · ${state.me.role.name} · ${new Date().toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}`));
    } },
    shortcuts: { title: 'Atalhos', icon: '⚡', desc: 'Botões rápidos para criar eventos, pessoas, clientes e viaturas.', manager: true, render: async (body) => {
      const links = [['#/eventos/novo', '+ Evento'], ['#/dados/people/novo', '+ Pessoa'], ['#/dados/clients/novo', '+ Cliente'], ['#/dados/locations/novo', '+ Local'], ['#/dados/vehicles/novo', '+ Viatura'], ['#/calendario', 'Calendário'], ['#/meus-servicos', 'Os meus serviços']];
      body.append(el('div', { class: 'shortcut-grid' }, ...links.map(([h, t]) => el('a', { class: 'ghost', href: h }, t))));
    } },
    counters: { title: 'Dados base', icon: '🗂', desc: 'Quantas pessoas, clientes, locais e viaturas activos existem.', manager: true, render: async (body) => {
      const tiles = el('div', { class: 'tiles mini' });
      body.append(tiles);
      for (const [key, r] of Object.entries(state.meta.resources)) {
        const n = el('span', { class: 'n' }, '…');
        tiles.append(el('a', { class: 'tile', href: `#/dados/${key}` }, n, el('span', { class: 'l' }, r.label)));
        api('GET', `/api/r/${key}?f_is_active=1`).then(({ ok, data }) => { n.textContent = ok ? data.total : '—'; });
      }
    } },
    my_services: { title: 'Os meus próximos serviços', icon: '🗓', desc: 'Os seus próximos serviços e os pedidos à espera da sua resposta.', render: async (body) => {
      const { ok, data } = await api('GET', `/api/my/services?today=${localToday()}`);
      if (!ok || !data.linked) { body.append(el('p', { class: 'muted' }, 'A sua conta não está ligada a uma ficha de pessoa.')); return; }
      const pending = data.items.filter((i) => i.status === 'solicitado').length;
      body.append(
        pending ? el('p', {}, el('a', { href: '#/meus-servicos', class: 'pill warn' }, `${pending} pedido${pending > 1 ? 's' : ''} por responder`)) : '',
        listBody(data.items.filter((i) => i.status !== 'rejeitado').slice(0, 6).map((i) => linkItem(i.status === 'solicitado' ? '#/meus-servicos' : `#/eventos/${i.event_id}`,
          `${shortDate(i.start_at)} · ${i.event_title}`, `${i.service_title || i.kind}${i.department ? ' · ' + i.department : ''}${i.status === 'solicitado' ? ' · por confirmar' : ''}`,
          i.status === 'solicitado' ? 'warn' : 'ok')), 'Sem serviços marcados.'),
        el('p', {}, el('a', { href: '#/meus-servicos', class: 'link-btn' }, 'Ver todos ›')));
    } },
    upcoming_events: { title: 'Próximos eventos (14 dias)', icon: '🎤', desc: 'Eventos das próximas duas semanas, com o estado da equipa.', manager: true, render: async (body) => {
      const { ok, data } = await api('GET', `/api/events?scope=upcoming&today=${localToday()}`);
      const limit = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
      const rows = ok ? data.rows.filter((e) => e.start_at.slice(0, 10) <= limit && e.status !== 'cancelado').slice(0, 8) : [];
      body.append(listBody(rows.map((e) => linkItem(`#/eventos/${e.id}`, `${shortDate(e.start_at)} · ${e.title}`,
        `${e.code}${e.location ? ' · ' + e.location : ''}${e.needed ? ` · ${e.confirmed}/${e.needed} marcados` : ''}`,
        e.needed && e.confirmed < e.needed ? 'warn' : 'ok')), 'Sem eventos nas próximas duas semanas.'));
    } },
    pending: { title: 'À espera de resposta', icon: '⏳', desc: 'Pedidos de serviço enviados que ainda não tiveram resposta.', manager: true, data: 'dash', render: async (body, d) => {
      body.append(listBody(d.pending.map((a) => linkItem(`#/eventos/${a.event_id}`, a.name,
        `${a.code} · ${a.event_title} · ${shortDate(a.start_at)}${a.days_waiting ? ` · há ${a.days_waiting} dia(s)` : ''}`, 'warn')), 'Todos os pedidos foram respondidos. 👍'),
      d.pendingTotal > d.pending.length ? el('p', { class: 'muted' }, `e mais ${d.pendingTotal - d.pending.length}…`) : '');
    } },
    understaffed: { title: 'Equipa em falta', icon: '⚠', desc: 'Eventos das próximas 3 semanas com menos pessoas marcadas do que as necessárias.', manager: true, data: 'dash', render: async (body, d) => {
      body.append(listBody(d.understaffed.map((e) => linkItem(`#/eventos/${e.id}`, `${e.code} · ${e.title}`, `${shortDate(e.start_at)} · ${e.confirmed} de ${e.needed} marcados`, 'err')),
        'Todos os eventos têm a equipa completa.'));
    } },
    declined: { title: 'Recusas recentes', icon: '✋', desc: 'Quem recusou serviços nos últimos 7 dias (e o motivo).', manager: true, data: 'dash', render: async (body, d) => {
      body.append(listBody(d.declined.map((a) => linkItem(`#/eventos/${a.event_id}`, `${a.name} recusou`, `${a.code} · ${a.event_title}${a.response_note ? ` — “${a.response_note}”` : ''}`, 'err')),
        'Sem recusas nos últimos 7 dias.'));
    } },
    birthdays: { title: 'Aniversários', icon: '🎂', desc: 'Aniversários dos próximos 30 dias.', data: 'dash', render: async (body, d) => {
      body.append(listBody(d.birthdays.map((b) => el(isMgr() ? 'a' : 'div', isMgr() ? { href: `#/dados/people/${b.personId}`, class: 'bday' } : { class: 'bday' },
        el('strong', {}, `🎂 ${b.name}`), el('small', {}, `${b.date === localToday() ? 'Hoje!' : shortDate(b.date)}${b.age ? ` · faz ${b.age} anos` : ''}`))),
      'Nenhum aniversário nos próximos 30 dias.'));
    } },
    alerts: { title: 'Alertas', icon: '🔔', desc: 'Notificações por ler: validades de viaturas, pedidos, respostas.', render: async (body) => {
      const { ok, data } = await api('GET', '/api/notifications');
      const unread = ok ? data.items.filter((n) => !n.read_at).slice(0, 6) : [];
      body.append(listBody(unread.map((n) => linkItem(n.link || '#/painel', n.title, n.body)), 'Sem alertas pendentes. 👍'));
    } },
    my_tasks: { title: 'As minhas tarefas', icon: '✅', desc: 'Tarefas por fazer atribuídas a si.', render: async (body) => {
      const { ok, data } = await api('GET', '/api/tasks?scope=mine&status=open');
      const rows = ok ? data.tasks.slice(0, 7) : [];
      body.append(listBody(rows.map((t) => {
        const late = t.due_date && t.due_date < localToday();
        return linkItem('#/tarefas', t.title, [t.due_date ? `${late ? 'Atrasada · ' : 'até '}${shortDate(t.due_date)}` : '', t.event_code, t.priority === 'alta' ? 'prioridade alta' : ''].filter(Boolean).join(' · '),
          late || t.priority === 'alta' ? 'err' : 'ok');
      }), 'Nada por fazer. 👍'), el('p', {}, el('a', { href: '#/tarefas', class: 'link-btn' }, 'Ver tarefas ›')));
    } },
    absences: { title: 'Ausências', icon: '🏖', desc: 'Quem está ausente nos próximos 7 dias e pedidos por aprovar.', render: async (body) => {
      const to = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
      const [cur, pend] = await Promise.all([
        api('GET', `/api/absences?from=${localToday()}&to=${to}`),
        isMgr() ? api('GET', '/api/absences?scope=pending') : Promise.resolve({ ok: false }),
      ]);
      const pendN = pend.ok ? pend.data.absences.filter((a) => a.person_id !== pend.data.myPersonId).length : 0;
      const rows = cur.ok ? cur.data.absences.filter((a) => a.status === 'aprovado') : [];
      body.append(pendN ? el('p', {}, el('a', { href: '#/ausencias', class: 'pill warn' }, `${pendN} pedido${pendN > 1 ? 's' : ''} por aprovar`)) : '',
        listBody(rows.map((a) => linkItem('#/ausencias', a.person, `${a.kind} · ${shortDate(a.start_date)} → ${shortDate(a.end_date)}`, 'bday')), 'Ninguém ausente nos próximos 7 dias.'));
    } },
    instructions: { title: 'Instruções por confirmar', icon: '📋', desc: 'Instruções de serviço que ainda não confirmou ter lido.', render: async (body) => {
      const { ok, data } = await api('GET', '/api/instructions');
      const rows = ok ? data.instructions.filter((i) => !i.my_ack) : [];
      body.append(listBody(rows.map((i) => linkItem('#/instrucoes', i.title, i.department || 'Todos', 'warn')), 'Todas as instruções foram lidas. 👍'));
    } },
    clock: { title: 'Livro de ponto', icon: '⏱', desc: 'Registar entrada e saída (ponto) e os km da viatura, no telemóvel ou computador.', render: async (body) => {
      if (!window.AV_MONEY) return;
      const kmBox = el('div');
      body.append(await window.AV_MONEY.clockCard(null, kmBox), kmBox, el('p', {}, el('a', { href: '#/horas', class: 'link-btn' }, 'Ver as minhas horas ›')));
    } },
    approvals: { title: 'Aprovações', icon: '✔', desc: 'Despesas e férias à espera de aprovação.', manager: true, render: async (body) => {
      const [x, a] = await Promise.all([api('GET', '/api/expenses?scope=pending'), api('GET', '/api/absences?scope=pending')]);
      const nX = x.ok ? x.data.expenses.filter((e) => e.person_id !== x.data.myPersonId).length : 0;
      const nA = a.ok ? a.data.absences.filter((e) => e.person_id !== a.data.myPersonId).length : 0;
      const items = [[nX, 'despesa(s)', '#/aprovar'], [nA, 'pedido(s) de ausência', '#/aprovar']].filter(([n]) => n);
      body.append(listBody(items.map(([n, l, h]) => linkItem(h, `${n} ${l}`, 'por aprovar', 'warn')), 'Nada por aprovar. 👍'));
    } },
    vacation: { title: 'As minhas férias', icon: '🏖', desc: 'Dias de férias disponíveis este ano.', render: async (body) => {
      const { ok, data } = await api('GET', `/api/vacation?year=${localToday().slice(0, 4)}`);
      if (!ok || !data.applies) { body.append(el('p', { class: 'muted' }, 'Sem saldo de férias (só para funcionários).')); return; }
      const b = data.balance;
      body.append(el('div', { class: 'vac-big' }, el('strong', {}, String(b.available).replace('.', ',')), el('span', {}, 'dias disponíveis')),
        el('p', { class: 'muted' }, `Direito ${b.total} · gozados ${b.used} · pendentes ${b.pending}`),
        el('p', {}, el('a', { href: '#/ausencias', class: 'link-btn' }, 'Pedir férias ›')));
    } },
    tips: { title: 'Já sabia?', icon: '💡', desc: 'Dicas para tirar partido da plataforma.', render: async (body) => {
      let i = Math.floor(Math.random() * TIPS.length);
      const h = el('strong', {}); const p = el('p', { class: 'muted' });
      const show = () => { h.textContent = TIPS[i][0]; p.textContent = TIPS[i][1]; };
      const next = el('button', { class: 'link-btn' }, 'Próxima dica ›');
      next.addEventListener('click', () => { i = (i + 1) % TIPS.length; show(); });
      show();
      body.append(h, p, next);
    } },
  };
  const available = () => Object.entries(WIDGETS).filter(([, w]) => !w.manager || isMgr()).map(([id]) => id);
  const defaultLayout = () => ({
    widgets: (isMgr()
      ? ['welcome', 'clock', 'shortcuts', 'approvals', 'my_services', 'upcoming_events', 'pending', 'understaffed', 'my_tasks', 'absences', 'declined', 'birthdays', 'alerts', 'tips']
      : ['welcome', 'clock', 'my_services', 'vacation', 'my_tasks', 'instructions', 'alerts', 'birthdays', 'tips']).filter((w) => available().includes(w)),
    wide: isMgr() ? ['welcome'] : ['welcome'],
  });

  async function dashboard() {
    const pref = await api('GET', '/api/me/prefs/dashboard');
    let layout = pref.ok && pref.data.value ? pref.data.value : defaultLayout();
    layout.widgets = layout.widgets.filter((w) => available().includes(w));
    layout.wide = layout.wide || [];
    let editing = false;

    const editBtn = el('button', { class: 'ghost' }, '✎ Editar painel');
    const addBtn = el('button', { class: 'btn' }, '+ Adicionar widget');
    setTitle('Painel', [addBtn, editBtn]);
    const grid = el('div', { class: 'dash-grid' });
    const picker = el('div');
    view.append(picker, grid);

    async function save() {
      const r = await api('PUT', '/api/me/prefs/dashboard', { value: layout });
      if (!r.ok) toast(r.data.message || 'Não foi possível guardar o painel.');
    }

    async function draw() {
      grid.classList.toggle('editing', editing);
      editBtn.textContent = editing ? '✔ Concluir' : '✎ Editar painel';
      grid.replaceChildren();
      if (!layout.widgets.length) {
        grid.append(el('div', { class: 'card empty-state wide' }, el('h2', {}, 'O painel está vazio'),
          el('p', {}, 'Adicione os widgets que quer ver.'), el('button', { class: 'btn', onclick: openPicker }, '+ Adicionar widget')));
        return;
      }
      const needDash = layout.widgets.some((id) => WIDGETS[id].data === 'dash');
      const dashP = needDash ? api('GET', `/api/dashboard?today=${localToday()}`) : null;
      layout.widgets.forEach((id, idx) => {
        const w = WIDGETS[id];
        const body = el('div', { class: 'w-body' }, el('p', { class: 'muted' }, 'A carregar…'));
        const card = el('section', { class: 'card widget' + (layout.wide.includes(id) ? ' wide' : '') + (id === 'welcome' ? ' w-welcome' : '') });
        const head = el('div', { class: 'w-head' }, id === 'welcome' ? el('span') : el('h2', {}, `${w.icon} ${w.title}`));
        if (editing) {
          const tools = el('div', { class: 'w-tools' });
          const btn = (txt, title, fn, disabled) => { const b = el('button', { class: 'icon-btn tool', title, 'aria-label': title }, txt); b.disabled = !!disabled; b.addEventListener('click', fn); return b; };
          tools.append(
            btn('↑', 'Subir', async () => { [layout.widgets[idx - 1], layout.widgets[idx]] = [layout.widgets[idx], layout.widgets[idx - 1]]; await save(); draw(); }, idx === 0),
            btn('↓', 'Descer', async () => { [layout.widgets[idx + 1], layout.widgets[idx]] = [layout.widgets[idx], layout.widgets[idx + 1]]; await save(); draw(); }, idx === layout.widgets.length - 1),
            btn('⇔', layout.wide.includes(id) ? 'Estreitar' : 'Alargar', async () => {
              layout.wide = layout.wide.includes(id) ? layout.wide.filter((x) => x !== id) : [...layout.wide, id]; await save(); draw();
            }),
            btn('✕', 'Retirar do painel', async () => { layout.widgets = layout.widgets.filter((x) => x !== id); layout.wide = layout.wide.filter((x) => x !== id); await save(); draw(); }));
          head.append(tools);
        }
        card.append(head, body);
        grid.append(card);
        (async () => {
          try {
            const d = w.data === 'dash' ? (await dashP).data : null;
            body.replaceChildren();
            await w.render(body, d);
          } catch { body.replaceChildren(el('p', { class: 'muted' }, 'Não foi possível carregar.')); }
        })();
      });
    }

    function openPicker() {
      const missing = available().filter((id) => !layout.widgets.includes(id));
      const close = el('button', { class: 'ghost' }, 'Fechar');
      close.addEventListener('click', () => picker.replaceChildren());
      const reset = el('button', { class: 'link-btn' }, 'Repor o painel original');
      reset.addEventListener('click', async () => {
        if (!window.confirm('Repor os widgets e a ordem originais?')) return;
        await api('PUT', '/api/me/prefs/dashboard', { value: null });
        layout = defaultLayout(); picker.replaceChildren(); draw();
      });
      picker.replaceChildren(el('div', { class: 'card widget-picker' },
        el('div', { class: 'section-head' }, el('h2', {}, 'Adicionar widget'), close),
        missing.length
          ? el('div', { class: 'wp-list' }, ...missing.map((id) => {
            const w = WIDGETS[id];
            const add = el('button', { class: 'btn' }, 'Adicionar');
            add.addEventListener('click', async () => { layout.widgets.push(id); await save(); openPicker(); draw(); toast(`“${w.title}” adicionado`); });
            return el('div', { class: 'wp-item' }, el('span', { class: 'wp-icon' }, w.icon),
              el('div', { class: 'grow' }, el('strong', {}, w.title), el('p', { class: 'muted' }, w.desc)), add);
          }))
          : el('p', { class: 'muted' }, 'Já tem todos os widgets disponíveis no painel.'),
        el('div', { class: 'toolbar add-row' }, reset)));
      picker.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    editBtn.addEventListener('click', () => { editing = !editing; draw(); });
    addBtn.addEventListener('click', openPicker);
    draw();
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
      if (v && (f.expiry || /_due$/.test(f.name))) {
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
      ...(r.listExtras || []).filter((x) => !x.hidden).map((x) => ({ ...x, type: 'extra' })),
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
        const tr = el('tr', { tabindex: '0', class: key === 'people' && ['freelancer', 'prestador'].includes(row.type) ? 'row-fl' : '' }, ...listFields.map((f, i) => el('td', { class: i === 0 ? 'first' : '' },
          // Pessoas: foto pequena antes do nome e destaque de freelancer/prestador
          key === 'people' && f.name === 'first_name' ? el('span', { class: 'pname' }, AV.avatar(row.id, `${row.first_name || ''} ${row.last_name || ''}`, row._photo, 'xs'), el('span', {}, row.first_name || ''))
            : key === 'people' && f.name === 'type' && row.type !== 'funcionario' ? AV.typeTag(row.type)
            : cellValue(f, row))));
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

  // ================= FICHA (só consulta) =================
  const STATUS_EV = { proposta: ['Proposta', ''], confirmado: ['Confirmado', 'on'], concluido: ['Concluído', 'accent'], cancelado: ['Cancelado', 'off'] };
  function displayValue(f, v, record) {
    if (f.type === 'boolean') return el('span', { class: 'pill ' + (v ? 'on' : 'off') }, v ? 'Sim' : 'Não');
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return el('span', { class: 'muted' }, '—');
    if (f.type === 'select') return (f.options.find(([o]) => o === v) || [, v])[1];
    if (f.type === 'date') {
      const txt = fmtDate(v);
      if (f.expiry || /_due$/.test(f.name)) {
        const days = Math.ceil((new Date(v + 'T00:00:00') - new Date()) / 864e5);
        if (days < 0) return el('span', {}, txt, ' ', el('span', { class: 'pill off' }, 'expirado'));
        if (days <= 30) return el('span', {}, txt, ' ', el('span', { class: 'pill warn' }, `faltam ${days} dia${days === 1 ? '' : 's'}`));
      }
      if (f.name === 'birth_date') {
        const b = new Date(v + 'T00:00:00'); const n = new Date();
        const age = n.getFullYear() - b.getFullYear() - ((n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) ? 1 : 0);
        return `${txt} (${age} anos)`;
      }
      return txt;
    }
    if (f.type === 'multi') return el('div', { class: 'chips-ro' }, ...v.map((idv) => el('span', { class: 'pill' }, (state.meta.departments.find((d) => d.id === idv) || {}).name || idv)));
    if (f.type === 'ref') {
      const span = el('span', {}, '…');
      getOptions(f.ref).then((opts) => {
        const o = opts.find((x) => x.id === v);
        span.replaceChildren(o ? el('a', { href: `#/dados/${f.ref}/${v}` }, o.label) : `#${v}`);
      });
      return span;
    }
    if (f.type === 'file') {
      const meta = record && record[`${f.name}__file`];
      return meta ? el('a', { href: `/api/files/${v}`, target: '_blank', rel: 'noopener', class: 'file-chip' }, `📎 ${meta.original_name}`, el('small', {}, AV.fmtSize(meta.size))) : `#${v}`;
    }
    if (f.type === 'email') return el('a', { href: `mailto:${v}` }, v);
    if (f.type === 'tel') return el('a', { href: `tel:${String(v).replace(/[^0-9+]/g, '')}` }, v);
    if (f.name === 'website') {
      const url = /^https?:\/\//i.test(v) ? v : `https://${v}`;
      return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, v);
    }
    if (f.encrypted) {
      const shown = el('span', { class: 'mono' }, '•••••••••');
      const btn = el('button', { class: 'link-btn' }, 'Mostrar');
      btn.addEventListener('click', () => { const hide = btn.textContent === 'Ocultar'; shown.textContent = hide ? '•••••••••' : v; btn.textContent = hide ? 'Mostrar' : 'Ocultar'; });
      return el('span', {}, shown, ' ', btn);
    }
    if (f.type === 'textarea') return el('div', { class: 'pre' }, v);
    return String(v);
  }

  async function resourceDetail(key, id) {
    const r = state.meta.resources[key];
    if (!r) { setTitle('Sem acesso'); view.append(errorBox('Não tem permissão para ver esta área.')); return; }
    const { ok, data } = await api('GET', `/api/r/${key}/${id}`);
    if (!ok) { setTitle(r.label); view.append(errorBox(data.message || 'Registo não encontrado.')); return; }
    const rec = data.record;
    setTitle(rec._title || r.singular, [
      el('a', { class: 'ghost', href: `#/dados/${key}` }, `‹ ${r.label}`),
      r.canEdit ? el('a', { class: 'btn', href: `#/dados/${key}/${id}/editar` }, '✎ Editar') : '',
    ].filter(Boolean));

    // Cabeçalho
    const headPills = [];
    for (const f of r.fields) {
      if (f.type === 'select' && f.required && rec[f.name]) headPills.push(el('span', { class: 'pill accent' }, (f.options.find(([o]) => o === rec[f.name]) || [, rec[f.name]])[1]));
    }
    if ('is_active' in rec) headPills.push(el('span', { class: 'pill ' + (rec.is_active ? 'on' : 'off') }, rec.is_active ? 'Activo' : 'Inactivo'));
    const photo = key === 'people' ? el('img', { class: 'avatar-lg', alt: '', src: `/api/photos/${id}` }) : null;
    if (key === 'people' && ['freelancer', 'prestador'].includes(rec.type) && state.me.finance) headPills.push(el('a', { class: 'pill accent', href: `#/freelancers/${id}` }, '🧾 Faturas e condições ›'));
    if (photo) photo.addEventListener('error', () => photo.replaceWith(el('span', { class: 'avatar avatar-lg' }, initials(rec._title))));
    view.append(el('div', { class: 'card detail-head' },
      photo || '',
      el('div', { class: 'grow' }, el('h2', {}, rec._title || r.singular), el('div', { class: 'chips-ro' }, ...headPills),
        el('div', { class: 'meta-line' }, `Criado ${fmtDateTime(rec.created_at)} · Última alteração ${fmtDateTime(rec.updated_at)}`)),
      key === 'people' ? el('a', { class: 'btn', href: `#/pessoas/${id}/eventos` }, '📅 Eventos realizados') : '',
      key === 'locations' ? AV.directionsBtn({ name: rec.name, address: rec.address, postal: rec.postal_code, city: rec.city, gps: rec.gps }, 'btn') : '',
      r.canEdit ? el('a', { class: 'btn', href: `#/dados/${key}/${id}/editar` }, '✎ Editar') : ''));

    // Acesso à plataforma (pessoas)
    if (key === 'people' && state.me.role.level >= 50) {
      view.append(el('div', { class: 'card access-card' },
        el('div', { class: 'grow' }, el('h2', {}, 'Acesso à plataforma'),
          el('p', { class: 'muted' }, rec.user_id
            ? '✔ Tem conta: recebe pedidos de serviço e notificações.'
            : 'Ainda não tem conta. Dê-lhe acesso para poder receber pedidos de serviço, ver os seus eventos e notificações.')),
        rec.user_id ? el('a', { class: 'ghost', href: '#/utilizadores' }, 'Gerir acesso') : el('a', { class: 'btn', href: `#/utilizadores?pessoa=${id}` }, 'Dar acesso')));
    }

    // Grupos de campos (só leitura)
    const grid = el('div', { class: 'detail-grid' });
    const groups = new Map();
    for (const f of r.fields) {
      if (f.name === 'is_active') continue;
      const g = f.group || 'Dados';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(f);
    }
    for (const [g, fields] of groups) {
      const filled = fields.filter((f) => !(rec[f.name] === null || rec[f.name] === undefined || rec[f.name] === '' || (Array.isArray(rec[f.name]) && !rec[f.name].length)));
      if (!filled.length && g === 'Outros') continue;
      grid.append(el('div', { class: 'card' }, el('h3', {}, g),
        el('dl', { class: 'kv' }, ...fields.flatMap((f) => [el('dt', {}, f.label), el('dd', {}, displayValue(f, rec[f.name], rec))]))));
    }
    // Sub-listas (contactos, capacidades…)
    for (const c of r.children) {
      const rows = rec[c.name] || [];
      let body;
      if (!rows.length) body = el('p', { class: 'muted' }, 'Nenhum registo.');
      else if (c.fields.some((f) => f.type === 'rating')) {
        body = el('div', { class: 'skill-list' }, ...rows.map((k) => el('div', { class: 'skill-row' },
          el('span', {}, k[c.fields[0].name]),
          el('span', { class: 'stars-ro', title: `${k.rating} de 5` }, '★'.repeat(k.rating), el('span', { class: 'off' }, '★'.repeat(5 - k.rating))))));
      } else {
        body = el('div', { class: 'people' }, ...rows.map((k) => el('div', { class: 'person-row' },
          el('span', { class: 'avatar sm' }, initials(k[c.fields[0].name])),
          el('div', { class: 'grow' }, el('strong', {}, k[c.fields[0].name]),
            el('div', { class: 'muted' }, ...c.fields.slice(1).flatMap((f, i) => {
              const v = k[f.name];
              if (!v) return [];
              const node = f.type === 'email' ? el('a', { href: `mailto:${v}` }, v) : f.type === 'tel' ? el('a', { href: `tel:${String(v).replace(/[^0-9+]/g, '')}` }, v) : v;
              return [i ? ' · ' : '', node];
            }))))));
      }
      grid.append(el('div', { class: 'card' }, el('h3', {}, c.label), body));
    }
    view.append(grid);

    // Eventos ligados
    const rel = el('div', { class: 'card' }, el('h3', {}, key === 'people' ? 'Serviços em eventos' : 'Eventos'), el('p', { class: 'muted' }, 'A carregar…'));
    view.append(rel);
    api('GET', `/api/r/${key}/${id}/related`).then(({ ok: k, data: d }) => {
      if (!k) { rel.remove(); return; }
      if (key === 'people') {
        const expiryPill = (dt) => {
          if (!dt) return el('span', { class: 'pill' }, 'sem validade');
          const days = Math.ceil((new Date(dt + 'T00:00:00') - new Date()) / 864e5);
          return el('span', { class: 'pill ' + (days < 0 ? 'off' : days <= 30 ? 'warn' : 'on') }, `${days < 0 ? 'expirou' : 'até'} ${fmtDate(dt)}`);
        };
        const extra = el('div', { class: 'detail-grid' },
          el('div', { class: 'card' }, el('div', { class: 'section-head' }, el('h3', {}, 'Certificados & formações'),
            r.canEdit ? el('a', { class: 'link-btn', href: '#/dados/certificates/novo' }, '+ Novo') : ''),
          d.certificates && d.certificates.length
            ? el('div', { class: 'alert-list' }, ...d.certificates.map((c) => el('a', { href: `#/dados/certificates/${c.id}` }, el('strong', {}, c.name, ' ', expiryPill(c.expires_at)), el('small', {}, c.kind))))
            : el('p', { class: 'muted' }, 'Nenhum registado.')),
          el('div', { class: 'card' }, el('h3', {}, 'Equipamento atribuído'),
            d.equipment && d.equipment.length
              ? el('div', { class: 'alert-list' }, ...d.equipment.map((q) => el('a', { href: `#/dados/equipment/${q.id}` }, el('strong', {}, q.name), el('small', {}, [q.serial, q.category, q.assigned_at ? `desde ${fmtDate(q.assigned_at)}` : ''].filter(Boolean).join(' · ')))))
              : el('p', { class: 'muted' }, 'Nenhum.')),
          el('div', { class: 'card' }, el('h3', {}, 'Ausências'),
            d.absences && d.absences.length
              ? el('div', { class: 'alert-list' }, ...d.absences.map((a) => el('div', {}, el('strong', {}, `${fmtDate(a.start_date)} → ${fmtDate(a.end_date)}`), el('small', {}, `${a.kind}${a.status === 'pedido' ? ' · a aguardar aprovação' : ''}`))))
              : el('p', { class: 'muted' }, 'Sem ausências próximas.')));
        rel.after(extra);
      }
      const canOpen = state.me.role.level >= 50;
      rel.replaceChildren(el('h3', {}, key === 'people' ? 'Serviços em eventos' : 'Eventos'),
        d.events.length
          ? el('div', { class: 'alert-list' }, ...d.events.map((e) => {
            const st = STATUS_EV[e.status] || [e.status, ''];
            return el(canOpen ? 'a' : 'div', canOpen ? { href: `#/eventos/${e.id}` } : {},
              el('strong', {}, `${e.code} · ${e.title} `, el('span', { class: 'pill ' + st[1] }, st[0])),
              el('small', {}, [fmtDateTime(e.start_at), e.detail].filter(Boolean).join(' · ')));
          }))
          : el('p', { class: 'muted' }, 'Ainda não está ligado a nenhum evento.'));
    });
  }

  // ================= FORMULÁRIO GENÉRICO =================
  let currentRecord = null; // registo em edição (para campos de ficheiro)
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
      case 'file': {
        const hidden = el('input', { ...common, type: 'hidden' });
        hidden.value = value ? String(value) : '';
        const current = el('span', { class: 'muted' });
        const meta = currentRecord && currentRecord[`${f.name}__file`];
        const show = (m) => current.replaceChildren(m ? el('a', { href: `/api/files/${m.id}`, target: '_blank', rel: 'noopener', class: 'file-chip' }, `📎 ${m.original_name}`) : 'Nenhum ficheiro');
        show(value && meta ? meta : null);
        const picker = el('input', { type: 'file', hidden: '', accept: '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx' });
        const up = el('button', { type: 'button', class: 'ghost' }, value ? 'Substituir' : 'Carregar ficheiro');
        const rm = el('button', { type: 'button', class: 'link-btn' }, 'Remover');
        rm.hidden = !value;
        up.addEventListener('click', () => picker.click());
        picker.addEventListener('change', async () => {
          const file = picker.files[0]; picker.value = '';
          if (!file) return;
          up.disabled = true; up.textContent = 'A carregar… 0%';
          const r = await AV.upload(`/api/files?scope=record&name=${encodeURIComponent(file.name)}`, file, (p) => { up.textContent = `A carregar… ${p}%`; });
          up.disabled = false; up.textContent = 'Substituir';
          if (!r.ok) { toast(r.data.message); return; }
          hidden.value = String(r.data.id); show(r.data); rm.hidden = false;
        });
        rm.addEventListener('click', () => { hidden.value = ''; show(null); rm.hidden = true; up.textContent = 'Carregar ficheiro'; });
        if (disabled) { up.hidden = true; rm.hidden = true; }
        return el('div', { class: 'field wide' }, el('label', {}, f.label), el('div', { class: 'toolbar file-field' }, hidden, current, up, rm, picker));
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
    currentRecord = record;
    const backHref = id ? `#/dados/${key}/${id}` : `#/dados/${key}`;
    const back = el('a', { class: 'ghost', href: backHref }, '‹ Voltar');
    setTitle(id ? `Editar · ${record._title || r.singular}` : `Novo registo · ${r.singular}`, [back]);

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
    if (!ro) form.append(el('div', { class: 'form-actions' }, save, el('a', { class: 'ghost', href: backHref }, 'Cancelar'), el('span', { class: 'spacer' }), metaLine, del));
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
      location.hash = `#/dados/${key}/${id || data.id}`;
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
    const smtp = rolesRes.ok && rolesRes.data.smtpEnabled;
    const access = rolesRes.ok ? rolesRes.data.access : { link: location.origin + '/login', codigo: state.me.company.slug, empresa: state.me.company.name };
    const people = candRes.ok ? candRes.data.people : [];

    const panel = el('div');
    const box = el('div');
    // Quadro de permissões: a mesma fonte da página de Ajuda (fica sempre igual)
    if (window.AV_HELP_VIEW) {
      view.append(el('details', { class: 'card perm-details' }, el('summary', {}, el('strong', {}, '🔐 O que cada perfil pode fazer'), ' ',
        el('a', { href: '#/ajuda?tab=permissoes', class: 'link-btn' }, 'abrir na Ajuda ›')), window.AV_HELP_VIEW.matrixView(state.me.role.level, { defaultRole: 'all' })));
    } else view.append(permissionsHelp());
    view.append(el('p', { class: 'muted' },
      'Quem tem conta consegue entrar na plataforma. Pode dar acesso a uma pessoa dos Dados base (recomendado) ou criar uma conta avulsa.',
      state.me.role.level >= 80 ? el('span', {}, ' O texto do email de boas-vindas edita-se em ', el('a', { href: '#/definicoes' }, 'Definições'), '.') : ''), panel, box);

    const accessText = (u) => [
      `Olá ${u.fullName || ''},`.trim(), '',
      `Foi criada a sua conta na plataforma da ${access.empresa}.`, '',
      `Endereço: ${access.link}`,
      access.codigo ? `Código da empresa: ${access.codigo}` : null,
      `Utilizador: ${u.username}`,
      `Password temporária: ${u.tempPassword}`, '',
      'No primeiro acesso ser-lhe-á pedido que escolha uma nova password.',
    ].filter((x) => x !== null).join('\n');

    // Painel com os acessos (mostrado uma única vez)
    function showSecret(title, u, emailResult) {
      const copy = el('button', { class: 'btn' }, '📋 Copiar mensagem');
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(accessText(u)); copy.textContent = '✔ Copiado'; } catch { window.prompt('Copie o texto:', accessText(u)); }
      });
      const send = el('button', { class: 'ghost demo-hide' }, `✉ Enviar por email${u.email ? ` para ${u.email}` : ''}`);
      if (!smtp) { send.disabled = true; send.title = 'O envio de email ainda não foi configurado na plataforma.'; }
      else if (!u.email) { send.disabled = true; send.title = 'Este utilizador não tem email.'; }
      send.addEventListener('click', async () => {
        send.disabled = true;
        const r = await api('POST', `/api/users/${u.id}/send-access`, { password: u.tempPassword });
        if (r.ok) { send.textContent = `✔ Email enviado para ${r.data.to}`; } else { send.disabled = false; toast(r.data.message); }
      });
      const status = emailResult
        ? el('div', { class: 'msg ' + (emailResult.sent ? 'success' : 'error') }, emailResult.sent ? `✔ Email com os acessos enviado para ${u.email}.` : `O email não foi enviado: ${emailResult.reason}`)
        : '';
      panel.replaceChildren(el('div', { class: 'secret' },
        el('strong', {}, title), status,
        el('dl', {},
          el('dt', {}, 'Endereço'), el('dd', {}, access.link),
          access.codigo ? el('dt', {}, 'Código da empresa') : '', access.codigo ? el('dd', {}, access.codigo) : '',
          el('dt', {}, 'Utilizador'), el('dd', {}, u.username),
          el('dt', {}, 'Password temporária'), el('dd', {}, el('code', {}, u.tempPassword))),
        el('pre', { class: 'access-text' }, accessText(u)),
        el('div', { class: 'toolbar' }, copy, emailResult && emailResult.sent ? '' : send, el('button', { class: 'ghost', onclick: () => panel.replaceChildren() }, 'Fechar')),
        el('p', { class: 'muted' }, 'A password não volta a ser mostrada. Se se perder, use “Nova password”.')));
      window.scrollTo(0, 0);
    }

    function openForm(preselect) {
      const person = el('select', { id: 'u-person' }, el('option', { value: '' }, '— Conta avulsa (sem ficha) —'),
        ...people.map((p) => el('option', { value: String(p.id) }, `${p.name}${p.email ? ' · ' + p.email : ''}`)));
      const fullName = el('input', { id: 'u-name', type: 'text', maxlength: '150' });
      const username = el('input', { id: 'u-user', type: 'text', maxlength: '64', autocapitalize: 'none', spellcheck: 'false' });
      const email = el('input', { id: 'u-email', type: 'email', maxlength: '190' });
      const role = el('select', { id: 'u-role' }, ...roles.map((r) => el('option', { value: r.code }, `${r.name}`)));
      role.value = roles.some((r) => r.code === 'funcionario') ? 'funcionario' : (roles[0] && roles[0].code) || '';
      const sendEmail = el('input', { type: 'checkbox', id: 'u-send' });
      sendEmail.checked = smtp;
      if (!smtp) sendEmail.disabled = true;
    if (state.me.demo) sendEmail.checked = false;
      const roleHelp = el('small', { class: 'hint' });
      const HELP = {
        admin: 'Gere toda a empresa: utilizadores, definições, eventos e dados.',
        moderador: 'Gere eventos, escalas, pessoas e clientes; pode apagar registos.',
        header: 'Chefe de equipa: cria e gere eventos, escalas e dados base.',
        funcionario: 'Vê os seus serviços e responde aos pedidos.',
        freelancer: 'Vê os seus serviços e responde aos pedidos.',
      };
      const updHelp = () => { roleHelp.textContent = HELP[role.value] || ''; };
      role.addEventListener('change', updHelp); updHelp();
      const msg = el('div', { class: 'msg error', hidden: '' });
      const toUser = (str) => str.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().split(/\s+/).filter(Boolean)
        .reduce((a, w, i, arr) => (i === 0 ? w : i === arr.length - 1 ? `${a}.${w}` : a), '').replace(/[^a-z0-9._-]/g, '');
      const fillFrom = () => {
        const p = people.find((x) => String(x.id) === person.value);
        if (p) { fullName.value = p.name; email.value = p.email || ''; username.value = toUser(p.name); }
      };
      person.addEventListener('change', fillFrom);
      fullName.addEventListener('input', () => { if (!username.dataset.touched) username.value = toUser(fullName.value); });
      username.addEventListener('input', () => { username.dataset.touched = '1'; });

      const form = el('form', { class: 'card form', novalidate: '' },
        el('h2', {}, 'Dar acesso à plataforma'),
        el('div', { class: 'grid2' },
          el('div', { class: 'field wide' }, el('label', { for: 'u-person' }, 'Pessoa dos Dados base'), person),
          el('div', { class: 'field' }, el('label', { for: 'u-name' }, 'Nome completo *'), fullName),
          el('div', { class: 'field' }, el('label', { for: 'u-user' }, 'Utilizador *'), username),
          el('div', { class: 'field' }, el('label', { for: 'u-email' }, 'Email'), email),
          el('div', { class: 'field' }, el('label', { for: 'u-role' }, 'Perfil *'), role, roleHelp),
          el('div', { class: 'field wide demo-hide' }, el('label', { class: 'switch' }, sendEmail,
            smtp ? 'Enviar os acessos por email (com o email de boas-vindas da empresa)' : 'Envio por email indisponível (SMTP não configurado) — poderá copiar a mensagem'))),
        msg,
        el('div', { class: 'form-actions' },
          el('button', { type: 'submit', class: 'btn' }, 'Criar acesso'),
          el('button', { type: 'button', class: 'ghost', onclick: () => panel.replaceChildren() }, 'Cancelar')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (sendEmail.checked && !email.value.trim()) { msg.textContent = 'Para enviar por email, indique o email.'; msg.hidden = false; return; }
        const { ok, data } = await api('POST', '/api/users', {
          personId: person.value || null, fullName: fullName.value, username: username.value, email: email.value,
          roleCode: role.value, sendEmail: sendEmail.checked,
        });
        if (!ok) { msg.textContent = data.message || 'Não foi possível criar.'; msg.hidden = false; return; }
        showSecret('Acesso criado ✔', data, data.emailResult);
        const idx = people.findIndex((p) => String(p.id) === person.value);
        if (idx >= 0) people.splice(idx, 1);
        load();
      });
      panel.replaceChildren(form);
      if (preselect && people.some((p) => String(p.id) === preselect)) { person.value = preselect; fillFrom(); role.focus(); }
      else (people.length ? person : fullName).focus();
    }
    newBtn.addEventListener('click', () => openForm());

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
            if (!window.confirm(`Gerar uma nova password temporária para ${u.full_name}? A actual deixa de funcionar.`)) return;
            const viaEmail = smtp && u.email && !state.me.demo ? window.confirm(`Enviar também por email para ${u.email}?`) : false;
            const { ok: k, data: d } = await api('POST', `/api/users/${u.id}/reset-password`, { sendEmail: viaEmail });
            if (k) showSecret('Nova password gerada', { ...d, id: u.id }, d.emailResult); else toast(d.message || 'Erro');
          });
          const extra = locked ? el('button', { class: 'ghost', onclick: async () => { await api('PUT', `/api/users/${u.id}`, { unlock: true }); load(); } }, 'Desbloquear') : '';
          actions = el('td', {}, el('div', { class: 'toolbar' }, roleSel, toggle, reset, extra));
        }
        tbody.append(el('tr', {},
          el('td', { class: 'first' }, el('div', { class: 'pname' }, AV.avatar(u.person_id, u.full_name, u.photo_v, 'sm'),
            el('div', {}, u.full_name, ' ', AV.typeTag(u.person_type), el('div', { class: 'muted' }, [u.username, u.email].filter(Boolean).join(' · '))))),
          el('td', {}, el('span', { class: 'pill accent' }, u.role_name)),
          el('td', {}, status),
          el('td', {}, fmtDateTime(u.last_login_at)),
          el('td', {}, u.person_id ? el('a', { href: `#/dados/people/${u.person_id}` }, 'Ver ficha') : el('span', { class: 'muted' }, '—')),
          actions));
      }
      box.replaceChildren(el('div', { class: 'table-card' }, el('div', { class: 'table-scroll' },
        el('table', { class: 'data static' },
          el('thead', {}, el('tr', {}, ...['Nome', 'Perfil', 'Estado', 'Último acesso', 'Ficha', ''].map((h) => el('th', {}, h)))),
          tbody))));
    }
    load();
    if (state.query.get('pessoa')) openForm(state.query.get('pessoa'));
  }

  // Quadro de perfis e permissões (para quem dá acessos)
  function permissionsHelp() {
    const Y = '✅'; const N = '—';
    const rows = [
      ['Ver e editar Dados base (pessoas, clientes, locais, viaturas)', Y, Y, Y, N, N],
      ['Apagar registos dos Dados base', Y, Y, N, N, N],
      ['Criar e editar eventos, serviços, escalas e viaturas no evento', Y, Y, Y, N, N],
      ['Apagar eventos', Y, Y, N, N, N],
      ['Calendário de todos os eventos, Planeamento e aniversários', Y, Y, Y, N, N],
      ['Calendário com os próprios serviços', Y, Y, Y, Y, Y],
      ['Os meus serviços: aceitar e recusar pedidos', Y, Y, Y, Y, Y],
      ['Ver eventos onde está escalado (sem notas internas nem contactos do cliente)', Y, Y, Y, Y, Y],
      ['Editar o próprio perfil e fotografia', Y, Y, Y, Y, Y],
      ['Alertas de seguro e inspeção das viaturas', Y, Y, N, N, N],
      ['Gerir contas', 'Todas (incl. Admins)', 'Header, Funcionário, Freelancer', 'Funcionário, Freelancer', N, N],
      ['Definições (email de boas-vindas)', Y, N, N, N, N],
    ];
    const head = ['', 'Admin', 'Moderação', 'Header', 'Funcionário', 'Freelancer'];
    return el('details', { class: 'card perms' },
      el('summary', {}, el('strong', {}, 'ℹ Perfis e permissões'), el('span', { class: 'muted' }, ' — o que cada perfil pode fazer (clique para ver)')),
      el('div', { class: 'table-scroll' }, el('table', { class: 'data static perms-table' },
        el('thead', {}, el('tr', {}, ...head.map((h) => el('th', {}, h)))),
        el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c, i) => el('td', { class: i ? 'c' : '' }, c))))))),
      el('ul', { class: 'roadmap' },
        el('li', {}, 'Ninguém consegue dar um perfil igual ou superior ao seu (excepto o Admin, que pode criar outros Admins).'),
        el('li', {}, 'As contas não se apagam, desactivam-se — fica o histórico.'),
        el('li', {}, 'Para receber pedidos de serviço e notificações, a pessoa tem de ter conta ligada à sua ficha.')));
  }

  // ================= DEFINIÇÕES (Admin) =================
  async function settingsView() {
    if (state.me.role.level < 80) { setTitle('Sem acesso'); view.append(errorBox('Só o Admin da empresa.')); return; }
    setTitle('Definições');
    const { ok, data } = await api('GET', '/api/settings/welcome-email');
    if (!ok) { view.append(errorBox(data.message)); return; }
    const t = data.template;
    const f = {
      subject: el('input', { type: 'text', maxlength: '200' }),
      accent: el('input', { type: 'color' }),
      heading: el('input', { type: 'text', maxlength: '200' }),
      intro: el('textarea', { rows: '6' }),
      outro: el('textarea', { rows: '4' }),
      signature: el('input', { type: 'text', maxlength: '300' }),
      replyTo: el('input', { type: 'email', maxlength: '190', placeholder: 'ex.: geral@empresa.pt' }),
    };
    for (const k of Object.keys(f)) f[k].value = t[k] ?? '';
    const fld = (l, i, wide, hint) => el('div', { class: 'field' + (wide ? ' wide' : '') }, el('label', {}, l), i, hint ? el('small', { class: 'hint' }, hint) : '');
    const frame = el('iframe', { class: 'mail-preview', title: 'Pré-visualização do email', sandbox: '' });
    const refresh = () => { frame.src = `/api/settings/welcome-email/preview?t=${Date.now()}`; };
    const msg = el('div', { class: 'msg', hidden: '' });
    const save = el('button', { type: 'submit', class: 'btn' }, 'Guardar e pré-visualizar');
    const test = el('button', { type: 'button', class: 'ghost demo-hide' }, `✉ Enviar teste para ${state.me.email || 'o meu email'}`);
    if (!data.smtpEnabled || !state.me.email) test.disabled = true;
    const reset = el('button', { type: 'button', class: 'danger-btn' }, 'Repor texto original');

    const form = el('form', { class: 'form', novalidate: '' },
      el('fieldset', {}, el('legend', {}, 'Email de boas-vindas / acessos'),
        el('p', { class: 'muted' }, 'Enviado quando dá acesso a alguém ou gera uma nova password. Pode usar: ',
          ...data.variables.flatMap((v, i) => [i ? ', ' : '', el('code', {}, v)]),
          '. O endereço, o utilizador e a password aparecem sempre num quadro próprio, com o botão “Entrar na plataforma”.'),
        data.smtpEnabled ? '' : el('div', { class: 'msg error' }, 'O envio de email ainda não está configurado no servidor (variáveis SMTP). Pode preparar o texto; entretanto use “Copiar mensagem”.'),
        el('div', { class: 'grid2' },
          fld('Assunto', f.subject, true), fld('Saudação', f.heading), fld('Cor de destaque', f.accent),
          fld('Texto principal', f.intro, true), fld('Texto final', f.outro, true),
          fld('Assinatura', f.signature), fld('Responder para (email)', f.replyTo, false, 'Quando o colaborador responde ao email, a resposta vai para aqui.'))),
      msg,
      el('div', { class: 'form-actions' }, save, test, el('span', { class: 'spacer' }), reset),
      el('fieldset', {}, el('legend', {}, 'Pré-visualização (com dados de exemplo)'), frame));
    // Logotipo da empresa
    const logoBox = el('div', { class: 'logo-preview' });
    const showLogo = (url) => logoBox.replaceChildren(url ? el('img', { src: url, alt: 'Logotipo' }) : el('span', { class: 'muted' }, 'Sem logotipo — aparece o nome AVCREW.'));
    showLogo(state.me.logo);
    const logoIn = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: '' });
    const upLogo = el('button', { type: 'button', class: 'btn' }, state.me.logo ? 'Mudar logotipo' : 'Carregar logotipo');
    const rmLogo = el('button', { type: 'button', class: 'danger-btn' }, 'Remover');
    rmLogo.hidden = !state.me.logo;
    upLogo.addEventListener('click', () => logoIn.click());
    logoIn.addEventListener('change', async () => {
      const file = logoIn.files[0]; logoIn.value = '';
      if (!file) return;
      try {
        const dataUrl = await shrinkLogo(file);
        const r = await api('POST', '/api/settings/logo', { dataUrl });
        if (!r.ok) return toast(r.data.message);
        const url = `/api/brand/logo?v=${Date.now()}`;
        state.me.logo = url; applyBrand(url); showLogo(url); rmLogo.hidden = false; upLogo.textContent = 'Mudar logotipo'; refresh();
        toast('Logotipo actualizado');
      } catch { toast('Não foi possível ler a imagem.'); }
    });
    rmLogo.addEventListener('click', async () => {
      if (!window.confirm('Remover o logotipo da empresa?')) return;
      await api('DELETE', '/api/settings/logo');
      state.me.logo = null; applyBrand(null); showLogo(null); rmLogo.hidden = true; upLogo.textContent = 'Carregar logotipo'; refresh();
    });
    view.prepend(el('div', { class: 'card brand-card' },
      el('h2', {}, 'Logotipo da empresa'),
      el('p', { class: 'muted' }, 'Aparece no menu da plataforma, na página de entrada da empresa e no topo dos emails. Recomendado: PNG com fundo transparente, horizontal. Nos emails mantém-se sempre a assinatura AVCREW no rodapé.'),
      logoBox, el('div', { class: 'toolbar add-row' }, upLogo, rmLogo, logoIn)));

    view.append(form);
    refresh();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const template = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]));
      const r = await api('PUT', '/api/settings/welcome-email', { template });
      msg.hidden = false;
      msg.className = 'msg ' + (r.ok ? 'success' : 'error');
      msg.textContent = r.ok ? 'Guardado.' : r.data.message;
      if (r.ok) refresh();
    });
    test.addEventListener('click', async () => {
      const r = await api('POST', '/api/settings/welcome-email/test');
      toast(r.ok ? `Email de teste enviado para ${r.data.to}` : r.data.message);
    });
    reset.addEventListener('click', async () => {
      if (!window.confirm('Repor o texto original do email?')) return;
      const r = await api('DELETE', '/api/settings/welcome-email');
      if (r.ok) { for (const k of Object.keys(f)) f[k].value = r.data.template[k] ?? ''; refresh(); toast('Texto original reposto'); }
    });
  }

  // ================= A MINHA CONTA =================
  async function accountView() {
    setTitle('A minha conta');
    const [profRes, sesRes] = await Promise.all([api('GET', '/api/me/profile'), api('GET', '/api/me/sessions')]);
    const prof = profRes.ok ? profRes.data : { linked: false };

    // Cabeçalho com fotografia
    const avatar = prof.photo ? el('img', { class: 'avatar-lg', src: prof.photo, alt: 'Fotografia' }) : el('span', { class: 'avatar avatar-lg' }, initials(state.me.fullName));
    const fileIn = el('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: '' });
    const upBtn = el('button', { class: 'ghost' }, prof.photo ? 'Mudar fotografia' : 'Adicionar fotografia');
    const rmBtn = prof.photo ? el('button', { class: 'link-btn' }, 'Remover') : '';
    upBtn.addEventListener('click', () => fileIn.click());
    if (rmBtn) rmBtn.addEventListener('click', async () => { await api('DELETE', '/api/me/photo'); toast('Fotografia removida'); refreshAvatar(); accountView2(); });
    fileIn.addEventListener('change', async () => {
      const file = fileIn.files[0];
      if (!file) return;
      try {
        const dataUrl = await shrinkImage(file, 400);
        const r = await api('POST', '/api/me/photo', { dataUrl });
        toast(r.ok ? 'Fotografia actualizada' : r.data.message);
        refreshAvatar(); accountView2();
      } catch { toast('Não foi possível ler a imagem.'); }
    });
    view.append(el('div', { class: 'card profile-head' }, avatar,
      el('div', { class: 'grow' }, el('h2', {}, state.me.fullName),
        el('div', { class: 'muted' }, `${state.me.username} · ${state.me.role.name} · ${state.me.company.name}`),
        prof.linked && prof.skills && prof.skills.length
          ? el('div', { class: 'chips-ro' }, ...prof.skills.map((k) => el('span', { class: 'pill' }, `${k.skill} ${'★'.repeat(k.rating)}`)))
          : ''),
      prof.linked ? el('div', { class: 'toolbar' }, upBtn, rmBtn, fileIn) : ''));

    // Perfil (dados da própria ficha)
    if (prof.linked) {
      const form = el('form', { class: 'form', novalidate: '' });
      const groups = new Map();
      for (const fd of prof.fields) { const g = fd.group || 'Dados'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(fd); }
      for (const [g, fields] of groups) {
        form.append(el('fieldset', {}, el('legend', {}, g), el('div', { class: 'grid2' }, ...fields.map((fd) => inputFor(fd, prof.profile[fd.name], false)))));
      }
      const msg = el('div', { class: 'msg', hidden: '' });
      form.append(msg, el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Guardar perfil')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(prof.fields.map((fd) => [fd.name, form.querySelector(`#f_${fd.name}`).value]));
        const r = await api('PUT', '/api/me/profile', body);
        msg.hidden = false; msg.className = 'msg ' + (r.ok ? 'success' : 'error');
        msg.textContent = r.ok ? 'Perfil guardado.' : r.data.message;
      });
      view.append(form);
    } else {
      view.append(el('div', { class: 'card' }, el('h2', {}, 'Perfil'),
        el('p', { class: 'muted' }, 'A sua conta não está ligada a uma ficha de pessoa. Peça a um responsável para ligar a sua conta à sua ficha em Dados base › Pessoas.')));
    }

    // Certificados e equipamento (só consulta)
    if (prof.linked) {
      view.append(el('div', { class: 'detail-grid' },
        el('div', { class: 'card' }, el('h3', {}, 'Os meus certificados & formações'),
          prof.certificates.length
            ? el('div', { class: 'alert-list' }, ...prof.certificates.map((c) => el(c.file_id ? 'a' : 'div', c.file_id ? { href: `/api/files/${c.file_id}`, target: '_blank', rel: 'noopener' } : {},
              el('strong', {}, c.name), el('small', {}, [c.issuer, c.expires_at ? `válido até ${fmtDate(c.expires_at)}` : 'sem validade', c.file_id ? '📎 ver documento' : ''].filter(Boolean).join(' · ')))))
            : el('p', { class: 'muted' }, 'Nenhum registado. Os responsáveis registam-nos na sua ficha.')),
        el('div', { class: 'card' }, el('h3', {}, 'Equipamento à minha guarda'),
          prof.equipment.length
            ? el('div', { class: 'alert-list' }, ...prof.equipment.map((q) => el('div', {}, el('strong', {}, q.name), el('small', {}, [q.serial, q.category, q.assigned_at ? `desde ${fmtDate(q.assigned_at)}` : ''].filter(Boolean).join(' · ')))))
            : el('p', { class: 'muted' }, 'Nenhum.'))));
    }

    // Notificações por email
    const prefRes = await api('GET', '/api/me/prefs/notify_email');
    const notifyOn = !(prefRes.ok && prefRes.data.value && prefRes.data.value.enabled === false);
    const cb = el('input', { type: 'checkbox' }); cb.checked = notifyOn;
    cb.addEventListener('change', async () => {
      const r = await api('PUT', '/api/me/prefs/notify_email', { value: { enabled: cb.checked } });
      toast(r.ok ? (cb.checked ? 'Notificações por email ligadas' : 'Notificações por email desligadas') : r.data.message);
    });
    // Notificações no telemóvel (push)
    const pushPref = await api('GET', '/api/me/prefs/notify_push');
    const cbPush = el('input', { type: 'checkbox' });
    cbPush.checked = !(pushPref.ok && pushPref.data.value && pushPref.data.value.enabled === false);
    cbPush.addEventListener('change', async () => {
      const r = await api('PUT', '/api/me/prefs/notify_push', { value: { enabled: cbPush.checked } });
      toast(r.ok ? (cbPush.checked ? 'Avisos no telemóvel ligados' : 'Avisos no telemóvel desligados (o ponto continua a aparecer)') : r.data.message);
    });
    const pushBox = el('div');
    const P = window.AV_PWA_PUSH;
    async function drawPush() {
      if (!P) return;
      const st = await P.status();
      const k = await api('GET', '/api/push/key');
      const devices = k.ok ? k.data.devices : 0;
      const testBtn = el('button', { class: 'ghost sm', onclick: async () => { const r = await api('POST', '/api/push/test'); toast(r.ok && r.data.sent ? 'Enviada — veja o telemóvel' : 'Nenhum dispositivo recebeu. Active neste dispositivo.'); } }, 'Enviar teste');
      if (st.on) pushBox.replaceChildren(el('p', {}, '✔ Activas neste dispositivo', devices > 1 ? ` (e em mais ${devices - 1})` : '', '. '), testBtn);
      else if (window.AV_MONEY) pushBox.replaceChildren(await window.AV_MONEY.pushCard(), devices ? el('p', { class: 'muted' }, `Activas em ${devices} outro(s) dispositivo(s). `, testBtn) : '');
    }
    drawPush();
    view.append(el('div', { class: 'card' }, el('h2', {}, 'Notificações'),
      el('label', { class: 'switch demo-hide' }, cb, 'Receber também por email (pedidos de serviço, ausências, tarefas, validades)'),
      el('p', { class: 'muted demo-hide' }, state.me.email ? `Enviadas para ${state.me.email}.` : 'A sua conta não tem email — peça a um responsável para o acrescentar.'),
      el('label', { class: 'switch' }, cbPush, 'Receber avisos no telemóvel (novos serviços, respostas, aprovações)'),
      pushBox));

    // Segurança
    const sessions = sesRes.ok ? sesRes.data.sessions : [];
    const others = sessions.filter((x) => !x.current).length;
    const outBtn = el('button', { class: 'ghost' }, 'Terminar as outras sessões');
    outBtn.disabled = !others;
    outBtn.addEventListener('click', async () => {
      const r = await api('POST', '/api/me/sessions/logout-others');
      toast(r.ok ? 'Outras sessões terminadas' : r.data.message); accountView2();
    });
    const device = (ua) => {
      if (!ua) return 'Dispositivo desconhecido';
      const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Outro';
      const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
      return `${br} · ${os}`;
    };
    // Quanto tempo fica com a sessão aberta sem usar a app
    const keepSel = el('select', { 'aria-label': 'Terminar a sessão' },
      ...[[30, 'ao fim de 30 min sem usar'], [60, 'ao fim de 1 hora sem usar'], [120, 'ao fim de 2 horas sem usar'], [480, 'ao fim de 8 horas sem usar'], [43200, 'nunca — manter sessão iniciada (recomendado)']]
        .map(([v, l]) => el('option', { value: String(v) }, l)));
    api('GET', '/api/me/prefs/session_keep').then((r) => { keepSel.value = String((r.ok && r.data.value && r.data.value.minutes) || 43200); });
    keepSel.addEventListener('change', async () => {
      const r = await api('PUT', '/api/me/prefs/session_keep', { value: { minutes: Number(keepSel.value) } });
      toast(r.ok ? 'Guardado — aplica-se já a esta sessão' : r.data.message);
    });
    view.append(el('div', { class: 'card' },
      el('div', { class: 'section-head' }, el('h2', {}, 'Segurança'), el('a', { class: 'btn demo-hide', href: '/alterar-password' }, 'Alterar password')),
      el('div', { class: 'field' }, el('label', {}, 'Terminar a sessão automaticamente'), keepSel,
        el('small', { class: 'hint' }, 'Em "nunca", a sessão fica aberta neste dispositivo enquanto o usar (pede o login de novo após 30 dias sem uso ou 90 dias no total). Use só no seu telemóvel/computador pessoal.')),
      el('p', { class: 'muted' }, 'Sessões abertas com a sua conta. Se não reconhecer alguma, termine-a e altere a password.'),
      el('div', { class: 'people' }, ...sessions.map((x) => el('div', { class: 'person-row' + (x.current ? ' mine' : '') },
        el('span', { class: 'avatar sm' }, x.current ? '✓' : '•'),
        el('div', { class: 'grow' }, el('strong', {}, device(x.ua), x.current ? ' (esta sessão)' : ''),
          el('div', { class: 'muted' }, [x.ip, x.startedAt ? `início ${fmtDateTime(x.startedAt)}` : ''].filter(Boolean).join(' · ')))))),
      el('div', { class: 'toolbar add-row' }, outBtn)));
  }
  const accountView2 = () => { if (location.hash.startsWith('#/conta')) { view.replaceChildren(); accountView(); } };

  // Logotipo: mantém a transparência (PNG), máx. 600×200 px
  function shrinkLogo(file) {
    return new Promise((resolve, reject) => {
      if (file.size > 10 * 1024 * 1024) return reject(new Error('grande'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, 600 / img.width, 200 / img.height);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        };
        img.onerror = () => reject(new Error('img'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Reduz a imagem no browser (máx. N px, JPEG) antes de enviar
  function shrinkImage(file, max) {
    return new Promise((resolve, reject) => {
      if (file.size > 15 * 1024 * 1024) return reject(new Error('grande'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => reject(new Error('img'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Fotografia na barra lateral
  async function refreshAvatar() {
    const r = await api('GET', '/api/me/profile');
    const a = $('avatar');
    if (r.ok && r.data.photo) a.replaceChildren(el('img', { src: r.data.photo, alt: '' }));
    else a.textContent = initials(state.me.fullName);
  }
  refreshAvatar();

  route();
})();
