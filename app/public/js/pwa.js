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
