'use strict';
// AVCREW — Painel do Super Admin (empresas, registos, email/definições, conta)
(async () => {
  const { el, api, showMsg } = AV;
  const $ = (id) => document.getElementById(id);
  const view = $('view');
  $('logout').addEventListener('click', AV.logout);

  const meRes = await api('GET', '/api/admin/me');
  if (!meRes.ok) return;
  if (meRes.data.mustChangePassword) { location.href = '/admin/alterar-password'; return; }
  let me = meRes.data;
  $('user-name').textContent = me.fullName;
  const baseDomain = me.baseDomain;

  const STATUS = { active: 'Activa', suspended: 'Suspensa', provisioning: 'A criar' };
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('pt-PT') : '—');
  const fmtDT = (d) => (d ? new Date(d).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
  function toast(t) { const x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { x.hidden = true; }, 2800); }
  const fmtBytes = (n) => { n = Number(n || 0); if (n < 1024) return `${n} B`; const u = ['KB', 'MB', 'GB', 'TB']; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1); return `${n.toLocaleString('pt-PT', { maximumFractionDigits: n < 10 ? 1 : 0 })} ${u[i]}`; };
  // Espaço de uma empresa: total + detalhe (base de dados / ficheiros); destaca acima de 1 GB e 5 GB
  const spaceCell = (x) => {
    if (!x) return '—';
    const cls = x.total > 5 * 1024 ** 3 ? 'pill suspended' : x.total > 1024 ** 3 ? 'pill warn' : '';
    return el('div', {}, cls ? el('span', { class: cls }, fmtBytes(x.total)) : el('strong', {}, fmtBytes(x.total)),
      el('div', { class: 'sub' }, `BD ${fmtBytes(x.dbBytes)} · ${x.files} ficheiro${x.files === 1 ? '' : 's'} ${fmtBytes(x.filesBytes)}`));
  };
  const msgBox = () => el('div', { class: 'msg', role: 'alert', hidden: '' });
  const say = (box, text, ok) => { box.hidden = false; box.className = 'msg ' + (ok ? 'success' : 'error'); box.textContent = text; };
  const field = (label, input, hint) => el('div', {}, el('label', {}, label), input, hint ? el('small', { class: 'hint' }, hint) : '');
  const inp = (type, value, attrs = {}) => { const i = el('input', { type, ...attrs }); if (type === 'checkbox') i.checked = !!value; else i.value = value ?? ''; return i; };

  // ---------- Router ----------
  async function route() {
    const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
    const query = new URLSearchParams(qs || '');
    const [tab, id] = path.split('/');
    document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (tab || 'empresas')));
    view.replaceChildren();
    if (tab === 'registos') return logsView(query);
    if (tab === 'copias') return backupsView(query);
    if (tab === 'demo') return demoView();
    if (tab === 'email') return settingsView();
    if (tab === 'conta') return accountView();
    if (tab === 'ajuda') return helpView();
    if (tab === 'empresas' && id) return companyView(Number(id));
    return companiesView();
  }
  window.addEventListener('hashchange', route);

  // ---------- Ajuda: tutorial do painel e o que cada grupo pode fazer nas empresas ----------
  function helpView() {
    const H = window.AV_HELP;
    if (!H) return;
    const guide = (g, open) => {
      const d = el('details', { class: 'panel help-guide' }, el('summary', {}, `${g.icon}  ${g.title}`), el('ol', {}, ...g.steps.map((x) => el('li', {}, x))));
      if (open) d.open = true;
      return d;
    };
    const roles = el('section', { class: 'panel' }, el('h3', {}, 'Os grupos dentro de cada empresa'),
      el('div', { class: 'help-roles' }, ...H.ROLES.map((r) => el('div', {}, el('strong', {}, `${r.name} `), el('span', { class: 'sub' }, `nível ${r.level}`), el('p', {}, r.desc)))));
    const thead = el('thead', {}, el('tr', {}, el('th', {}, 'O quê'), ...H.ROLES.map((r) => el('th', { class: 'c' }, r.name))));
    const tbody = el('tbody');
    for (const g of H.MATRIX) {
      tbody.append(el('tr', { class: 'grp' }, el('td', { colspan: String(H.ROLES.length + 1) }, g.area)));
      for (const [label, vals, note] of g.items) {
        tbody.append(el('tr', {}, el('td', {}, label, note ? el('div', { class: 'sub' }, note) : ''), ...vals.map((x) => el('td', { class: 'c' }, el('span', { class: `pm ${x}` }, H.MARK[x])))));
      }
    }
    const matrix = el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, 'O que cada grupo pode fazer'),
      el('button', { class: 'btn-sm', onclick: () => window.print() }, '🖨 Imprimir')),
      el('p', { class: 'sub' }, '✔ pode · parcial = só o que é seu / com limites (ver nota) · — não pode'),
      el('div', { class: 'table-wrap' }, el('table', { class: 'list perm-matrix' }, thead, tbody)));
    view.append(el('section', { class: 'panel' }, el('h2', {}, 'Ajuda do Super Admin'), el('p', { class: 'sub' }, 'Guias rápidos para ir relembrando. Toque num tema para ver os passos.')),
      ...H.SUPERADMIN.map((g, i) => guide(g, i === 0)), roles, matrix,
      el('section', { class: 'panel' }, el('h3', {}, 'Tutorial das empresas (o que os utilizadores vêem)'),
        ...H.GUIDES.map((g) => guide({ ...g, title: `${g.title}${g.minLevel >= 50 ? ` — ${H.ROLES.find((r) => r.level === g.minLevel)?.name || ''}+` : ''}` }, false))));
  }

  // Painel com credenciais (mostrado uma vez)
  function credsCard(title, d, loginUrl, emailResult) {
    const lines = [
      `AVCREW — dados de acesso`,
      `Endereço: ${loginUrl}`,
      d.slug ? `Código da empresa: ${d.slug}` : null,
      `Utilizador: ${d.username}`,
      `Password temporária: ${d.tempPassword}`,
      '(Será pedida uma nova password no primeiro login.)',
    ].filter(Boolean).join('\n');
    const copy = el('button', { type: 'button', class: 'btn-sm' }, '📋 Copiar mensagem');
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(lines); copy.textContent = '✔ Copiado'; } catch { window.prompt('Copie:', lines); } });
    const card = el('div', { class: 'card-form success-card' },
      el('h3', {}, title),
      emailResult ? el('div', { class: 'msg ' + (emailResult.sent ? 'success' : 'error') }, emailResult.sent ? `✔ Email enviado para ${d.email}.` : `Email não enviado: ${emailResult.reason}`) : '',
      el('p', {}, 'Envie estes dados por um canal seguro. ', el('b', {}, 'A password não volta a ser mostrada.')),
      el('dl', { class: 'creds' },
        el('dt', {}, 'Endereço'), el('dd', {}, loginUrl),
        d.slug ? el('dt', {}, 'Código da empresa') : '', d.slug ? el('dd', {}, d.slug) : '',
        el('dt', {}, 'Utilizador'), el('dd', {}, d.username),
        el('dt', {}, 'Password temporária'), el('dd', { class: 'mono' }, d.tempPassword)),
      el('div', { class: 'actions' }, copy, el('button', { type: 'button', class: 'btn-sm primary', onclick: () => card.remove() }, 'Fechar')));
    return card;
  }

  // ======================= EMPRESAS =======================
  async function companiesView() {
    const stats = el('section', { class: 'stats' });
    const panel = el('section', { class: 'panel' });
    view.append(stats, panel);
    const newBtn = el('button', { class: 'btn-sm primary' }, '+ Nova empresa');
    const formBox = el('div');
    const rows = el('tbody');
    const empty = el('p', { class: 'muted empty', hidden: '' }, 'Ainda não existem empresas. Crie a primeira em “+ Nova empresa”.');
    panel.append(el('div', { class: 'panel-head' }, el('h2', {}, 'Empresas'), newBtn), formBox,
      el('div', { class: 'table-wrap' }, el('table', { class: 'list' },
        el('thead', {}, el('tr', {}, ...['Empresa', 'Código', 'NIF', 'Estado', 'Espaço ocupado', 'Criada', ''].map((h) => el('th', {}, h)))), rows), empty));

    async function load() {
      const [{ ok, data }, st] = await Promise.all([api('GET', '/api/admin/tenants'), api('GET', '/api/admin/storage')]);
      if (!ok) return;
      const list = data.tenants;
      const space = st.ok ? st.data : null;
      const used = space ? space.tenants.reduce((a, x) => a + x.total, 0) + space.platformBytes : 0;
      stats.replaceChildren(
        el('div', { class: 'stat' }, el('span', {}, String(list.length)), el('small', {}, 'Empresas')),
        el('div', { class: 'stat' }, el('span', {}, String(list.filter((t) => t.status === 'active').length)), el('small', {}, 'Activas')),
        el('div', { class: 'stat' }, el('span', {}, String(list.filter((t) => t.status === 'suspended').length)), el('small', {}, 'Suspensas')),
        space ? el('div', { class: 'stat' }, el('span', {}, fmtBytes(used)), el('small', {}, 'Dados das empresas')) : '',
        space && space.disk ? el('div', { class: 'stat' + (space.disk.free < 5 * 1024 ** 3 ? ' warn' : '') }, el('span', {}, fmtBytes(space.disk.free)), el('small', {}, `Livre no disco (de ${fmtBytes(space.disk.total)})`)) : '',
        space ? el('a', { class: 'stat', href: '#/copias' }, el('span', {}, fmtBytes(space.backupsBytes)), el('small', {}, `Cópias de segurança (${space.backups})`)) : '');
      empty.hidden = list.length > 0;
      rows.replaceChildren(...list.map((t) => el('tr', { class: 'clickable', onclick: () => { location.hash = `#/empresas/${t.id}`; } },
        el('td', {}, el('strong', {}, t.name), t.contact_email ? el('div', { class: 'sub' }, t.contact_email) : ''),
        el('td', { class: 'mono' }, t.slug),
        el('td', {}, t.nif || '—'),
        el('td', {}, el('span', { class: 'pill ' + t.status }, STATUS[t.status] || t.status)),
        el('td', {}, spaceCell(space && space.tenants.find((x) => x.id === t.id))),
        el('td', {}, fmtDate(t.created_at)),
        el('td', { class: 'row-actions' }, el('a', { class: 'btn-xs', href: `#/empresas/${t.id}` }, 'Gerir ›')))));
    }

    newBtn.addEventListener('click', () => {
      const f = {
        name: inp('text', '', { maxlength: '150' }), slug: inp('text', '', { maxlength: '40', autocapitalize: 'none', spellcheck: 'false', placeholder: 'ex.: somluz' }),
        nif: inp('text', '', { maxlength: '20' }), email: inp('email', '', { maxlength: '190' }),
        aname: inp('text', '', { maxlength: '150' }), auser: inp('text', '', { maxlength: '64', autocapitalize: 'none', spellcheck: 'false' }),
        aemail: inp('email', '', { maxlength: '190' }), send: inp('checkbox', true),
      };
      const hint = el('small', { class: 'hint' }, 'Letras minúsculas, números e hífens. Usado no login.');
      const slugify = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      let touched = false;
      const upd = () => { hint.textContent = baseDomain && f.slug.value ? `Endereço: https://${f.slug.value}.${baseDomain}` : 'Letras minúsculas, números e hífens. Usado no login.'; };
      f.name.addEventListener('input', () => { if (!touched) { f.slug.value = slugify(f.name.value); upd(); } });
      f.slug.addEventListener('input', () => { touched = true; upd(); });
      const msg = msgBox();
      const create = el('button', { type: 'submit', class: 'btn-sm primary' }, 'Criar empresa');
      const form = el('form', { class: 'card-form', novalidate: '' },
        el('h3', {}, 'Nova empresa'),
        el('div', { class: 'cols' }, field('Nome da empresa *', f.name), el('div', {}, el('label', {}, 'Código da empresa *'), f.slug, hint), field('NIF', f.nif), field('Email de contacto', f.email)),
        el('h4', {}, 'Administrador da empresa'),
        el('div', { class: 'cols' }, field('Nome completo *', f.aname), field('Utilizador *', f.auser), field('Email', f.aemail)),
        el('label', { class: 'check' }, f.send, ' Enviar os acessos por email ao administrador (se o email estiver configurado)'),
        msg,
        el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn-sm', onclick: () => formBox.replaceChildren() }, 'Cancelar'), create));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        create.disabled = true; create.textContent = 'A criar base de dados…';
        const { ok, data } = await api('POST', '/api/admin/tenants', {
          name: f.name.value, slug: f.slug.value, nif: f.nif.value, contactEmail: f.email.value,
          adminFullName: f.aname.value, adminUsername: f.auser.value, adminEmail: f.aemail.value, sendEmail: f.send.checked,
        });
        create.disabled = false; create.textContent = 'Criar empresa';
        if (!ok) return say(msg, data.message || 'Não foi possível criar a empresa.');
        formBox.replaceChildren(credsCard('Empresa criada ✔', { ...data.admin, slug: data.slug }, data.loginUrl || `${location.origin}/login`, data.emailResult));
        load();
      });
      formBox.replaceChildren(form);
      f.name.focus();
    });
    load();
  }

  // ---------- Demo pública ----------
  async function demoView() {
    const tRes = await api('GET', '/api/admin/tenants');
    const tenants = tRes.ok ? tRes.data.tenants : [];
    const box = el('div'); view.append(box);
    let timer = null;
    async function load() {
      const { ok, data } = await api('GET', '/api/admin/demo');
      if (!ok) { box.replaceChildren(el('section', { class: 'panel' }, data.message || 'Erro')); return; }
      const c = data.config;
      const tSel = el('select', {}, el('option', { value: '' }, '— escolha a empresa de demonstração —'), ...tenants.map((t) => el('option', { value: String(t.id) }, `${t.name} (${t.slug})`)));
      tSel.value = c.tenantId ? String(c.tenantId) : '';
      const en = inp('checkbox', c.enabled);
      const idle = inp('number', c.idleMin || 20, { min: '5', max: '240' });
      const accSel = {};
      const accRows = data.roles.map((r) => {
        const sel = el('select', {}, el('option', { value: '' }, '— não mostrar —'), ...data.users.map((u) => el('option', { value: String(u.id) }, `${u.full_name} · ${u.username} (${u.role_name})`)));
        sel.value = c.accounts && c.accounts[r.key] ? String(c.accounts[r.key]) : '';
        accSel[r.key] = sel;
        return field(`${r.label}`, sel, r.desc);
      });
      const m = msgBox();
      const save = el('button', { type: 'submit', class: 'btn-sm primary' }, 'Guardar');
      const form = el('form', { class: 'panel', novalidate: '' }, el('h2', {}, 'Demo pública no site'),
        el('p', { class: 'muted' }, 'Os visitantes do site entram numa empresa de demonstração com um clique (sem password), escolhendo o papel. Podem mexer em tudo; quando deixa de haver actividade, a empresa volta sozinha ao "modelo" guardado abaixo (e todas as noites, às 4h). As datas andam para a frente para o calendário ter sempre eventos actuais. Na demo não se enviam emails nem se mudam passwords, contas ou definições.'),
        el('div', { class: 'cols' }, field('Empresa da demo', tSel, 'Use uma empresa só para isto (ex.: código demo) — nunca uma empresa real.'), field('Repor depois de quantos minutos sem actividade', idle)),
        el('h4', {}, 'Contas que aparecem no site (uma por papel)'),
        c.tenantId ? el('div', { class: 'cols' }, ...accRows) : el('p', { class: 'muted' }, 'Escolha a empresa e carregue em Guardar para poder escolher as contas.'),
        el('label', { class: 'check' }, en, ' Demo ligada (aparece no site)'),
        m, el('div', { class: 'actions' }, save));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const accounts = {}; for (const [k, s2] of Object.entries(accSel)) if (s2.value && String(tSel.value) === String(c.tenantId)) accounts[k] = s2.value;
        const r = await api('PUT', '/api/admin/demo', { tenantId: tSel.value || null, enabled: en.checked, idleMin: idle.value, accounts });
        if (!r.ok) return say(m, r.data.message);
        toast(r.data.enabled ? 'Demo ligada' : 'Guardado (demo desligada)'); load();
      });
      const job = data.job;
      const st = data.state;
      const modelPanel = el('section', { class: 'panel' }, el('h2', {}, 'Modelo da demo'),
        data.model.exists
          ? el('p', {}, `✔ Modelo guardado em ${fmtDT(data.model.created)} (${fmtBytes(data.model.size)}). É este o estado a que a demo volta.`)
          : el('p', { class: 'msg error' }, 'Ainda não há modelo. Prepare a empresa da demo (ex.: "Dados de demonstração" na ficha da empresa, fotos, documentos…) e carregue em "Guardar estado actual como modelo".'),
        el('p', { class: 'muted' }, `Última reposição: ${st.lastReset ? fmtDT(st.lastReset) : '—'} · Última actividade de visitantes: ${st.lastActivity ? fmtDT(st.lastActivity) : '—'}${st.dirty ? ' · há alterações por repor' : ''}`),
        job ? el('p', { class: 'sub' }, job.status === 'running' ? `⏳ ${job.step}` : job.status === 'error' ? `✖ ${job.error}` : '✔ Concluído') : '',
        el('div', { class: 'actions' },
          el('button', { class: 'btn-sm', disabled: !c.tenantId || undefined, onclick: async () => {
            if (!window.confirm('Guardar o estado ACTUAL da empresa da demo como modelo? A partir de agora a demo volta sempre a este estado.')) return;
            const r = await api('POST', '/api/admin/demo/model'); toast(r.ok ? 'A guardar o modelo…' : r.data.message); poll();
          } }, '💾 Guardar estado actual como modelo'),
          el('button', { class: 'btn-sm', disabled: !data.model.exists || undefined, onclick: async () => {
            if (!window.confirm('Repor a demo agora? Quem estiver na demo tem de entrar de novo.')) return;
            const r = await api('POST', '/api/admin/demo/reset'); toast(r.ok ? 'A repor a demo…' : r.data.message); poll();
          } }, '↺ Repor agora')));
      const tips = el('section', { class: 'panel' }, el('h2', {}, 'Como preparar a demo'),
        el('ol', { class: 'steps' }, ...[
          'Em Empresas, crie uma empresa só para a demo (ex.: nome "Demo AVCREW", código demo).',
          'Na ficha da empresa use "Dados de demonstração" e/ou crie à mão eventos, pessoas, fotos, faturas — tudo inventado.',
          'Crie uma conta por papel (Admin, Header, Financeiro, Funcionário, Freelancer) ligadas a pessoas da demo.',
          'Aqui: escolha a empresa, guarde, escolha as contas de cada papel, ligue a demo e guarde.',
          'Carregue em "Guardar estado actual como modelo". O site passa a mostrar os botões "Experimentar como…".',
          'Sempre que quiser mudar o que os visitantes vêem: entre na demo, altere, e volte a guardar o modelo.',
        ].map((x) => el('li', {}, x))));
      box.replaceChildren(form, modelPanel, tips);
      clearTimeout(timer);
      if (data.job && data.job.status === 'running') timer = setTimeout(load, 2000);
    }
    const poll = () => { clearTimeout(timer); timer = setTimeout(load, 800); };
    load();
  }

  // ---------- Cópias de segurança ----------
  async function backupsView(query) {
    const tRes = await api('GET', '/api/admin/tenants');
    const tenants = tRes.ok ? tRes.data.tenants : [];
    const jobBox = el('div');
    const listBox = el('div');
    const restoreBox = el('div');

    // Criar
    const scope = el('select', {}, el('option', { value: '' }, 'Todas as empresas + Super Admin + definições (cópia completa)'),
      ...tenants.map((t) => el('option', { value: String(t.id) }, `Só a empresa: ${t.name} (${t.slug})`)));
    if (query.get('empresa')) scope.value = query.get('empresa');
    const pw1 = inp('password', '', { autocomplete: 'new-password', minlength: '10' });
    const pw2 = inp('password', '', { autocomplete: 'new-password' });
    const apw = inp('password', '', { autocomplete: 'current-password' });
    const m1 = msgBox();
    const go = el('button', { type: 'submit', class: 'btn-sm primary' }, '💾 Criar cópia');
    const form = el('form', { class: 'panel', novalidate: '' }, el('h2', {}, 'Criar cópia de segurança'),
      el('p', { class: 'muted' }, 'A cópia leva as bases de dados, os ficheiros carregados (documentos, recibos, faturas, fotos) e, na cópia completa, as contas do Super Admin e as definições (email, notificações). Fica cifrada com a password que escolher — sem ela ninguém a abre, nem nós.'),
      el('div', { class: 'cols' }, field('O que copiar', scope), field('Password da cópia (mín. 10)', pw1, 'Guarde-a num sítio seguro: é precisa para restaurar.'), field('Repetir password da cópia', pw2), field('A sua password de Super Admin', apw)),
      m1, el('div', { class: 'actions' }, go));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); m1.hidden = true;
      if (pw1.value.length < 10) return say(m1, 'A password da cópia tem de ter pelo menos 10 caracteres.');
      if (pw1.value !== pw2.value) return say(m1, 'As passwords da cópia não coincidem.');
      go.disabled = true;
      const r = await api('POST', '/api/admin/backups', { tenantId: scope.value || null, password: pw1.value, adminPassword: apw.value });
      go.disabled = false;
      if (!r.ok) return say(m1, r.data.message);
      pw1.value = ''; pw2.value = ''; apw.value = '';
      say(m1, 'A criar a cópia… pode continuar a usar o painel.', true);
      poll();
    });

    // Carregar
    const file = el('input', { type: 'file', accept: '.avcrew' });
    const upMsg = el('small', { class: 'muted' }, '');
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      if (!/\.avcrew$/i.test(f.name)) { upMsg.textContent = 'Escolha um ficheiro .avcrew.'; return; }
      upMsg.textContent = 'A carregar… 0%';
      const r = await AV.upload(`/api/admin/backups/upload?name=${encodeURIComponent(f.name)}`, f, (p) => { upMsg.textContent = `A carregar… ${p}%`; });
      file.value = '';
      upMsg.textContent = r.ok ? `✔ Carregado: ${r.data.name}` : r.data.message;
      load();
    });
    const upPanel = el('section', { class: 'panel' }, el('h2', {}, 'Carregar uma cópia'),
      el('p', { class: 'muted' }, 'Para trazer uma cópia de outra máquina (ou de um disco/PC), carregue aqui o ficheiro .avcrew e depois carregue em "Restaurar" na lista.'),
      el('div', { class: 'actions' }, file, upMsg));

    view.append(jobBox, form, upPanel, restoreBox, listBox, migrationHelp());

    function jobCard(j) {
      if (!j) return '';
      const t = j.kind === 'backup' ? 'Cópia de segurança' : 'Restauro'; const fem = j.kind === 'backup';
      if (j.status === 'running') return el('section', { class: 'panel job running' }, el('strong', {}, `⏳ ${t} a decorrer (${j.label})`), el('div', { class: 'sub' }, j.step));
      if (j.status === 'error') return el('section', { class: 'panel job error' }, el('strong', {}, `✖ ${t} falhou`), el('div', {}, j.error));
      const r = j.result || {};
      return el('section', { class: 'panel job ok' }, el('strong', {}, `✔ ${t} ${fem ? 'concluída' : 'concluído'}${j.endedAt ? ' às ' + fmtTime(j.endedAt) : ''}`),
        el('div', { class: 'sub' }, j.kind === 'backup' ? `${r.name} · ${r.companies} empresa(s)`
          : `${(r.restored || []).map((x) => `${x.name} → ${x.to}`).join(', ')}${r.platform ? ' · contas do Super Admin e definições restauradas (entre de novo)' : ''}`));
    }
    let timer = null;
    async function load() {
      const { ok, data } = await api('GET', '/api/admin/backups');
      if (!ok) { if (data.error === 'UNAUTHENTICATED') location.href = '/admin/login'; return; }
      jobBox.replaceChildren(jobCard(data.job));
      const rows = data.backups.map((b) => el('tr', {},
        el('td', {}, el('strong', { class: 'mono' }, b.name), b.valid ? '' : el('div', { class: 'sub' }, '⚠ ficheiro inválido')),
        el('td', {}, fmtDT(b.created || b.mtime)),
        el('td', {}, b.kind === 'full' ? el('span', { class: 'pill active' }, 'Completa') : 'Empresa',
          el('div', { class: 'sub' }, (b.companies || []).map((c) => c.name).join(', ').slice(0, 160))),
        el('td', {}, fmtBytes(b.size)),
        el('td', { class: 'row-actions' },
          el('a', { class: 'btn-xs', href: `/api/admin/backups/${encodeURIComponent(b.name)}/download`, download: b.name }, '⬇ Descarregar'), ' ',
          b.valid ? el('button', { class: 'btn-xs', onclick: () => restoreForm(b) }, '↺ Restaurar') : '', ' ',
          el('button', { class: 'btn-xs danger', onclick: async () => {
            if (!window.confirm(`Apagar a cópia ${b.name}? (Se já a descarregou, continua no seu computador.)`)) return;
            const r = await api('DELETE', `/api/admin/backups/${encodeURIComponent(b.name)}`); toast(r.ok ? 'Cópia apagada' : r.data.message); load();
          } }, 'Apagar'))));
      listBox.replaceChildren(el('section', { class: 'panel' }, el('h2', {}, 'Cópias guardadas no servidor'),
        rows.length ? el('div', { class: 'table-wrap' }, el('table', { class: 'list' }, el('thead', {}, el('tr', {}, ...['Ficheiro', 'Data', 'Tipo', 'Tamanho', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...rows)))
          : el('p', { class: 'muted' }, 'Ainda não há cópias. Crie a primeira acima.'),
        el('p', { class: 'muted' }, 'As cópias ficam no volume avcrew-backups do servidor. Descarregue-as também para outro sítio (PC, disco externo, nuvem): se o disco do servidor avariar, perdem-se com ele.')));
      clearTimeout(timer);
      if (data.job && data.job.status === 'running') timer = setTimeout(load, 2000);
    }
    const poll = () => { clearTimeout(timer); timer = setTimeout(load, 600); };

    async function restoreForm(b) {
      const info = await api('GET', `/api/admin/backups/${encodeURIComponent(b.name)}/info`);
      if (!info.ok) return toast(info.data.message);
      const comps = info.data.companies;
      const full = info.data.kind === 'full';
      const scopeSel = el('select', {}, full ? el('option', { value: 'all' }, 'Tudo: todas as empresas + contas do Super Admin + definições') : '',
        el('option', { value: 'company' }, 'Só uma empresa'));
      const src = el('select', {}, ...comps.map((c) => el('option', { value: String(c.idx) }, `${c.name} (${c.slug})`)));
      const tgt = el('select', {}, el('option', { value: 'replace' }, 'Substituir os dados de uma empresa que já existe'), el('option', { value: 'new' }, 'Criar como empresa nova'));
      const tgtTenant = el('select', {}, ...tenants.map((t) => el('option', { value: String(t.id) }, `${t.name} (${t.slug})`)));
      const pickSame = () => { const c = comps.find((x) => String(x.idx) === src.value); const t = c && tenants.find((x) => x.slug === c.slug); if (t) tgtTenant.value = String(t.id); };
      const newSlug = inp('text', '', { maxlength: '40', autocapitalize: 'none', placeholder: 'ex.: somluz-teste' });
      const newName = inp('text', '', { maxlength: '150' });
      const pw = inp('password', '', { autocomplete: 'off' });
      const apw = inp('password', '', { autocomplete: 'current-password' });
      const conf = inp('text', '', { placeholder: 'RESTAURAR', autocapitalize: 'characters' });
      const m = msgBox();
      const boxCompany = el('div', { class: 'cols' }, field('Empresa da cópia', src), field('Para onde', tgt));
      const boxReplace = el('div', { class: 'cols' }, field('Empresa a substituir', tgtTenant, 'TODOS os dados actuais desta empresa são substituídos pelos da cópia.'));
      const boxNew = el('div', { class: 'cols' }, field('Código da nova empresa', newSlug), field('Nome da nova empresa', newName));
      const warn = el('p', { class: 'msg error' });
      const sync = () => {
        const all = scopeSel.value === 'all';
        boxCompany.hidden = all; boxReplace.hidden = all || tgt.value !== 'replace'; boxNew.hidden = all || tgt.value !== 'new';
        warn.textContent = all
          ? '⚠ As empresas da cópia com o mesmo código de uma empresa desta máquina são SUBSTITUÍDAS; as outras são criadas. As contas do Super Admin passam a ser as da cópia (vai ter de entrar de novo).'
          : tgt.value === 'replace' ? '⚠ Os dados actuais da empresa escolhida são apagados e substituídos pelos da cópia. Quem lá estiver com sessão aberta terá de entrar de novo.'
            : 'A cópia é restaurada numa empresa nova (útil para testar a cópia sem mexer em nada).';
      };
      for (const x of [scopeSel, tgt]) x.addEventListener('change', sync);
      src.addEventListener('change', () => { pickSame(); if (!newName.value) newName.value = `${(comps.find((c) => String(c.idx) === src.value) || {}).name || ''} (cópia)`; });
      pickSame(); newName.value = `${(comps[0] || {}).name || ''} (cópia)`; if (!tenants.length) tgt.value = 'new';
      sync();
      const go = el('button', { type: 'submit', class: 'btn-sm danger' }, '↺ Restaurar');
      const f = el('form', { class: 'panel restore-form', novalidate: '' }, el('h2', {}, `Restaurar ${b.name}`),
        el('p', { class: 'muted' }, `Cópia de ${fmtDT(info.data.created)} · ${comps.length} empresa(s)`),
        field('O que restaurar', scopeSel), boxCompany, boxReplace, boxNew, warn,
        el('div', { class: 'cols' }, field('Password da cópia', pw), field('A sua password de Super Admin', apw), field('Escreva RESTAURAR para confirmar', conf)),
        m, el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn-sm', onclick: () => restoreBox.replaceChildren() }, 'Cancelar'), go));
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); m.hidden = true;
        if (conf.value.trim().toUpperCase() !== 'RESTAURAR') return say(m, 'Escreva RESTAURAR para confirmar.');
        go.disabled = true;
        const r = await api('POST', `/api/admin/backups/${encodeURIComponent(b.name)}/restore`, {
          scope: scopeSel.value, source: src.value, target: tgt.value, targetTenantId: tgtTenant.value, newSlug: newSlug.value, newName: newName.value,
          password: pw.value, adminPassword: apw.value, confirm: 'RESTAURAR' });
        go.disabled = false;
        if (!r.ok) return say(m, r.data.message);
        restoreBox.replaceChildren();
        toast('Restauro iniciado');
        window.scrollTo(0, 0); poll();
      });
      restoreBox.replaceChildren(f);
      f.scrollIntoView({ behavior: 'smooth' });
    }

    function migrationHelp() {
      const steps = [
        'Nesta máquina: crie uma "cópia completa" (todas as empresas) com uma password forte e carregue em ⬇ Descarregar. Guarde o ficheiro .avcrew no seu PC.',
        'Na máquina nova: instale a stack AVCREW no Portainer a partir do GitHub (como fez nesta). Pode usar segredos novos no .env — a cópia não depende deles.',
        'Entre no painel Super Admin da máquina nova com o Super Admin inicial, vá a "Cópias de segurança" › "Carregar uma cópia" e escolha o ficheiro .avcrew.',
        'Na lista, carregue em ↺ Restaurar › "Tudo", indique a password da cópia e a sua password, e escreva RESTAURAR.',
        'No fim, entre de novo com a sua conta de Super Admin antiga. As empresas, contas, eventos, horas, faturas, documentos e fotos ficam iguais; cada pessoa só tem de entrar de novo uma vez.',
        'Se o endereço mudar (outro IP/domínio), as pessoas têm de voltar a activar as notificações no telemóvel e a instalar a app (ficam ligadas ao endereço). Actualize BASE_DOMAIN/PUBLIC_URL.',
        'Teste primeiro: restaure uma empresa como "empresa nova" (ex.: código teste) e confirme que está tudo lá; depois apague essa empresa de teste.',
      ];
      return el('section', { class: 'panel' }, el('h2', {}, 'Como mudar para outra máquina sem perder nada'),
        el('ol', { class: 'steps' }, ...steps.map((x) => el('li', {}, x))));
    }
    load();
  }

  // ---------- Uma empresa ----------
  async function companyView(id) {
    const { ok, data } = await api('GET', '/api/admin/tenants');
    const t = ok && data.tenants.find((x) => x.id === id);
    if (!t) { view.append(el('div', { class: 'panel' }, 'Empresa não encontrada. ', el('a', { href: '#/empresas' }, 'Voltar'))); return; }

    const head = el('section', { class: 'panel company-head' },
      el('div', {}, el('a', { href: '#/empresas', class: 'sub' }, '‹ Empresas'), el('h2', {}, t.name),
        el('div', { class: 'sub' }, `Código ${t.slug} · ${t.db_name} · criada ${fmtDate(t.created_at)}`)),
      el('div', { class: 'row-actions' },
        el('span', { class: 'pill ' + t.status }, STATUS[t.status] || t.status), ' ',
        el('a', { class: 'btn-xs', href: `#/registos?empresa=${t.id}` }, 'Ver registos'), ' ',
        el('a', { class: 'btn-xs', href: `#/copias?empresa=${t.id}` }, '💾 Cópia de segurança')));
    view.append(head);
    api('GET', '/api/admin/storage').then((st) => {
      const x = st.ok && st.data.tenants.find((y) => y.id === id);
      if (x) head.firstChild.append(el('div', { class: 'sub' }, 'Espaço ocupado: ', spaceCell(x)));
    });

    // Dados da empresa
    const f = { name: inp('text', t.name, { maxlength: '150' }), nif: inp('text', t.nif, { maxlength: '20' }), email: inp('email', t.contact_email, { maxlength: '190' }) };
    const m1 = msgBox();
    const dataForm = el('form', { class: 'panel', novalidate: '' }, el('h3', {}, 'Dados da empresa'),
      el('div', { class: 'cols' }, field('Nome', f.name), field('NIF', f.nif), field('Email de contacto', f.email)), m1,
      el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn-sm primary' }, 'Guardar')));
    dataForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api('PUT', `/api/admin/tenants/${id}`, { name: f.name.value, nif: f.nif.value, contactEmail: f.email.value });
      say(m1, r.ok ? 'Guardado.' : r.data.message, r.ok);
    });
    view.append(dataForm);

    // Contas
    const addUserBtn = el('button', { class: 'btn-sm primary' }, '+ Nova conta');
    const usersPanel = el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, 'Contas desta empresa'), addUserBtn));
    const credBox = el('div');
    addUserBtn.addEventListener('click', async () => {
      const o = await api('GET', `/api/admin/tenants/${id}/user-options`);
      if (!o.ok) return toast(o.data.message || 'Erro');
      const sel = (opts, v) => { const s = el('select', {}, ...opts.map(([a, b]) => el('option', { value: String(a) }, b))); s.value = v; return s; };
      const uf = {
        person: sel([['', '— sem ficha de pessoa —'], ...o.data.people.map((p) => [p.id, `${p.name}${p.email ? ' · ' + p.email : ''}`])], ''),
        name: inp('text', '', { maxlength: '150' }), user: inp('text', '', { maxlength: '64', placeholder: 'ex.: joao.silva', autocapitalize: 'none' }),
        email: inp('email', '', { maxlength: '190' }),
        role: sel(o.data.roles.map((r) => [r.code, `${r.name} (nível ${r.level})`]), (o.data.roles.find((r) => r.level === 20) || o.data.roles[0]).code),
        send: inp('checkbox', o.data.smtpEnabled),
      };
      if (!o.data.smtpEnabled) uf.send.disabled = true;
      uf.person.addEventListener('change', () => {
        const p = o.data.people.find((x) => String(x.id) === uf.person.value);
        if (!p) return;
        uf.name.value = p.name; if (p.email) uf.email.value = p.email;
        uf.user.value = p.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean).slice(0, 1).concat(p.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).slice(-1)).join('.').replace(/[^a-z0-9._-]/g, '');
        if (p.type === 'freelancer' || p.type === 'prestador') uf.role.value = (o.data.roles.find((r) => r.level === 10) || {}).code || uf.role.value;
      });
      const um = msgBox();
      const form = el('form', { class: 'card-form', novalidate: '' }, el('h3', {}, 'Nova conta nesta empresa'),
        el('div', { class: 'cols' }, field('Ligar a uma pessoa (opcional)', uf.person), field('Nome', uf.name), field('Utilizador', uf.user), field('Email', uf.email), field('Perfil', uf.role)),
        el('label', { class: 'check' }, uf.send, ' Enviar os dados de acesso por email', o.data.smtpEnabled ? '' : el('small', { class: 'hint' }, ' (configure o email em Definições)')),
        um,
        el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn-sm primary' }, 'Criar conta'), el('button', { type: 'button', class: 'btn-sm', onclick: () => credBox.replaceChildren() }, 'Cancelar')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = await api('POST', `/api/admin/tenants/${id}/users`, { personId: uf.person.value || null, fullName: uf.name.value, username: uf.user.value, email: uf.email.value, roleCode: uf.role.value, sendEmail: uf.send.checked });
        if (!r.ok) return say(um, r.data.message || 'Não foi possível criar a conta.');
        credBox.replaceChildren(credsCard(`Conta criada ✔ — ${uf.name.value}`, { ...r.data, slug: t.slug },
          baseDomain ? `https://${t.slug}.${baseDomain}/login` : `${location.origin}/login`, r.data.emailResult));
        loadUsers();
      });
      credBox.replaceChildren(form);
      uf.person.focus();
    });
    const tbody = el('tbody');
    usersPanel.append(credBox, el('div', { class: 'table-wrap' }, el('table', { class: 'list' },
      el('thead', {}, el('tr', {}, ...['Nome', 'Perfil', 'Estado', 'Último acesso', ''].map((h) => el('th', {}, h)))), tbody)));
    view.append(usersPanel);
    async function loadUsers() {
      const r = await api('GET', `/api/admin/tenants/${id}/users`);
      if (!r.ok) { tbody.replaceChildren(el('tr', {}, el('td', { colspan: '5' }, r.data.message || 'Erro'))); return; }
      const smtp = r.data.smtpEnabled;
      tbody.replaceChildren(...r.data.users.map((u) => {
        const locked = u.locked_until && new Date(u.locked_until) > new Date();
        const st = !u.is_active ? el('span', { class: 'pill suspended' }, 'Desactivada') : locked ? el('span', { class: 'pill suspended' }, 'Bloqueada')
          : u.must_change_password ? el('span', { class: 'pill provisioning' }, 'A aguardar 1.º login') : el('span', { class: 'pill active' }, 'Activa');
        const toggle = el('button', { class: 'btn-xs' }, u.is_active ? 'Desactivar' : 'Activar');
        toggle.addEventListener('click', async () => {
          if (u.is_active && !window.confirm(`Desactivar a conta de ${u.full_name}?`)) return;
          const x = await api('PUT', `/api/admin/tenants/${id}/users/${u.id}`, { isActive: !u.is_active }); toast(x.ok ? 'Feito' : x.data.message); loadUsers();
        });
        const reset = el('button', { class: 'btn-xs' }, 'Nova password');
        reset.addEventListener('click', async () => {
          if (!window.confirm(`Gerar nova password temporária para ${u.full_name}?`)) return;
          const viaEmail = smtp && u.email ? window.confirm(`Enviar também por email para ${u.email}?`) : false;
          const x = await api('POST', `/api/admin/tenants/${id}/users/${u.id}/reset-password`, { sendEmail: viaEmail });
          if (!x.ok) return toast(x.data.message);
          credBox.replaceChildren(credsCard(`Nova password para ${u.full_name}`, { ...x.data, slug: t.slug },
            baseDomain ? `https://${t.slug}.${baseDomain}/login` : `${location.origin}/login`, x.data.emailResult));
          loadUsers();
        });
        const unlock = locked ? el('button', { class: 'btn-xs', onclick: async () => { await api('PUT', `/api/admin/tenants/${id}/users/${u.id}`, { unlock: true }); loadUsers(); } }, 'Desbloquear') : '';
        return el('tr', {},
          el('td', {}, el('strong', {}, u.full_name), el('div', { class: 'sub' }, [u.username, u.email].filter(Boolean).join(' · '))),
          el('td', {}, u.role_name), el('td', {}, st), el('td', {}, fmtDT(u.last_login_at)),
          el('td', { class: 'row-actions' }, toggle, reset, unlock));
      }));
    }
    loadUsers();

    // Dados de demonstração (para testes)
    const demoPanel = el('section', { class: 'panel' });
    view.append(demoPanel);
    async function loadDemo() {
      const r = await api('GET', `/api/admin/tenants/${id}/demo-data`);
      const has = r.ok && r.data.hasDemo;
      const msg = el('div', { class: 'msg', hidden: '' });
      const gen = el('button', { class: 'btn-sm primary' }, '🧪 Gerar dados de demonstração');
      const del = el('button', { class: 'btn-sm danger' }, 'Apagar dados de demonstração');
      gen.disabled = has || t.status !== 'active';
      del.disabled = !has;
      const fmtCounts = (c) => Object.entries(c).map(([k, v]) => `${v} ${k}`).join(' · ');
      gen.addEventListener('click', async () => {
        if (!window.confirm(`Criar dados fictícios em "${t.name}"? (clientes, locais, técnicos, freelancers, viaturas, eventos com equipa, ausências, tarefas…)`)) return;
        gen.disabled = true; gen.textContent = 'A criar…';
        const x = await api('POST', `/api/admin/tenants/${id}/demo-data`);
        if (!x.ok) { say(msg, x.data.message); gen.disabled = false; gen.textContent = '🧪 Gerar dados de demonstração'; return; }
        await loadDemo();
        toast('Dados de demonstração criados');
        demoPanel.append(el('div', { class: 'msg success' }, `Criado: ${fmtCounts(x.data.counts)}.`));
      });
      del.addEventListener('click', async () => {
        if (!window.confirm('Apagar TODOS os dados de demonstração desta empresa? (só os marcados [DEMO]; o resto fica)')) return;
        const x = await api('DELETE', `/api/admin/tenants/${id}/demo-data`);
        if (!x.ok) return say(msg, x.data.message);
        await loadDemo();
        demoPanel.append(el('div', { class: 'msg success' }, `Apagado: ${fmtCounts(x.data.counts)}.`));
      });
      demoPanel.replaceChildren(el('h3', {}, 'Dados de demonstração'),
        el('p', { class: 'sub' }, has
          ? 'Esta empresa tem dados de demonstração (marcados com [DEMO] nas notas).'
          : 'Preenche a empresa com dados fictícios para testar: 8 clientes com contactos, 8 locais, 20 pessoas (áudio, luz, vídeo, câmaras, estruturas, motoristas) com capacidades, 6 viaturas (algumas com validades a terminar), equipamento, certificados, 8 eventos com serviços e escalas, ausências, tarefas e uma instrução de serviço. Não cria contas de acesso.'),
        msg, el('div', { class: 'actions left' }, gen, del));
    }
    loadDemo();

    // Acções da empresa
    const susp = el('button', { class: 'btn-sm' }, t.status === 'active' ? 'Suspender empresa' : 'Reactivar empresa');
    susp.addEventListener('click', async () => {
      const status = t.status === 'active' ? 'suspended' : 'active';
      if (status === 'suspended' && !window.confirm(`Suspender "${t.name}"? Ninguém desta empresa conseguirá entrar até ser reactivada.`)) return;
      const r = await api('POST', `/api/admin/tenants/${id}/status`, { status });
      toast(r.ok ? 'Feito' : r.data.message); view.replaceChildren(); companyView(id);
    });
    const exp = el('button', { class: 'btn-sm' }, 'Exportar dados (JSON)');
    exp.addEventListener('click', async () => {
      const r = await fetch(`/api/admin/tenants/${id}/export`, { credentials: 'same-origin' });
      if (!r.ok) return toast('Não foi possível exportar.');
      const a = el('a', { href: URL.createObjectURL(await r.blob()), download: `avcrew_${t.slug}_${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    const delBox = el('div');
    const del = el('button', { class: 'btn-sm danger' }, 'Apagar empresa…');
    del.addEventListener('click', () => {
      const c = inp('text', '', { autocomplete: 'off', autocapitalize: 'none' });
      const p = inp('password', '', { autocomplete: 'current-password' });
      const m = msgBox();
      const form = el('form', { class: 'card-form danger-card', novalidate: '' },
        el('h3', {}, 'Apagar empresa definitivamente'),
        el('p', {}, `Apaga a base de dados de "${t.name}" com todos os utilizadores, eventos e registos. Não há forma de recuperar. Recomendado: exportar primeiro.`),
        field(`Escreva o código da empresa (${t.slug})`, c), field('A sua password de Super Admin', p), m,
        el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn-sm', onclick: () => delBox.replaceChildren() }, 'Cancelar'),
          el('button', { type: 'submit', class: 'btn-sm danger' }, 'Apagar definitivamente')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = await api('POST', `/api/admin/tenants/${id}/delete`, { confirmSlug: c.value.trim(), password: p.value });
        if (!r.ok) return say(m, r.data.message);
        toast('Empresa apagada'); location.hash = '#/empresas';
      });
      delBox.replaceChildren(form); c.focus();
    });
    view.append(el('section', { class: 'panel' }, el('h3', {}, 'Acções'), el('div', { class: 'actions left' }, susp, exp, del), delBox));
  }

  // ======================= REGISTOS =======================
  const ACTIONS = {
    LOGIN_SUCCESS: 'Entrou', LOGIN_FAILED: 'Tentativa de login falhada', ACCOUNT_LOCKED: 'Conta bloqueada (muitas tentativas)',
    LOGIN_BLOCKED: 'Tentou entrar com a conta bloqueada', LOGOUT: 'Saiu', PASSWORD_CHANGED: 'Alterou a password',
    PASSWORD_CHANGE_FAILED: 'Falhou alterar a password', USER_CREATED: 'Criou acesso', USER_UPDATED: 'Alterou acesso',
    USER_PASSWORD_RESET: 'Gerou nova password', USER_ACCESS_EMAILED: 'Enviou acessos por email', RECORD_CREATED: 'Criou registo',
    RECORD_UPDATED: 'Alterou registo', RECORD_DELETED: 'Apagou registo', EVENT_CREATED: 'Criou evento', EVENT_UPDATED: 'Alterou evento',
    EVENT_DELETED: 'Apagou evento', SERVICE_CREATED: 'Criou serviço', SERVICE_UPDATED: 'Alterou serviço', SERVICE_DELETED: 'Apagou serviço',
    ASSIGNMENTS_ADDED: 'Escalou pessoas', ASSIGNMENT_UPDATED: 'Alterou escala', ASSIGNMENT_DELETED: 'Retirou da escala',
    ASSIGNMENT_ACCEPTED: 'Aceitou serviço', ASSIGNMENT_DECLINED: 'Recusou serviço', EVENT_VEHICLE_ADDED: 'Juntou viatura ao evento',
    EVENT_VEHICLE_REMOVED: 'Retirou viatura do evento', PROFILE_UPDATED: 'Alterou o seu perfil', SESSIONS_REVOKED: 'Terminou outras sessões',
    SETTINGS_WELCOME_EMAIL: 'Alterou o email de boas-vindas', SUPERADMIN_USER_UPDATED: 'Super Admin alterou conta',
    SUPERADMIN_PASSWORD_RESET: 'Super Admin gerou nova password', SUPERADMIN_CREATED: 'Conta Super Admin criada',
    TENANT_CREATED: 'Criou empresa', TENANT_UPDATED: 'Alterou dados da empresa', TENANT_SUSPENDED: 'Suspendeu empresa',
    TENANT_ACTIVATED: 'Reactivou empresa', TENANT_EXPORTED: 'Exportou dados da empresa', TENANT_DELETED: 'Apagou empresa',
    TENANT_DELETE_DENIED: 'Tentativa de apagar empresa recusada', TENANT_USER_UPDATED: 'Alterou conta de empresa',
    TENANT_USER_PASSWORD_RESET: 'Nova password a conta de empresa', PLATFORM_SETTINGS_UPDATED: 'Alterou definições da plataforma',
    PLATFORM_TEST_EMAIL: 'Enviou email de teste', SUPERADMIN_PROFILE_UPDATED: 'Alterou o seu perfil',
    TENANT_DEMO_CREATED: 'Gerou dados de demonstração', TENANT_DEMO_REMOVED: 'Apagou dados de demonstração',
    ABSENCE_CREATED: 'Registou/pediu ausência', ABSENCE_APPROVED: 'Aprovou ausência', ABSENCE_REJECTED: 'Recusou ausência',
    ABSENCE_CANCELLED: 'Cancelou ausência', TASK_CREATED: 'Criou tarefa', TASK_UPDATED: 'Alterou tarefa', TASK_DELETED: 'Apagou tarefa',
    FILE_UPLOADED: 'Carregou ficheiro', FILE_DELETED: 'Apagou ficheiro', INSTRUCTION_CREATED: 'Publicou instrução',
    INSTRUCTION_UPDATED: 'Alterou instrução', INSTRUCTION_ARCHIVED: 'Arquivou instrução', INSTRUCTION_ACKED: 'Confirmou leitura de instrução',
    SETTINGS_LOGO: 'Alterou o logotipo', SETTINGS_LOGO_REMOVED: 'Removeu o logotipo',
  };
  const isFail = (a) => /FAILED|LOCKED|BLOCKED|DENIED/.test(a);
  const device = (ua) => {
    if (!ua) return '';
    const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    return [br, os].filter(Boolean).join(' · ');
  };
  const detailsText = (d) => {
    if (!d) return '';
    let o = d;
    if (typeof d === 'string') { try { o = JSON.parse(d); } catch { return d; } }
    return Object.entries(o).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v ? JSON.stringify(v) : v}`).join(' · ');
  };

  async function logsView(query) {
    const { data: td } = await api('GET', '/api/admin/tenants');
    const tenants = (td && td.tenants) || [];
    const state = { source: query.get('empresa') || 'platform', day: '', q: '', fail: false, page: 1 };
    const src = el('select', {}, el('option', { value: 'platform' }, 'Plataforma (Super Admin)'),
      ...tenants.map((t) => el('option', { value: String(t.id) }, `${t.name} (${t.slug})`)));
    src.value = state.source;
    const q = inp('search', '', { placeholder: 'Utilizador, acção ou IP…', class: 'search-in' });
    const fail = inp('checkbox', false);
    const days = el('div', { class: 'day-chips' });
    const info = el('p', { class: 'sub' });
    const tbody = el('tbody');
    const pager = el('div', { class: 'pager-row' });
    view.append(el('section', { class: 'panel' },
      el('div', { class: 'panel-head' }, el('h2', {}, 'Registos de acesso e actividade')),
      el('div', { class: 'filters' }, src, q, el('label', { class: 'check' }, fail, ' Só falhas e bloqueios')),
      info, days,
      el('div', { class: 'table-wrap' }, el('table', { class: 'list logs' },
        el('thead', {}, el('tr', {}, ...['Quando', 'Utilizador', 'Acção', 'IP / dispositivo', 'Detalhes'].map((h) => el('th', {}, h)))), tbody)),
      pager));

    let timer;
    src.addEventListener('change', () => { state.source = src.value; state.day = ''; state.page = 1; load(); });
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { state.q = q.value; state.page = 1; load(); }, 300); });
    fail.addEventListener('change', () => { state.fail = fail.checked; state.page = 1; load(); });

    async function load() {
      const qs = new URLSearchParams({ day: state.day, q: state.q, page: state.page, onlyFailures: state.fail ? '1' : '' });
      const url = state.source === 'platform' ? `/api/admin/logs?${qs}` : `/api/admin/tenants/${state.source}/logs?${qs}`;
      const { ok, data } = await api('GET', url);
      if (!ok) { tbody.replaceChildren(el('tr', {}, el('td', { colspan: '5' }, data.message || 'Erro'))); return; }
      info.textContent = `Os registos são guardados durante ${data.retentionDays} dia${data.retentionDays === 1 ? '' : 's'}; os mais antigos são apagados automaticamente, dia a dia. Pode mudar em “Definições”.`;
      const all = el('button', { class: 'day' + (state.day ? '' : ' active') }, 'Todos os dias');
      all.addEventListener('click', () => { state.day = ''; state.page = 1; load(); });
      days.replaceChildren(all, ...data.days.map((d) => {
        const b = el('button', { class: 'day' + (state.day === d.day ? ' active' : '') },
          new Date(d.day + 'T12:00:00').toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit' }),
          el('span', { class: 'n' }, String(d.n)), Number(d.failures) ? el('span', { class: 'n fail' }, `⚠ ${d.failures}`) : '');
        b.addEventListener('click', () => { state.day = d.day; state.page = 1; load(); });
        return b;
      }));
      if (!data.rows.length) { tbody.replaceChildren(el('tr', {}, el('td', { colspan: '5', class: 'muted' }, 'Sem registos para este filtro.'))); pager.replaceChildren(); return; }
      tbody.replaceChildren(...data.rows.map((r) => el('tr', { class: isFail(r.action) ? 'fail' : '' },
        el('td', { class: 'nowrap' }, state.day ? fmtTime(r.created_at) : fmtDT(r.created_at)),
        el('td', {}, r.username || '—', r.tenant_id && data.tenantNames ? el('div', { class: 'sub' }, data.tenantNames[r.tenant_id] || `#${r.tenant_id}`) : ''),
        el('td', {}, ACTIONS[r.action] || r.action, el('div', { class: 'sub mono' }, r.action)),
        el('td', {}, r.ip || '—', el('div', { class: 'sub' }, device(r.user_agent))),
        el('td', { class: 'sub wrap' }, detailsText(r.details)))));
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      const prev = el('button', { class: 'btn-xs' }, '‹ Anterior'); prev.disabled = data.page <= 1;
      const next = el('button', { class: 'btn-xs' }, 'Seguinte ›'); next.disabled = data.page >= pages;
      prev.addEventListener('click', () => { state.page--; load(); });
      next.addEventListener('click', () => { state.page++; load(); });
      pager.replaceChildren(el('span', { class: 'sub' }, `${data.total} registo${data.total === 1 ? '' : 's'} · página ${data.page} de ${pages}`), prev, next);
    }
    load();
  }

  // ======================= EMAIL & DEFINIÇÕES =======================
  async function settingsView() {
    const { ok, data } = await api('GET', '/api/admin/settings');
    if (!ok) { view.append(el('div', { class: 'panel' }, data.message || 'Erro')); return; }
    if (!data.migrated) {
      view.append(el('section', { class: 'panel warn-card' },
        el('h3', {}, '⚠ Falta um passo único na base de dados'),
        el('p', {}, 'Para guardar estas definições, dê esta permissão uma única vez no terminal do servidor:'),
        el('pre', { class: 'code' }, 'docker exec -it avcrew-db mysql -uroot -p'),
        el('p', {}, 'Introduza a MYSQL_ROOT_PASSWORD e cole:'),
        el('pre', { class: 'code' }, "GRANT ALL PRIVILEGES ON `avcrew_platform`.* TO 'avcrew_provisioner'@'%' WITH GRANT OPTION; FLUSH PRIVILEGES; exit"),
        el('p', {}, 'Depois reinicie o contentor avcrew-app (Containers → avcrew-app → Restart) e volte a esta página.')));
    }
    const s = data.smtp;
    const f = {
      host: inp('text', s.fromPanel ? s.host : '', { placeholder: s.source === 'variáveis' ? `${s.host} (das variáveis)` : 'ex.: smtp.gmail.com' }),
      port: inp('number', s.fromPanel ? s.port : 587, { min: '1', max: '65535' }),
      secure: inp('checkbox', s.fromPanel ? s.secure : false),
      user: inp('text', s.fromPanel ? s.user : '', { autocomplete: 'off' }),
      pass: inp('password', '', { autocomplete: 'new-password', placeholder: s.fromPanel && s.hasPass ? '•••••••• (guardada — deixe vazio para manter)' : '' }),
      from: inp('email', s.fromPanel ? s.from : '', { placeholder: 'ex.: no-reply@empresa.pt' }),
    };
    const sourceTxt = { painel: 'configurado neste painel', 'variáveis': 'configurado pelas variáveis da stack (SMTP_*)', nenhuma: 'não configurado — o envio de email está desligado' }[s.source];
    const m1 = msgBox();
    const smtpForm = el('form', { class: 'panel', novalidate: '' },
      el('h3', {}, 'Servidor de email (SMTP) da plataforma'),
      el('p', { class: 'sub' }, `Estado: ${sourceTxt}. Usado para enviar os acessos e, no futuro, as notificações. As definições deste painel têm prioridade sobre as variáveis.`),
      el('div', { class: 'cols' }, field('Servidor SMTP', f.host), field('Porta', f.port, '587 (STARTTLS) ou 465 (SSL)'),
        field('Utilizador', f.user), field('Password', f.pass, 'Guardada cifrada. Gmail: use uma "palavra-passe de app".'), field('Remetente (email)', f.from)),
      el('label', { class: 'check' }, f.secure, ' Ligação SSL directa (porta 465)'),
      m1,
      el('div', { class: 'actions left' }, el('button', { type: 'submit', class: 'btn-sm primary' }, 'Guardar email'),
        s.fromPanel ? el('button', { type: 'button', class: 'btn-sm', onclick: async () => {
          if (!window.confirm('Remover a configuração de email do painel? (passa a usar as variáveis, se existirem)')) return;
          const r = await api('PUT', '/api/admin/settings', { smtp: { host: '' } }); toast(r.ok ? 'Removido' : r.data.message); view.replaceChildren(); settingsView();
        } }, 'Remover configuração') : ''));
    smtpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api('PUT', '/api/admin/settings', { smtp: { host: f.host.value, port: f.port.value, secure: f.secure.checked, user: f.user.value, pass: f.pass.value, from: f.from.value } });
      say(m1, r.ok ? 'Guardado. Envie um email de teste abaixo.' : r.data.message, r.ok);
      if (r.ok) f.pass.value = '';
    });

    const to = inp('email', me.email || '', { placeholder: 'para@email.pt' });
    const m2 = msgBox();
    const testBtn = el('button', { type: 'button', class: 'btn-sm' }, '✉ Enviar email de teste');
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      const r = await api('POST', '/api/admin/settings/test-email', { to: to.value });
      testBtn.disabled = false;
      say(m2, r.ok ? `✔ Enviado para ${r.data.to}. Verifique a caixa de entrada (e o spam).` : r.data.message, r.ok);
    });
    const testCard = el('section', { class: 'panel' }, el('h3', {}, 'Testar envio'), el('div', { class: 'cols' }, field('Enviar para', to)), m2, el('div', { class: 'actions left' }, testBtn));

    const ret = inp('number', data.retentionDays, { min: '1', max: '365' });
    const pub = inp('text', data.publicUrl, { placeholder: data.envPublicUrl || 'ex.: http://192.168.0.47:8090' });
    const m3 = msgBox();
    const genForm = el('form', { class: 'panel', novalidate: '' },
      el('h3', {}, 'Definições gerais'),
      el('div', { class: 'cols' },
        field('Guardar registos durante (dias)', ret, 'Os registos mais antigos são apagados automaticamente, dia a dia.'),
        data.baseDomain ? field('Domínio base', inp('text', data.baseDomain, { disabled: '' }), 'Definido pela variável BASE_DOMAIN.')
          : field('Endereço público (para os emails)', pub, 'Usado nos links dos emails enquanto não houver domínio.')),
      m3, el('div', { class: 'actions left' }, el('button', { type: 'submit', class: 'btn-sm primary' }, 'Guardar')));
    genForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { retentionDays: ret.value };
      if (!data.baseDomain) body.publicUrl = pub.value;
      const r = await api('PUT', '/api/admin/settings', body);
      say(m3, r.ok ? 'Guardado.' : r.data.message, r.ok);
    });
    view.append(smtpForm, testCard, genForm);
  }

  // ======================= A MINHA CONTA =======================
  function accountView() {
    const name = inp('text', me.fullName, { maxlength: '150' });
    const email = inp('email', me.email || '', { maxlength: '190' });
    const m = msgBox();
    const form = el('form', { class: 'panel', novalidate: '' }, el('h3', {}, 'A minha conta'),
      el('p', { class: 'sub' }, `Utilizador: ${me.username}`),
      el('div', { class: 'cols' }, field('Nome', name), field('Email', email, 'Usado para os emails de teste e recuperação.')), m,
      el('div', { class: 'actions left' }, el('button', { type: 'submit', class: 'btn-sm primary' }, 'Guardar'),
        el('a', { class: 'btn-sm', href: '/admin/alterar-password' }, 'Alterar password')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api('PUT', '/api/admin/me', { fullName: name.value, email: email.value });
      say(m, r.ok ? 'Guardado.' : r.data.message, r.ok);
      if (r.ok) { me = { ...me, fullName: name.value, email: email.value }; $('user-name').textContent = me.fullName; }
    });
    view.append(form,
      el('section', { class: 'panel' }, el('h3', {}, 'Segurança'),
        el('ul', { class: 'sub tips' },
          el('li', {}, 'O painel da plataforma nunca está disponível nos endereços das empresas.'),
          el('li', {}, 'Todas as suas acções ficam em Registos › Plataforma.'),
          el('li', {}, 'Recomendado antes de abrir a terceiros: HTTPS e autenticação de dois factores (Fase 4).'))));
  }

  void showMsg;
  route();
})();
