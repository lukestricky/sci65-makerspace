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

// Photo lightbox: click or press Enter/Space on any photo frame with an image to view it full size.
(function () {
  var frames = Array.prototype.slice.call(document.querySelectorAll('.ph')).filter(function (f) {
    return f.querySelector('img');
  });
  if (!frames.length) return;

  var dlg = document.createElement('dialog');
  dlg.className = 'lightbox';
  dlg.innerHTML = '<img class="lightbox__img" alt=""><p class="lightbox__cap"></p>' +
    '<button type="button" class="lightbox__close" aria-label="Close">&times;</button>';
  document.body.appendChild(dlg);
  var big = dlg.querySelector('img');
  var cap = dlg.querySelector('p');
  var opener = null;

  function open(frame) {
    var img = frame.querySelector('img');
    opener = frame;
    big.src = img.getAttribute('data-full') || img.currentSrc || img.src;
    big.alt = img.alt;
    cap.textContent = img.alt;
    document.documentElement.classList.add('lightbox-open');
    dlg.showModal();
  }

  frames.forEach(function (f) {
    var alt = f.querySelector('img').alt;
    f.setAttribute('data-zoom', '');
    f.tabIndex = 0;
    f.setAttribute('role', 'button');
    f.setAttribute('aria-label', 'View full size: ' + alt);
    f.addEventListener('click', function () { open(f); });
    f.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(f); }
    });
  });

  dlg.addEventListener('click', function (e) {
    if (e.target !== big) dlg.close();
  });
  dlg.addEventListener('close', function () {
    document.documentElement.classList.remove('lightbox-open');
    if (opener) opener.focus();
  });
})();
