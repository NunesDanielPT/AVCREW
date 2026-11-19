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
      if (v === undefined || v === null || v === false) continue; // atributo ausente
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

  // Ver um documento: abre uma cópia local (blob) num separador novo — funciona com o visualizador de PDF
  // do browser em computador e telemóvel; se o browser não conseguir mostrar, descarrega.
  async function viewFile(url, name) {
    const ua = navigator.userAgent || '';
    // Android: o Chrome do telemóvel não mostra PDFs dentro da app → abre o menu do sistema (abrir com / guardar)
    if (/Android/i.test(ua) && /\.pdf$/i.test(name || '')) return saveFile(url + (url.includes('?') ? '&' : '?') + 'download=1', name);
    // iPhone/iPad: o Safari mostra o documento directamente
    if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) { window.open(url, '_blank', 'noopener'); return true; }
    const w = window.open('', '_blank');
    try {
      const r = await fetch(url, { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`Erro ${r.status}`);
      const blob = await r.blob();
      const href = URL.createObjectURL(blob);
      if (w && !w.closed) { w.location.href = href; } else { location.href = href; }
      setTimeout(() => URL.revokeObjectURL(href), 10 * 60 * 1000);
      return true;
    } catch (e) {
      if (w && !w.closed) w.close();
      return saveFile(url, name);
    }
  }

  // ---------- Direcções GPS (Google Maps, Waze, Apple Maps ou outra app) ----------
  // place = { name, address, city, postal, gps } — gps pode ser "lat, long" ou um link do Google Maps / Waze / Apple
  function parseGps(gps) {
    const t = String(gps || '').trim();
    if (!t) return {};
    const nums = (a, b) => { const la = Number(a); const lo = Number(b); return Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la || lo) ? { lat: la, lng: lo } : null; };
    let m = t.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (m) return nums(m[1], m[2]) || {};
    let u; try { u = new URL(t); } catch { return {}; }
    if (u.protocol !== 'https:' || !/(^|\.)(google\.[a-z.]+|goo\.gl|waze\.com|apple\.com)$/i.test(u.hostname)) return {};
    m = t.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) || t.match(/[?&](?:q|ll|query|daddr|destination)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i) || t.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);
    return { ...(m ? nums(m[1], m[2]) : null), link: u.href };
  }
  const hasPlace = (p) => !!(p && (p.gps || p.address || p.name));
  function directions(p) {
    const g = parseGps(p.gps);
    const addr = [p.address, p.postal, p.city].filter(Boolean).join(', ') || p.name || '';
    const q = g.lat !== undefined ? `${g.lat},${g.lng}` : addr;
    const enc = encodeURIComponent(q);
    const ua = navigator.userAgent || '';
    const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /Android/i.test(ua);
    const opts = [
      ['🗺️', 'Google Maps', `https://www.google.com/maps/dir/?api=1&destination=${enc}`],
      ['🚙', 'Waze', g.lat !== undefined ? `https://waze.com/ul?ll=${enc}&navigate=yes` : `https://waze.com/ul?q=${enc}&navigate=yes`],
    ];
    if (ios) opts.push(['🍎', 'Apple Mapas', `https://maps.apple.com/?daddr=${enc}`]);
    if (android) opts.push(['📱', 'Outra app (escolher)', `geo:${g.lat !== undefined ? `${g.lat},${g.lng}` : '0,0'}?q=${g.lat !== undefined ? `${g.lat},${g.lng}(${encodeURIComponent(p.name || 'Destino')})` : enc}`]);
    if (g.link && g.lat === undefined) opts.unshift(['📍', 'Abrir o link guardado', g.link]);
    const scrim = el('div', { class: 'sheet-scrim' });
    const close = () => scrim.remove();
    scrim.addEventListener('click', (e) => { if (e.target === scrim) close(); });
    const copy = el('button', { type: 'button', class: 'sheet-opt', onclick: async () => {
      try { await navigator.clipboard.writeText(g.lat !== undefined ? `${g.lat}, ${g.lng}` : addr); copy.lastChild.textContent = 'Copiado ✔'; } catch { copy.lastChild.textContent = addr; }
    } }, el('span', { class: 'ic' }, '📋'), el('span', {}, 'Copiar morada / coordenadas'));
    scrim.append(el('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Obter direcções' },
      el('div', { class: 'sheet-h' }, el('strong', {}, 'Obter direcções'), el('div', { class: 'muted' }, [p.name, addr !== p.name ? addr : ''].filter(Boolean).join(' · '))),
      ...opts.map(([ic, label, href]) => el('a', { class: 'sheet-opt', href, target: href.startsWith('geo:') ? '_self' : '_blank', rel: 'noopener', onclick: () => setTimeout(close, 300) }, el('span', { class: 'ic' }, ic), el('span', {}, label))),
      copy,
      el('button', { type: 'button', class: 'ghost sheet-cancel', onclick: close }, 'Cancelar')));
    document.body.append(scrim);
  }
  const directionsBtn = (p, cls) => (hasPlace(p) ? el('button', { type: 'button', class: cls || 'btn sm', onclick: (e) => { e.preventDefault(); e.stopPropagation(); directions(p); } }, '🧭 Obter direcções') : '');

  // Fotografia pequena antes do nome (iniciais quando não há foto ou a foto falha)
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('') || '?';
  function avatar(personId, name, photoV, cls) {
    const c = 'avatar ' + (cls || 'sm');
    if (!personId || !photoV) return el('span', { class: c, 'aria-hidden': 'true' }, initials(name));
    const img = el('img', { class: c + ' ph', alt: '', loading: 'lazy', src: `/api/photos/${encodeURIComponent(personId)}?v=${encodeURIComponent(photoV)}` });
    img.addEventListener('error', () => img.replaceWith(el('span', { class: c, 'aria-hidden': 'true' }, initials(name))));
    return img;
  }
  // Destaque do tipo de pessoa (freelancer / prestador); funcionário não leva etiqueta
  const TYPE_LBL = { freelancer: 'Freelancer', prestador: 'Prestador' };
  const typeTag = (type) => (TYPE_LBL[type] ? el('span', { class: 'pill type-' + type, title: TYPE_LBL[type] }, TYPE_LBL[type]) : '');
  // Nome com foto + etiqueta do tipo
  const personName = (p) => el('span', { class: 'pname' }, avatar(p.id, p.name, p.photo_v, p.cls), el('span', { class: 'pname-t' }, p.name), p.type ? typeTag(p.type) : '');

  return { api, showMsg, el, logout, apiBase, isAdminArea, upload, download, saveFile, viewFile, fmtSize, avatar, typeTag, personName, initials, directions, directionsBtn, parseGps };
})();
