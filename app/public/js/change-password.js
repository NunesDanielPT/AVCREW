'use strict';
(async () => {
  const form = document.getElementById('pw-form');
  const msg = document.getElementById('msg');
  document.getElementById('logout').addEventListener('click', AV.logout);

  const me = await AV.api('GET', '/api/me');
  if (me.ok && me.data.mustChangePassword) {
    document.getElementById('intro').textContent =
      'Por segurança, defina uma nova password antes de continuar.';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById('current').value;
    const newPassword = document.getElementById('new').value;
    const confirm = document.getElementById('confirm').value;
    if (newPassword !== confirm) return AV.showMsg(msg, 'As passwords novas não coincidem.');

    const { ok, data } = await AV.api('POST', '/api/auth/change-password', { currentPassword, newPassword });
    if (ok) {
      AV.showMsg(msg, 'Password alterada com sucesso.', 'success');
      setTimeout(() => { location.href = '/app'; }, 900);
    } else {
      AV.showMsg(msg, data.message || 'Não foi possível alterar a password.');
    }
  });
})();
