'use strict';
(() => {
  const form = document.getElementById('login-form');
  const msg = document.getElementById('msg');
  const btn = document.getElementById('submit');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    AV.showMsg(msg, '');
    const username = form.username.value.trim();
    const password = form.password.value;
    if (!username || !password) return AV.showMsg(msg, 'Preencha utilizador e password.');

    btn.disabled = true;
    btn.textContent = 'A entrar...';
    try {
      const { ok, data } = await AV.api('POST', '/api/admin/auth/login', { username, password });
      if (ok) {
        location.href = data.mustChangePassword ? '/admin/alterar-password' : '/admin';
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
