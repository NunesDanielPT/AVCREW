'use strict';
// Utilitários partilhados. Nunca usar innerHTML com dados do servidor (evita XSS).
window.AV = (() => {
  let csrf = null;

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
    if (r.status === 401 && !url.endsWith('/login')) { location.href = '/login'; }
    return { ok: r.ok, status: r.status, data };
  }

  function showMsg(el, text, kind = 'error') {
    el.textContent = text;
    el.className = 'msg ' + kind;
    el.hidden = !text;
  }

  async function logout() {
    await api('POST', '/api/auth/logout');
    location.href = '/login';
  }

  return { api, showMsg, logout, setCsrf: (t) => { csrf = t; } };
})();
