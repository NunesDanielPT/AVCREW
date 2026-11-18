// Aplica o tema guardado antes de a página desenhar (evita "piscar")
(function () {
  try {
    var t = localStorage.getItem('avcrew_theme');
    if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* ignorar */ }
})();
