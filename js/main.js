// Guides page: switch between the tabbed how-to panels.
(function () {
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  if (!tabs.length) return;

  function select(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
  }

  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { select(tab); });
    tab.addEventListener('keydown', function (e) {
      var next;
      if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else return;
      e.preventDefault();
      select(next);
      next.focus();
    });
  });
})();

// Guide pages: collapsible steps, expand/collapse all, and opening a step from a link or hash.
(function () {
  var steps = Array.prototype.slice.call(document.querySelectorAll('details.step-toggle'));
  if (!steps.length) return;
  var btn = document.querySelector('.btn-toggle-all');

  function syncButton() {
    if (!btn) return;
    var all = steps.every(function (d) { return d.open; });
    btn.textContent = all ? 'Collapse all' : 'Expand all';
    btn.setAttribute('aria-pressed', all ? 'true' : 'false');
  }

  function openFor(id) {
    if (!id) return;
    var target = document.getElementById(id);
    if (!target) return;
    var d = target.matches('details.step-toggle') ? target : target.querySelector('details.step-toggle');
    if (d && !d.open) d.open = true;
  }

  if (btn) {
    btn.addEventListener('click', function () {
      var open = !steps.every(function (d) { return d.open; });
      steps.forEach(function (d) { d.open = open; });
      syncButton();
    });
  }
  steps.forEach(function (d) { d.addEventListener('toggle', syncButton); });

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a && a.getAttribute('href').length > 1) openFor(a.getAttribute('href').slice(1));
  });
  window.addEventListener('hashchange', function () { openFor(location.hash.slice(1)); });

  openFor(decodeURIComponent(location.hash.slice(1)));
  syncButton();
  if (location.hash.length > 1) {
    var t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (t) t.scrollIntoView();
  }
})();
