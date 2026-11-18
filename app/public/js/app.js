'use strict';
(async () => {
  document.getElementById('logout').addEventListener('click', AV.logout);

  const { ok, data } = await AV.api('GET', '/api/me');
  if (!ok) return;
  if (data.mustChangePassword) { location.href = '/alterar-password'; return; }

  document.getElementById('company-name').textContent = data.company.name;
  document.getElementById('user-name').textContent = data.fullName;
  document.getElementById('user-role').textContent = data.role.name;
  document.getElementById('first-name').textContent = data.fullName.split(' ')[0];

  // Esconde itens do menu sem nível suficiente (a verificação real é sempre no servidor)
  document.querySelectorAll('[data-min-level]').forEach((el) => {
    if (data.role.level < Number(el.dataset.minLevel)) el.remove();
  });
})();
