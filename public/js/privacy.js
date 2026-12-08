(function () {
  'use strict';
  UI.api('GET', '/api/privacy').then(function (p) {
    document.querySelectorAll('[data-field]').forEach(function (node) {
      var v = p[node.getAttribute('data-field')];
      if (v === undefined) return;
      node.textContent = String(v);
      if (node.hasAttribute('data-mailto')) node.setAttribute('href', 'mailto:' + v);
    });
  }).catch(function () {
    var main = document.getElementById('main');
    main.insertBefore(UI.alertBox('warning', 'Some details could not be loaded', UI.el('p', { text: 'Please refresh the page.' })), main.firstChild);
  });
})();
