'use strict';
// Site público: ano, ampliar imagens e entrar na demo com 1 clique
(() => {
  const $ = (id) => document.getElementById(id);
  const y = $('year'); if (y) y.textContent = String(new Date().getFullYear());

  // Ampliar capturas de ecrã
  const zoom = $('zoom');
  document.querySelectorAll('img[data-zoom]').forEach((img) => img.addEventListener('click', () => {
    zoom.querySelector('img').src = img.currentSrc || img.src;
    zoom.querySelector('img').alt = img.alt;
    zoom.hidden = false;
  }));
  zoom.addEventListener('click', () => { zoom.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') zoom.hidden = true; });

  // Demo pública
  const box = $('demo-roles'); const msg = $('demo-msg');
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  async function enter(role, btn) {
    msg.hidden = true;
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    btn.querySelector('em').textContent = 'A entrar…';
    try {
      const t = await (await fetch('/api/auth/csrf', { credentials: 'same-origin' })).json();
      const r = await fetch('/api/auth/demo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': t.csrfToken }, body: JSON.stringify({ role }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'Não foi possível entrar na demo.');
      location.href = '/app';
    } catch (e) {
      msg.textContent = e.message; msg.hidden = false;
      box.querySelectorAll('button').forEach((b) => { b.disabled = false; b.querySelector('em').textContent = 'Entrar ›'; });
    }
  }
  fetch('/api/auth/demo', { credentials: 'same-origin' }).then((r) => r.json()).then((d) => {
    box.replaceChildren();
    if (!d.enabled || !d.roles.length) {
      box.append(mk('div', 'demo-off', 'A demonstração não está disponível neste momento. Fale connosco para uma apresentação.'));
      return;
    }
    for (const r of d.roles) {
      const b = mk('button', 'demo-btn'); b.type = 'button';
      b.append(mk('b', '', `Entrar como ${r.label}`), mk('span', '', r.desc), mk('em', '', 'Entrar ›'));
      b.addEventListener('click', () => enter(r.key, b));
      box.append(b);
    }
  }).catch(() => { box.replaceChildren(mk('div', 'demo-off', 'A demonstração não está disponível neste momento.')); });
})();
