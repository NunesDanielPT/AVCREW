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
        el('thead', {}, el('tr', {}, ...['Empresa', 'Código', 'NIF', 'Estado', 'Criada', ''].map((h) => el('th', {}, h)))), rows), empty));

    async function load() {
      const { ok, data } = await api('GET', '/api/admin/tenants');
      if (!ok) return;
      const list = data.tenants;
      stats.replaceChildren(
        el('div', { class: 'stat' }, el('span', {}, String(list.length)), el('small', {}, 'Empresas')),
        el('div', { class: 'stat' }, el('span', {}, String(list.filter((t) => t.status === 'active').length)), el('small', {}, 'Activas')),
        el('div', { class: 'stat' }, el('span', {}, String(list.filter((t) => t.status === 'suspended').length)), el('small', {}, 'Suspensas')));
      empty.hidden = list.length > 0;
      rows.replaceChildren(...list.map((t) => el('tr', { class: 'clickable', onclick: () => { location.hash = `#/empresas/${t.id}`; } },
        el('td', {}, el('strong', {}, t.name), t.contact_email ? el('div', { class: 'sub' }, t.contact_email) : ''),
        el('td', { class: 'mono' }, t.slug),
        el('td', {}, t.nif || '—'),
        el('td', {}, el('span', { class: 'pill ' + t.status }, STATUS[t.status] || t.status)),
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
        el('a', { class: 'btn-xs', href: `#/registos?empresa=${t.id}` }, 'Ver registos')));
    view.append(head);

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
        el('label', { class: 'check' }, uf.send, ' Enviar os dados de acesso por email', o.data.smtpEnabled ? '' : el('small', { class: 'hint' }, ' (configure o email em Email & definições)')),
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
      info.textContent = `Os registos são guardados durante ${data.retentionDays} dia${data.retentionDays === 1 ? '' : 's'}; os mais antigos são apagados automaticamente, dia a dia. Pode mudar em “Email & definições”.`;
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
