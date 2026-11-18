'use strict';
(async () => {
  const form = document.getElementById('pw-form');
  const msg = document.getElementById('msg');
  const home = AV.isAdminArea ? '/admin' : '/app';
  document.getElementById('logout').addEventListener('click', AV.logout);

  const me = await AV.api('GET', AV.apiBase + '/me');
  if (me.ok) document.getElementById('pw-user').value = me.data.username || '';
  if (me.ok && me.data.mustChangePassword) {
    document.getElementById('intro').textContent =
      'Por segurança, defina uma nova password antes de continuar.';
  }

  // Passo 2: código de confirmação enviado por email
  function askCode(email) {
    form.hidden = true;
    const box = AV.el('form', { class: 'code-step', novalidate: '' },
      AV.el('p', {}, `Enviámos um código de 6 dígitos para ${email}. Introduza-o para confirmar a nova password.`),
      AV.el('label', { for: 'code' }, 'Código'),
      AV.el('input', { id: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', pattern: '[0-9]*', required: '' }),
      AV.el('div', { id: 'msg2', class: 'msg', role: 'alert', hidden: '' }),
      AV.el('button', { type: 'submit' }, 'Confirmar'),
      AV.el('button', { type: 'button', class: 'link', id: 'back' }, 'Voltar'));
    form.after(box);
    const code = box.querySelector('#code'); const msg2 = box.querySelector('#msg2');
    code.focus();
    box.querySelector('#back').addEventListener('click', () => { box.remove(); form.hidden = false; });
    box.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const r = await AV.api('POST', AV.apiBase + '/auth/change-password/confirm', { code: code.value });
      if (r.ok) { AV.showMsg(msg2, 'Password alterada com sucesso.', 'success'); setTimeout(() => { location.href = home; }, 900); return; }
      AV.showMsg(msg2, r.data.message || 'Código inválido.');
      if (r.data.error === 'CODE_EXPIRED') setTimeout(() => { box.remove(); form.hidden = false; }, 1500);
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById('current').value;
    const newPassword = document.getElementById('new').value;
    const confirm = document.getElementById('confirm').value;
    if (newPassword !== confirm) return AV.showMsg(msg, 'As passwords novas não coincidem.');

    const { ok, data } = await AV.api('POST', AV.apiBase + '/auth/change-password', { currentPassword, newPassword });
    if (ok && data.needCode) return askCode(data.email);
    if (ok) {
      AV.showMsg(msg, 'Password alterada com sucesso.', 'success');
      setTimeout(() => { location.href = home; }, 900);
    } else {
      AV.showMsg(msg, data.message || 'Não foi possível alterar a password.');
    }
  });
})();
