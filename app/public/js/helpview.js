'use strict';
// AVCREW — página de Ajuda: tutorial passo a passo e o que cada grupo pode fazer
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, view, setTitle } = ctx;
  const H = window.AV_HELP;
  const DONE_KEY = 'av_help_done';
  const getDone = () => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]')); } catch { return new Set(); } };
  const saveDone = (s) => { try { localStorage.setItem(DONE_KEY, JSON.stringify([...s])); } catch { /* sem armazenamento */ } };
  const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  // Quadro de permissões (exportado também para o painel do Super Admin)
  function matrixView(myLevel, opts = {}) {
    const wrap = el('div');
    const roleSel = el('select', {}, el('option', { value: 'all' }, 'Todos os grupos (quadro)'), ...H.ROLES.map((r) => el('option', { value: String(r.level) }, r.name)));
    roleSel.value = opts.defaultRole || (window.innerWidth < 760 ? String(H.ROLES.find((r) => r.level <= myLevel)?.level || 'all') : 'all');
    const body = el('div');
    const legend = el('p', { class: 'muted help-legend' }, el('span', { class: 'pm yes' }, H.MARK.yes), ' pode  ', el('span', { class: 'pm own' }, H.MARK.own), ' só o que é seu / com limites (ver nota)  ', el('span', { class: 'pm no' }, H.MARK.no), ' não pode');
    function draw() {
      const v = roleSel.value;
      if (v === 'all') {
        const thead = el('thead', {}, el('tr', {}, el('th', {}, 'O quê'), ...H.ROLES.map((r) => el('th', { class: 'c' + (r.level === myLevel ? ' is-me' : '') }, r.name))));
        const tbody = el('tbody');
        for (const g of H.MATRIX) {
          tbody.append(el('tr', { class: 'grp' }, el('td', { colspan: String(H.ROLES.length + 1) }, g.area)));
          for (const [label, vals, note] of g.items) {
            tbody.append(el('tr', {}, el('td', {}, label, note ? el('small', { class: 'muted note' }, note) : ''),
              ...vals.map((x, i) => el('td', { class: 'c' + (H.ROLES[i].level === myLevel ? ' is-me' : '') }, el('span', { class: `pm ${x}` }, H.MARK[x])))));
          }
        }
        body.replaceChildren(el('div', { class: 'table-scroll' }, el('table', { class: 'data static perm-matrix' }, thead, tbody)));
      } else {
        const idx = H.ROLES.findIndex((r) => String(r.level) === v);
        const role = H.ROLES[idx];
        body.replaceChildren(el('div', { class: 'role-intro' }, el('strong', {}, role.name), el('p', { class: 'muted' }, role.desc)),
          ...H.MATRIX.map((g) => el('div', { class: 'role-group' }, el('h3', {}, g.area),
            ...g.items.map(([label, vals, note]) => el('div', { class: 'role-item ' + vals[idx] }, el('span', { class: `pm ${vals[idx]}` }, H.MARK[vals[idx]]),
              el('div', {}, label, note && vals[idx] !== 'no' ? el('small', { class: 'muted note' }, note) : ''))))));
      }
    }
    roleSel.addEventListener('change', draw);
    draw();
    wrap.append(
      el('div', { class: 'card' }, el('h2', {}, 'Os grupos'),
        el('div', { class: 'roles-grid' }, ...H.ROLES.map((r) => el('div', { class: 'role-card' + (r.level === myLevel ? ' is-me' : '') },
          el('strong', {}, r.name), el('small', { class: 'muted' }, `nível ${r.level}`), el('p', {}, r.desc)))),
        el('p', { class: 'muted' }, 'Cada grupo pode tudo o que os grupos abaixo podem, mais o que está indicado. Ninguém gere contas do seu nível ou acima (excepto o Admin, que gere outros Admins).')),
      el('div', { class: 'card' }, el('div', { class: 'toolbar' }, el('h2', { class: 'grow' }, 'O que cada grupo pode fazer'), roleSel), legend, body));
    return wrap;
  }

  function guideCard(g, done, onToggle, open) {
    const chk = el('input', { type: 'checkbox' }); chk.checked = done.has(g.id);
    chk.addEventListener('change', () => onToggle(g.id, chk.checked));
    const d = el('details', { class: 'card guide' + (done.has(g.id) ? ' done' : '') },
      el('summary', {}, el('span', { class: 'g-ic' }, g.icon), el('span', { class: 'g-title' }, g.title), done.has(g.id) ? el('span', { class: 'pill on' }, '✔ visto') : ''),
      el('ol', { class: 'steps' }, ...g.steps.map((s) => el('li', {}, s))),
      el('label', { class: 'check' }, chk, ' Já sei fazer isto'));
    if (open) d.open = true;
    return d;
  }

  async function helpView() {
    const lvl = ctx.state.me.role.level;
    const printBtn = el('button', { class: 'ghost', onclick: () => window.print() }, '🖨 Imprimir');
    setTitle('Ajuda', [printBtn]);
    let tab = ctx.state.query && ctx.state.query.get('tab') === 'permissoes' ? 'perm' : 'tut';
    const box = el('div');
    const tabs = el('div', { class: 'tabs no-print' });
    for (const [v, t] of [['tut', '📘 Tutorial'], ['perm', '🔐 O que cada grupo pode fazer']]) {
      const b = el('button', { class: 'tab' + (tab === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { tab = v; tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); draw(); });
      tabs.append(b);
    }
    view.append(tabs, box);

    function draw() {
      if (tab === 'perm') { box.replaceChildren(matrixView(lvl)); return; }
      const guides = H.GUIDES.filter((g) => g.minLevel <= lvl || (g.fin && ctx.state.me.finance));
      const done = getDone();
      const search = el('input', { type: 'search', class: 'search', placeholder: 'Procurar no tutorial (ex.: férias, despesa, km)…' });
      const list = el('div');
      const progress = el('div', { class: 'help-progress' });
      const toggle = (id, on) => { const s = getDone(); if (on) s.add(id); else s.delete(id); saveDone(s); render(search.value); };
      function render(q) {
        const d = getDone();
        const nq = norm(q || '');
        const shown = guides.filter((g) => !nq || norm(g.title + ' ' + g.steps.join(' ')).includes(nq));
        const seen = guides.filter((g) => d.has(g.id)).length;
        const bar = el('span', { class: 'fill' }); bar.style.setProperty('--w', `${guides.length ? (seen / guides.length) * 100 : 0}%`);
        progress.replaceChildren(el('div', { class: 'vac-bar' }, bar), el('small', { class: 'muted' }, `${seen} de ${guides.length} guias marcados como "já sei"`),
          seen ? el('button', { class: 'link-btn', onclick: () => { saveDone(new Set()); render(search.value); } }, 'Recomeçar') : '');
        list.replaceChildren(...(shown.length ? shown.map((g) => guideCard(g, d, toggle, !!nq)) : [el('p', { class: 'muted' }, 'Nada encontrado.')]));
      }
      search.addEventListener('input', () => render(search.value));
      render('');
      box.replaceChildren(
        el('div', { class: 'card help-head no-print' }, el('p', {}, 'Guias rápidos para ir relembrando. Toque num tema para ver os passos e marque "Já sei fazer isto" para acompanhar o que já domina.'), search, progress),
        list);
    }
    draw();
  }

  window.AV_HELP_VIEW = { matrixView, guideCard };
  return [[/^ajuda$/, helpView]];
});
