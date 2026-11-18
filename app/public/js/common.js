'use strict';
// Utilitários partilhados. Nunca usar innerHTML com dados do servidor (evita XSS).
window.AV = (() => {
  let csrf = null;
  const isAdminArea = location.pathname.startsWith('/admin');
  const apiBase = isAdminArea ? '/api/admin' : '/api';
  const loginPage = isAdminArea ? '/admin/login' : '/login';

  async function getCsrf() {
    if (csrf) return csrf;
    const r = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
    csrf = (await r.json()).csrfToken;
    return csrf;
  }

  async function api(method, url, body) {
    const headers = { 'Accept': 'application/json' };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = await getCsrf();
    }
    const r = await fetch(url, {
      method, headers, credentials: 'same-origin',
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await r.json(); } catch { /* sem corpo */ }
    if (data.csrfToken) csrf = data.csrfToken;
    // Garante sempre uma mensagem útil (com o código do erro) quando o servidor não envia texto
    if (!r.ok && !data.message) data.message = `Erro ${r.status}${data.error ? ' · ' + data.error : ''}. Recarregue a página e tente de novo.`;
    if (r.status === 403 && data.error === 'CSRF_INVALID') csrf = null;
    if (r.status === 401 && !url.endsWith('/login')) { location.href = loginPage; }
    if (r.status === 403 && data.error === 'PASSWORD_CHANGE_REQUIRED') {
      location.href = isAdminArea ? '/admin/alterar-password' : '/alterar-password';
    }
    return { ok: r.ok, status: r.status, data };
  }

  function showMsg(el, text, kind = 'error') {
    el.textContent = text;
    el.className = 'msg ' + kind;
    el.hidden = !text;
  }

  // Cria um elemento com texto seguro: el('td', {class:'x'}, 'texto')
  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children) e.append(c instanceof Node ? c : document.createTextNode(String(c ?? '')));
    return e;
  }

  async function logout() {
    await api('POST', apiBase + '/auth/logout');
    location.href = loginPage;
  }

  return { api, showMsg, el, logout, apiBase, isAdminArea };
})();
