'use strict';
(async () => {
  const { el, api, showMsg } = AV;
  const $ = (id) => document.getElementById(id);
  $('logout').addEventListener('click', AV.logout);

  const me = await api('GET', '/api/admin/me');
  if (!me.ok) return;
  if (me.data.mustChangePassword) { location.href = '/admin/alterar-password'; return; }
  $('user-name').textContent = me.data.fullName;
  const baseDomain = me.data.baseDomain;

  const STATUS = { active: 'Activa', suspended: 'Suspensa', provisioning: 'A criar' };
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('pt-PT') : '—');
  const panels = ['new-form', 'created', 'del-form'];
  const showOnly = (id) => panels.forEach((p) => { $(p).hidden = p !== id; });

  // ---------- Lista ----------
  async function load() {
    const { ok, data } = await api('GET', '/api/admin/tenants');
    if (!ok) return;
    const rows = $('rows');
    rows.replaceChildren();
    const list = data.tenants;
    $('empty').hidden = list.length > 0;
    $('st-total').textContent = list.length;
    $('st-active').textContent = list.filter((t) => t.status === 'active').length;
    $('st-susp').textContent = list.filter((t) => t.status === 'suspended').length;

    for (const t of list) {
      const toggle = t.status === 'active'
        ? el('button', { class: 'btn-xs', onclick: () => setStatus(t, 'suspended') }, 'Suspender')
        : el('button', { class: 'btn-xs', onclick: () => setStatus(t, 'active') }, 'Reactivar');
      rows.append(el('tr', {},
        el('td', {}, el('strong', {}, t.name), t.contact_email ? el('div', { class: 'sub' }, t.contact_email) : ''),
        el('td', { class: 'mono' }, t.slug),
        el('td', {}, t.nif || '—'),
        el('td', { class: 'mono sub' }, t.db_name),
        el('td', {}, el('span', { class: 'pill ' + t.status }, STATUS[t.status] || t.status)),
        el('td', {}, fmtDate(t.created_at)),
        el('td', { class: 'row-actions' },
          toggle,
          el('button', { class: 'btn-xs', onclick: () => exportTenant(t) }, 'Exportar'),
          el('button', { class: 'btn-xs danger', onclick: () => askDelete(t) }, 'Apagar')),
      ));
    }
  }

  async function setStatus(t, status) {
    const verb = status === 'suspended' ? 'suspender' : 'reactivar';
    if (status === 'suspended' && !window.confirm(`Suspender "${t.name}"? Ninguém desta empresa conseguirá entrar até ser reactivada.`)) return;
    const { ok, data } = await api('POST', `/api/admin/tenants/${t.id}/status`, { status });
    if (!ok) alert(data.message || `Não foi possível ${verb}.`);
    load();
  }

  async function exportTenant(t) {
    const r = await fetch(`/api/admin/tenants/${t.id}/export`, { credentials: 'same-origin' });
    if (!r.ok) return alert('Não foi possível exportar.');
    const blob = await r.blob();
    const a = el('a', { href: URL.createObjectURL(blob), download: `avcrew_${t.slug}_${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------- Criar ----------
  const slugify = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  let slugTouched = false;
  $('f-name').addEventListener('input', () => { if (!slugTouched) { $('f-slug').value = slugify($('f-name').value); hint(); } });
  $('f-slug').addEventListener('input', () => { slugTouched = true; hint(); });
  function hint() {
    const s = $('f-slug').value.trim();
    $('slug-hint').textContent = baseDomain && s
      ? `Endereço: https://${s}.${baseDomain}`
      : 'Letras minúsculas, números e hífens. Usado no login.';
  }

  $('btn-new').addEventListener('click', () => {
    $('new-form').reset(); slugTouched = false; hint(); showMsg($('new-msg'), '');
    showOnly('new-form'); $('f-name').focus();
  });
  $('btn-cancel').addEventListener('click', () => showOnly(null));

  $('new-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-create');
    btn.disabled = true; btn.textContent = 'A criar base de dados...';
    showMsg($('new-msg'), '');
    try {
      const { ok, data } = await api('POST', '/api/admin/tenants', {
        name: $('f-name').value, slug: $('f-slug').value, nif: $('f-nif').value, contactEmail: $('f-email').value,
        adminFullName: $('f-aname').value, adminUsername: $('f-auser').value, adminEmail: $('f-aemail').value,
      });
      if (!ok) return showMsg($('new-msg'), data.message || 'Não foi possível criar a empresa.');
      $('c-url').textContent = data.loginUrl || `${location.origin}/login`;
      $('c-slug').textContent = data.slug;
      $('c-user').textContent = data.admin.username;
      $('c-pass').textContent = data.admin.tempPassword;
      showOnly('created');
      load();
    } finally {
      btn.disabled = false; btn.textContent = 'Criar empresa';
    }
  });

  $('btn-copy').addEventListener('click', async () => {
    const txt = `AVCREW — acesso de administrador\nEndereço: ${$('c-url').textContent}\nCódigo da empresa: ${$('c-slug').textContent}\n` +
      `Utilizador: ${$('c-user').textContent}\nPassword temporária: ${$('c-pass').textContent}\n(Será pedida uma nova password no primeiro login.)`;
    try { await navigator.clipboard.writeText(txt); $('btn-copy').textContent = 'Copiado ✔'; } catch { alert(txt); }
  });
  $('btn-close-created').addEventListener('click', () => {
    $('c-pass').textContent = ''; $('btn-copy').textContent = 'Copiar dados'; showOnly(null);
  });

  // ---------- Apagar ----------
  let toDelete = null;
  function askDelete(t) {
    toDelete = t;
    $('d-name').textContent = t.name;
    $('d-slug').textContent = t.slug;
    $('del-form').reset();
    showMsg($('del-msg'), '');
    showOnly('del-form');
    $('del-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('d-confirm').focus();
  }
  $('btn-del-cancel').addEventListener('click', () => { toDelete = null; showOnly(null); });
  $('del-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!toDelete) return;
    const { ok, data } = await api('POST', `/api/admin/tenants/${toDelete.id}/delete`, {
      confirmSlug: $('d-confirm').value.trim(), password: $('d-pass').value,
    });
    if (!ok) return showMsg($('del-msg'), data.message || 'Não foi possível apagar.');
    toDelete = null; showOnly(null); load();
  });

  load();
})();
