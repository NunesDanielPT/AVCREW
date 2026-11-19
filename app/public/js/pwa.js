'use strict';
// AVCREW — instalar como aplicação no telemóvel (Android / iPhone) e no computador
(function () {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}); });
  }
  let deferred = null;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; document.dispatchEvent(new Event('av-installable')); });
  const keyBytes = (b64) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && location.protocol === 'https:';
  // Porque não dá para activar (para mostrar a mensagem certa)
  function pushBlocker() {
    if (location.protocol !== 'https:' && location.hostname !== 'localhost') return 'https';
    if (isIOS() && !standalone()) return 'ios-install';
    if (!pushSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return null;
  }
  async function registration() { return navigator.serviceWorker.ready; }
  async function currentSub() { if (!pushSupported()) return null; const reg = await registration(); return reg.pushManager.getSubscription(); }
  async function sendSub(sub) { return AV.api('POST', '/api/push/subscribe', sub.toJSON()); }

  window.AV_PWA_PUSH = {
    blocker: pushBlocker,
    async status() {
      const b = pushBlocker();
      if (b) return { on: false, blocker: b };
      const sub = await currentSub();
      return { on: !!sub && Notification.permission === 'granted', blocker: null };
    },
    // Pede autorização e regista este dispositivo
    async enable() {
      try { return await this._enable(); } catch (e) {
        return { ok: false, message: `O telemóvel não conseguiu registar-se no serviço de notificações (${(e && e.message) || 'erro'}). Verifique a ligação e tente de novo.` };
      }
    },
    async _enable() {
      const b = pushBlocker(); if (b) return { ok: false, blocker: b };
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return { ok: false, blocker: 'denied' };
      const k = await AV.api('GET', '/api/push/key');
      if (!k.ok) return { ok: false, message: k.data.message };
      const reg = await registration();
      let sub = await reg.pushManager.getSubscription();
      // Se a chave do servidor mudou, volta a subscrever
      if (sub && sub.options && sub.options.applicationServerKey) {
        const cur = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        if (cur !== k.data.publicKey) { await sub.unsubscribe(); sub = null; }
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.data.publicKey) });
      const r = await sendSub(sub);
      return r.ok ? { ok: true } : { ok: false, message: r.data.message };
    },
    // Ao abrir a app: se já tinha autorizado, confirma o registo (troca de utilizador, chave nova…)
    async sync() {
      try { if (!pushBlocker() && Notification.permission === 'granted') await this.enable(); } catch { /* sem push */ }
    },
    // Ao sair da conta: este dispositivo deixa de receber avisos desta pessoa
    async forget() {
      try {
        const sub = await currentSub();
        if (sub) { await AV.api('DELETE', '/api/push/subscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
        const reg = await registration();
        (await reg.getNotifications()).forEach((n) => n.close());
      } catch { /* ignorar */ }
    },
    // Notificação local do ponto (actualizada pela própria app enquanto está aberta)
    async showClock(title, body, startedMs) {
      try {
        if (pushBlocker() || Notification.permission !== 'granted') return;
        const reg = await registration();
        await reg.showNotification(title, { body, tag: 'avcrew-clock', renotify: false, silent: true, requireInteraction: true, timestamp: startedMs || Date.now(),
          icon: '/static/img/icon-192.png', badge: '/static/img/badge-96.png', data: { link: '#/hoje' }, actions: [{ action: 'open', title: 'Abrir / terminar' }] });
      } catch { /* ignorar */ }
    },
    async clearClock() {
      try { const reg = await registration(); (await reg.getNotifications({ tag: 'avcrew-clock' })).forEach((n) => n.close()); } catch { /* ignorar */ }
    },
  };

  window.AV_PWA = {
    canInstall: () => !standalone() && (!!deferred || isIOS() || location.protocol !== 'https:'),
    installed: standalone,
    async install() {
      if (deferred) { deferred.prompt(); await deferred.userChoice; deferred = null; return 'prompt'; }
      if (location.protocol !== 'https:' && location.hostname !== 'localhost') return 'https';
      if (isIOS()) return 'ios';
      return 'menu';
    },
  };
})();
