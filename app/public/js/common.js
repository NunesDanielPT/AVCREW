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
    if (window.AV_PWA_PUSH && !isAdminArea) await window.AV_PWA_PUSH.forget();
    await api('POST', apiBase + '/auth/logout');
    location.href = loginPage;
  }

  // Envia um ficheiro (corpo binário) com o token CSRF; metadados na query
  async function upload(url, file, onProgress) {
    const token = await getCsrf();
    return new Promise((resolve) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('X-CSRF-Token', token);
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.withCredentials = true;
      if (onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      x.onload = () => {
        let data = {};
        try { data = JSON.parse(x.responseText); } catch { /* sem corpo */ }
        if (!(x.status >= 200 && x.status < 300) && !data.message) data.message = `Erro ${x.status} no carregamento.`;
        resolve({ ok: x.status >= 200 && x.status < 300, status: x.status, data });
      };
      x.onerror = () => resolve({ ok: false, status: 0, data: { message: 'Falha de ligação no carregamento.' } });
      x.send(file);
    });
  }
  // Pede um ficheiro gerado no servidor (ex.: Excel de uma tabela) e descarrega-o
  async function download(url, body, filename) {
    const token = await getCsrf();
    const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token }, body: JSON.stringify(body) });
    if (!r.ok) { let m = `Erro ${r.status}`; try { m = (await r.json()).message || m; } catch { /* sem corpo */ } return { ok: false, message: m }; }
    const blob = await r.blob();
    const a = el('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return { ok: true };
  }
  // Descarregar um ficheiro de forma fiável também no telemóvel:
  // telemóvel → menu de partilha do sistema (Guardar em Ficheiros, WhatsApp, email…); computador → download normal
  async function saveFile(url, name) {
    try {
      const r = await fetch(url, { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`Erro ${r.status}`);
      const blob = await r.blob();
      const touch = window.matchMedia('(pointer: coarse)').matches;
      if (touch && navigator.canShare && typeof File === 'function') {
        const file = new File([blob], name || 'documento', { type: blob.type || 'application/octet-stream' });
        if (navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e && e.name === 'AbortError') return true; }
        }
      }
      const a = el('a', { href: URL.createObjectURL(blob), download: name || 'documento' });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return true;
    } catch {
      window.location.href = url + (url.includes('?') ? '&' : '?') + 'download=1';
      return false;
    }
  }
  const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  return { api, showMsg, el, logout, apiBase, isAdminArea, upload, download, saveFile, fmtSize };
})();
