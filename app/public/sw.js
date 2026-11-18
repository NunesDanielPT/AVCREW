'use strict';
// AVCREW — service worker: guarda só ficheiros estáticos (nunca dados da API)
const VERSION = '__BUILD__';
const CACHE = `avcrew-static-${VERSION}`;
const OFFLINE = '/offline.html';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, '/static/img/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('avcrew-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return; // dados: sempre da rede
  if (req.mode === 'navigate') {
    // Páginas: sempre da rede (sessão/segurança); sem rede mostra aviso
    e.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (url.pathname.startsWith('/static/')) {
    // Estáticos versionados (?v=): cache primeiro, actualiza em fundo
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});

// ---------- Notificações no telemóvel (Web Push) ----------
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'AVCREW', body: e.data ? e.data.text() : '' }; }
  const base = { icon: '/static/img/icon-192.png', badge: '/static/img/badge-96.png', lang: 'pt-PT', data: { link: d.link || '#/hoje' } };
  let title; let opts;
  if (d.type === 'clock') {
    // Fica fixa enquanto o trabalho/condução está a decorrer; actualiza sem tocar
    title = d.title;
    opts = { ...base, body: d.body, tag: 'avcrew-clock', renotify: false, silent: true, requireInteraction: true,
      actions: [{ action: 'open', title: 'Abrir / terminar' }], timestamp: Date.now() };
  } else if (d.type === 'clock-stop') {
    title = '✔ Trabalho terminado';
    opts = { ...base, body: 'Bom descanso!', tag: 'avcrew-clock', renotify: false, silent: true };
  } else {
    title = d.title || 'AVCREW';
    opts = { ...base, body: d.body || '', tag: d.tag || undefined, renotify: !!d.tag, vibrate: [120, 60, 120] };
  }
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const link = (e.notification.data && e.notification.data.link) || '#/hoje';
  const target = new URL(`/app${link.startsWith('#') ? link : '#/hoje'}`, self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).pathname === '/app') { await c.focus(); c.navigate(target).catch(() => {}); return; }
    }
    await self.clients.openWindow(target);
  })());
});

// O browser mudou a subscrição (raro): pede à app para a registar de novo quando abrir
self.addEventListener('pushsubscriptionchange', () => {});
