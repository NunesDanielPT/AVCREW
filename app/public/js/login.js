'use strict';
(async () => {
  const form = document.getElementById('login-form');
  const msg = document.getElementById('msg');
  const btn = document.getElementById('submit');
  const companyWrap = document.getElementById('company-wrap');
  const company = document.getElementById('company');

  // Lembra o último código de empresa usado neste browser (não é dado sensível)
  try { company.value = localStorage.getItem('avcrew_company') || ''; } catch { /* ignorar */ }

  let hostHasTenant = false;
  try {
    const { data } = await AV.api('GET', '/api/auth/context');
    hostHasTenant = !!data.hostHasTenant;
    if (data.tenant) {
      document.getElementById('subtitle').textContent = 'Área de Cliente · ' + data.tenant.name;
      if (data.tenant.logo) {
        const img = document.createElement('img');
        img.src = data.tenant.logo; img.alt = data.tenant.name; img.className = 'login-logo';
        document.querySelector('.brand').replaceChildren(img);
      }
      document.getElementById('back').hidden = true;
    }
  } catch { /* sem contexto: mostra campo da empresa */ }

  if (hostHasTenant) companyWrap.remove();
  (hostHasTenant || company.value ? form.username : company).focus();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    AV.showMsg(msg, '');
    const body = {
      username: form.username.value.trim(),
      password: form.password.value,
    };
    if (!hostHasTenant) {
      body.company = company.value.trim().toLowerCase();
      if (!body.company) return AV.showMsg(msg, 'Indique o código da empresa.');
    }
    if (!body.username || !body.password) return AV.showMsg(msg, 'Preencha utilizador e password.');

    btn.disabled = true;
    btn.textContent = 'A entrar...';
    try {
      const { ok, data } = await AV.api('POST', '/api/auth/login', body);
      if (ok) {
        if (body.company) { try { localStorage.setItem('avcrew_company', body.company); } catch { /* ignorar */ } }
        // Pede ao browser para guardar a password (Chrome/Android/Edge; os outros usam a detecção normal do formulário)
        if (window.PasswordCredential && window.isSecureContext && !data.mustChangePassword) {
          try {
            const cred = new window.PasswordCredential({ id: body.username, password: body.password, name: body.username });
            await Promise.race([navigator.credentials.store(cred), new Promise((r) => setTimeout(r, 2500))]);
          } catch { /* o utilizador pode recusar */ }
        }
        location.href = data.mustChangePassword ? '/alterar-password' : '/app';
        return;
      }
      form.password.value = '';
      AV.showMsg(msg, data.message || 'Não foi possível entrar.');
    } catch {
      AV.showMsg(msg, 'Erro de ligação. Tente novamente.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  });
})();
