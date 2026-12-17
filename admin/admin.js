(function () {
  'use strict';

  var main = document.querySelector('main');
  var pageKey = document.body.getAttribute('data-admin-page') || '/index';
  if (!main) return;

  var INLINE = { A: 1, STRONG: 1, B: 1, EM: 1, I: 1, CODE: 1, BR: 1, SPAN: 1, SMALL: 1, SUB: 1, SUP: 1, MARK: 1 };
  var SKIP_EDIT = { BUTTON: 1, SCRIPT: 1, STYLE: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, INPUT: 1 };
  var ITEM_SELECTOR = 'li, .card, .printer-card, section[id], figure.ph, .ph';
  var MAX_UNDO = 50;
  var MAX_UPLOAD = 1.9 * 1024 * 1024;
  var MAX_EDGE = 2000;

  var root = document.documentElement;
  var editing = false;
  var dirty = false;
  var undoStack = [];
  var typingTimer = null;
  var email = '';
  var publicUrl = '';
  var hoverItem = null;
  var ui = {};

  /* ---------- helpers ---------- */

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    e.setAttribute('data-admin-ui', '');
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }

  function btn(text, onclick, cls) {
    return h('button', { type: 'button', class: 'admin-btn' + (cls ? ' ' + cls : ''), text: text, onclick: onclick });
  }

  function inUI(node) {
    return !!(node && node.closest && node.closest('[data-admin-ui]'));
  }

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    opts.headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
        return data;
      });
    });
  }

  function jsonOpts(method, body) {
    return { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  }

  function setStatus(text, isError) {
    ui.status.textContent = text;
    ui.status.classList.toggle('is-error', !!isError);
  }

  function updateButtons() {
    ui.save.disabled = !dirty;
    ui.undo.disabled = undoStack.length === 0;
    ui.link.disabled = !editing;
    ui.edit.textContent = editing ? 'Done editing' : 'Edit page';
    ui.edit.setAttribute('aria-pressed', editing ? 'true' : 'false');
  }

  function markDirty() {
    dirty = true;
    setStatus('Unsaved changes');
    updateButtons();
  }

  /* ---------- snapshots / undo ---------- */

  function cleanClone() {
    var c = main.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll('[data-admin-ui]'), function (n) { n.remove(); });
    return c;
  }

  function pushUndo() {
    undoStack.push(cleanClone().innerHTML);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    updateButtons();
  }

  function undo() {
    if (!undoStack.length) return;
    main.innerHTML = undoStack.pop();
    hideItemBar();
    closePop();
    if (editing) refresh();
    markDirty();
  }

  /* ---------- edit mode ---------- */

  function isEditableCandidate(el) {
    if (SKIP_EDIT[el.tagName] || el.closest('svg') || inUI(el)) return false;
    var hasText = false;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue.trim()) hasText = true;
    }
    if (!hasText) return false;
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
      if (!INLINE[c.tagName] && !c.hasAttribute('data-admin-ui')) return false;
    }
    return true;
  }

  function markEditables() {
    Array.prototype.forEach.call(main.querySelectorAll('*'), function (el) {
      if (el.parentElement && el.parentElement.closest('[contenteditable="true"]')) return;
      if (el.getAttribute('contenteditable') === 'true') return;
      if (isEditableCandidate(el)) {
        el.setAttribute('contenteditable', 'true');
        el.setAttribute('spellcheck', 'true');
      }
    });
  }

  function clearUI() {
    Array.prototype.forEach.call(main.querySelectorAll('[data-admin-ui]'), function (n) { n.remove(); });
  }

  function addTabLabels() {
    Array.prototype.forEach.call(main.querySelectorAll('[role="tabpanel"]'), function (p) {
      var tab = document.getElementById(p.getAttribute('aria-labelledby') || '');
      p.insertBefore(h('div', { class: 'admin-tab-label', text: 'Tab: ' + (tab ? tab.textContent.trim() : p.id) }), p.firstChild);
    });
  }

  function addPhotoBars() {
    Array.prototype.forEach.call(main.querySelectorAll('.ph'), function (frame) {
      var img = frame.querySelector('img');
      var bar = h('div', { class: 'admin-ph-bar' });
      bar.appendChild(btn(img ? 'Replace photo' : 'Add photo', function () { pickPhoto(frame); }));
      if (img) {
        bar.appendChild(btn('Alt text', function (e) { editAlt(frame, e.currentTarget); }));
        bar.appendChild(btn('Remove photo', function () {
          pushUndo();
          frame.querySelector('img').remove();
          ['data-zoom', 'tabindex', 'role', 'aria-label'].forEach(function (a) { frame.removeAttribute(a); });
          refresh();
          markDirty();
        }));
      }
      frame.appendChild(bar);
    });
  }

  function refresh() {
    clearUI();
    markEditables();
    addPhotoBars();
    addTabLabels();
  }

  function enterEdit() {
    editing = true;
    root.classList.add('admin-editing');
    Array.prototype.forEach.call(main.querySelectorAll('details.step-toggle'), function (d) { d.open = true; });
    refresh();
    updateButtons();
  }

  function leaveEdit() {
    editing = false;
    root.classList.remove('admin-editing');
    clearUI();
    Array.prototype.forEach.call(main.querySelectorAll('[contenteditable]'), function (n) {
      n.removeAttribute('contenteditable');
      n.removeAttribute('spellcheck');
    });
    Array.prototype.forEach.call(main.querySelectorAll('details.step-toggle'), function (d) { d.open = false; });
    hideItemBar();
    closePop();
    updateButtons();
  }

  /* ---------- editing event handlers ---------- */

  function editableOf(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    return el && el.closest && main.contains(el) ? el.closest('[contenteditable="true"]') : null;
  }

  document.addEventListener('beforeinput', function (e) {
    if (!editing || !editableOf(e.target)) return;
    if (!typingTimer) pushUndo();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(function () { typingTimer = null; }, 1000);
  });

  main.addEventListener('input', function () {
    if (editing) markDirty();
  });

  document.addEventListener('paste', function (e) {
    if (!editing || !editableOf(e.target)) return;
    e.preventDefault();
    var text = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, text);
  });

  document.addEventListener('keydown', function (e) {
    if (!editing || !editableOf(e.target)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) document.execCommand('insertLineBreak');
    }
  });

  document.addEventListener('keyup', function (e) {
    if (editing && e.key === ' ' && e.target.closest && e.target.closest('summary') && main.contains(e.target)) e.preventDefault();
  }, true);

  document.addEventListener('click', function (e) {
    if (!editing || !e.target.closest) return;
    var t = e.target;
    if (inUI(t)) return;
    if (t.closest('.ph') && main.contains(t)) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (t.closest('summary') && main.contains(t)) e.preventDefault();
    var a = t.closest('a');
    if (a && main.contains(a)) {
      e.preventDefault();
      showLinkPop(a);
    }
  }, true);

  document.addEventListener('keydown', function (e) {
    if (editing && (e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('ph') && main.contains(e.target)) {
      e.stopPropagation();
    }
  }, true);

  window.addEventListener('beforeunload', function (e) {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  /* ---------- popover ---------- */

  var pop = null;
  var popCleanup = null;

  function closePop() {
    if (pop) pop.remove();
    pop = null;
    if (popCleanup) popCleanup();
    popCleanup = null;
  }

  function showPop(anchor, label, value, buttons) {
    closePop();
    var input = h('input', { type: 'text', class: 'admin-input', value: value || '', 'aria-label': label });
    var row = h('div', { class: 'admin-pop__row' });
    buttons.forEach(function (b) {
      row.appendChild(btn(b.text, function () { b.fn(input.value.trim()); }, b.primary ? 'admin-btn--gold' : ''));
    });
    pop = h('div', { class: 'admin-pop', role: 'dialog', 'aria-label': label }, [
      h('label', { class: 'admin-pop__label', text: label }), input, row,
    ]);
    document.body.appendChild(pop);
    var r = anchor.getBoundingClientRect();
    var left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8));
    var top = r.bottom + 8;
    if (top + pop.offsetHeight > window.innerHeight - 70) top = Math.max(8, r.top - pop.offsetHeight - 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    input.focus();
    input.select();

    var onKey = function (e) {
      if (e.key === 'Escape') closePop();
      else if (e.key === 'Enter' && e.target === input) {
        e.preventDefault();
        var primary = buttons.filter(function (b) { return b.primary; })[0];
        if (primary) primary.fn(input.value.trim());
      }
    };
    var onDown = function (e) {
      if (pop && !pop.contains(e.target)) closePop();
    };
    pop.addEventListener('keydown', onKey);
    setTimeout(function () { document.addEventListener('mousedown', onDown, true); }, 0);
    popCleanup = function () { document.removeEventListener('mousedown', onDown, true); };
  }

  function showLinkPop(a) {
    showPop(a, 'Link URL', a.getAttribute('href') || '', [
      { text: 'Apply', primary: true, fn: function (v) {
        pushUndo();
        a.setAttribute('href', v);
        closePop();
        markDirty();
      } },
      { text: 'Remove link', fn: function () {
        pushUndo();
        var parent = a.parentNode;
        while (a.firstChild) parent.insertBefore(a.firstChild, a);
        a.remove();
        closePop();
        refresh();
        markDirty();
      } },
      { text: 'Close', fn: closePop },
    ]);
  }

  function linkSelection() {
    var sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !editableOf(sel.anchorNode) || !editableOf(sel.focusNode)) {
      setStatus('Select some text inside an editable area first', true);
      return;
    }
    var range = sel.getRangeAt(0).cloneRange();
    showPop(ui.link, 'Link URL', 'https://', [
      { text: 'Apply', primary: true, fn: function (v) {
        if (!v) return;
        pushUndo();
        var a = document.createElement('a');
        a.className = 'link';
        a.setAttribute('href', v);
        a.appendChild(range.extractContents());
        range.insertNode(a);
        closePop();
        refresh();
        markDirty();
      } },
      { text: 'Close', fn: closePop },
    ]);
  }

  /* ---------- repeating items ---------- */

  function sameKind(a, b) {
    return a.tagName === b.tagName && a.classList[0] === b.classList[0];
  }

  function isItem(el) {
    if (!el.matches(ITEM_SELECTOR) || !el.parentElement) return false;
    return Array.prototype.some.call(el.parentElement.children, function (s) {
      return s !== el && !s.hasAttribute('data-admin-ui') && sameKind(s, el);
    });
  }

  function findItem(node) {
    for (var n = node; n && n !== main; n = n.parentElement) {
      if (n.nodeType === 1 && isItem(n)) return n;
    }
    return null;
  }

  function sibling(item, dir) {
    var s = dir < 0 ? item.previousElementSibling : item.nextElementSibling;
    while (s && (s.hasAttribute('data-admin-ui') || !sameKind(s, item))) {
      s = dir < 0 ? s.previousElementSibling : s.nextElementSibling;
    }
    return s;
  }

  function hideItemBar() {
    hoverItem = null;
    ui.itemBar.hidden = true;
    ui.itemOutline.hidden = true;
  }

  function placeItemBar() {
    if (!hoverItem || !hoverItem.isConnected) return hideItemBar();
    var r = hoverItem.getBoundingClientRect();
    ui.itemOutline.hidden = false;
    ui.itemOutline.style.cssText = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
    ui.itemBar.hidden = false;
    var w = ui.itemBar.offsetWidth;
    var left = Math.max(4, Math.min(r.right - w - 4, window.innerWidth - w - 4));
    var top = Math.max(4, r.top + 4);
    ui.itemBar.style.left = left + 'px';
    ui.itemBar.style.top = top + 'px';
  }

  function trackItem(e) {
    if (!editing || inUI(e.target)) return;
    if (!main.contains(e.target)) return hideItemBar();
    var item = findItem(e.target);
    if (item === hoverItem) return;
    hoverItem = item;
    placeItemBar();
  }
  document.addEventListener('mouseover', trackItem);
  document.addEventListener('focusin', trackItem);
  document.addEventListener('pointerdown', trackItem);
  window.addEventListener('scroll', function () { if (hoverItem) placeItemBar(); }, { passive: true });
  window.addEventListener('resize', function () { if (hoverItem) placeItemBar(); });

  function itemAction(kind) {
    var item = hoverItem;
    if (!item) return;
    pushUndo();
    if (kind === 'up') {
      var p = sibling(item, -1);
      if (p) p.before(item);
    } else if (kind === 'down') {
      var n = sibling(item, 1);
      if (n) n.after(item);
    } else if (kind === 'dup') {
      var c = item.cloneNode(true);
      c.removeAttribute('id');
      Array.prototype.forEach.call(c.querySelectorAll('[id]'), function (x) { x.removeAttribute('id'); });
      Array.prototype.forEach.call(c.querySelectorAll('[data-admin-ui]'), function (x) { x.remove(); });
      item.after(c);
    } else if (kind === 'del') {
      item.remove();
      hideItemBar();
    }
    refresh();
    markDirty();
    placeItemBar();
  }

  /* ---------- photos ---------- */

  var fileInput = null;

  function pickPhoto(frame) {
    if (!fileInput) {
      fileInput = h('input', { type: 'file', accept: 'image/*', class: 'admin-hidden' });
      document.body.appendChild(fileInput);
    }
    fileInput.value = '';
    fileInput.onchange = function () {
      var f = fileInput.files && fileInput.files[0];
      if (f) uploadPhoto(frame, f);
    };
    fileInput.click();
  }

  function toBlob(canvas, q) {
    return new Promise(function (res) { canvas.toBlob(res, 'image/jpeg', q); });
  }

  function prepareImage(file) {
    if (file.type === 'image/gif' && file.size <= MAX_UPLOAD) return Promise.resolve(file);
    return createImageBitmap(file).then(function (bmp) {
      var scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
      var attempt = function (s, q) {
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bmp.width * s));
        canvas.height = Math.max(1, Math.round(bmp.height * s));
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        return toBlob(canvas, q).then(function (blob) {
          if (blob && blob.size <= MAX_UPLOAD) return blob;
          if (q > 0.6) return attempt(s, q - 0.15);
          if (s > 0.2) return attempt(s * 0.75, 0.7);
          throw new Error('Image is too large');
        });
      };
      return attempt(scale, 0.85);
    });
  }

  function uploadPhoto(frame, file) {
    setStatus('Uploading…');
    prepareImage(file)
      .then(function (blob) {
        return api('/api/media', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
      })
      .then(function (data) {
        pushUndo();
        var img = frame.querySelector('img');
        var label = frame.querySelector('span');
        if (!img) {
          img = document.createElement('img');
          img.alt = label ? label.textContent.trim() : '';
          frame.insertBefore(img, frame.firstChild);
        }
        img.removeAttribute('data-full');
        img.removeAttribute('srcset');
        img.src = data.url;
        refresh();
        markDirty();
      })
      .catch(function (err) { setStatus(err.message || 'Upload failed', true); });
  }

  function editAlt(frame, anchor) {
    var img = frame.querySelector('img');
    var label = frame.querySelector('span');
    showPop(anchor, 'Alt text', img.alt || (label ? label.textContent.trim() : ''), [
      { text: 'Apply', primary: true, fn: function (v) {
        pushUndo();
        img.alt = v;
        closePop();
        markDirty();
      } },
      { text: 'Close', fn: closePop },
    ]);
  }

  /* ---------- save / history / reset ---------- */

  function buildCleanHtml() {
    var c = cleanClone();
    Array.prototype.forEach.call(c.querySelectorAll('*'), function (el) {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      Array.prototype.slice.call(el.attributes).forEach(function (a) {
        if (a.name.indexOf('data-admin-') === 0) el.removeAttribute(a.name);
      });
    });
    Array.prototype.forEach.call(c.querySelectorAll('details.step-toggle'), function (d) { d.removeAttribute('open'); });

    Array.prototype.forEach.call(c.querySelectorAll('.ph'), function (f) {
      if (f.getAttribute('role') === 'button') f.removeAttribute('role');
      f.removeAttribute('data-zoom');
      f.removeAttribute('tabindex');
      var label = f.getAttribute('aria-label');
      if (label && label.indexOf('View full size') === 0) f.removeAttribute('aria-label');
    });

    var tabs = c.querySelectorAll('[role="tab"]');
    Array.prototype.forEach.call(tabs, function (t, i) {
      t.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      if (i === 0) t.removeAttribute('tabindex');
      else t.setAttribute('tabindex', '-1');
      var panel = c.querySelector('#' + CSS.escape(t.getAttribute('aria-controls') || '_'));
      if (panel) {
        if (i === 0) panel.removeAttribute('hidden');
        else panel.setAttribute('hidden', '');
      }
    });

    var all = c.querySelector('.btn-toggle-all');
    if (all) {
      all.textContent = 'Expand all';
      all.setAttribute('aria-pressed', 'false');
    }
    return c.innerHTML;
  }

  function save() {
    if (!dirty) return;
    setStatus('Saving…');
    ui.save.disabled = true;
    api('/api/page?path=' + encodeURIComponent(pageKey), jsonOpts('PUT', { html: buildCleanHtml() }))
      .then(function () {
        dirty = false;
        setStatus('Saved');
        updateButtons();
      })
      .catch(function (err) {
        setStatus(err.message, true);
        updateButtons();
      });
  }

  function reload() {
    dirty = false;
    var u = new URL(location.href);
    u.searchParams.delete('edit');
    location.href = u.toString();
  }

  function showHistory() {
    var dlg = h('dialog', { class: 'admin-dialog' });
    var list = h('div', { class: 'admin-dialog__list', text: 'Loading…' });
    dlg.appendChild(h('h2', { text: 'Page history' }));
    dlg.appendChild(list);
    dlg.appendChild(h('div', { class: 'admin-dialog__foot' }, [btn('Close', function () { dlg.close(); })]));
    dlg.addEventListener('close', function () { dlg.remove(); });
    document.body.appendChild(dlg);
    dlg.showModal();
    api('/api/page/versions?path=' + encodeURIComponent(pageKey))
      .then(function (rows) {
        list.textContent = '';
        if (!rows.length) list.textContent = 'No saved versions yet.';
        rows.forEach(function (r) {
          var when = new Date(r.saved_at).toLocaleString();
          list.appendChild(h('div', { class: 'admin-dialog__row' }, [
            h('span', { text: when + ' · ' + r.saved_by }),
            btn('Restore', function () {
              if (!confirm('Restore the version from ' + when + '? Your current saved page stays in History.')) return;
              api('/api/page/restore', jsonOpts('POST', { path: pageKey, id: r.id }))
                .then(reload)
                .catch(function (err) { setStatus(err.message, true); dlg.close(); });
            }),
          ]));
        });
      })
      .catch(function (err) { list.textContent = err.message; });
  }

  function resetPage() {
    if (!confirm('Reset this page to the original built-in content? Your saved edits stay in History.')) return;
    api('/api/page?path=' + encodeURIComponent(pageKey), { method: 'DELETE' })
      .then(reload)
      .catch(function (err) { setStatus(err.message, true); });
  }

  /* ---------- toolbar ---------- */

  function buildUI() {
    ui.edit = btn('Edit page', function () { editing ? leaveEdit() : enterEdit(); }, 'admin-btn--gold');
    ui.save = btn('Save', save);
    ui.undo = btn('Undo', undo);
    ui.link = btn('Link', linkSelection);
    ui.link.addEventListener('mousedown', function (e) { e.preventDefault(); });
    ui.history = btn('History', showHistory);
    ui.reset = btn('Reset page', resetPage);
    ui.view = h('a', { class: 'admin-btn', hidden: '', target: '_blank', rel: 'noopener', text: 'View live site' });
    ui.who = h('span', { class: 'admin-bar__who', text: 'Admin' });
    ui.status = h('span', { class: 'admin-bar__status', role: 'status', 'aria-live': 'polite' });

    ui.bar = h('div', { class: 'admin-bar', role: 'toolbar', 'aria-label': 'Admin editor' }, [
      ui.who, ui.edit, ui.save, ui.undo, ui.link, ui.history, ui.reset, ui.view, ui.status,
    ]);
    ui.itemBar = h('div', { class: 'admin-itembar', hidden: '', role: 'toolbar', 'aria-label': 'Item actions' }, [
      btn('↑', function () { itemAction('up'); }, 'admin-btn--sm'),
      btn('↓', function () { itemAction('down'); }, 'admin-btn--sm'),
      btn('Duplicate', function () { itemAction('dup'); }, 'admin-btn--sm'),
      btn('Delete', function () { itemAction('del'); }, 'admin-btn--sm admin-btn--danger'),
    ]);
    ui.itemBar.children[0].setAttribute('aria-label', 'Move up');
    ui.itemBar.children[1].setAttribute('aria-label', 'Move down');
    ui.itemOutline = h('div', { class: 'admin-itemoutline', hidden: '' });
    document.body.appendChild(ui.itemOutline);
    document.body.appendChild(ui.itemBar);
    document.body.appendChild(ui.bar);

    var pad = function () { document.body.style.paddingBottom = ui.bar.offsetHeight + 'px'; };
    pad();
    if (window.ResizeObserver) new ResizeObserver(pad).observe(ui.bar);
    else window.addEventListener('resize', pad);
    updateButtons();
  }

  buildUI();

  api('/api/me')
    .then(function (me) {
      email = me.email;
      publicUrl = (me.publicUrl || '').replace(/\/+$/, '');
      ui.who.textContent = 'Admin · ' + email;
      if (publicUrl) {
        ui.view.href = publicUrl + (pageKey === '/index' ? '/' : pageKey);
        ui.view.hidden = false;
      }
    })
    .catch(function (err) { setStatus(err.message, true); });

  if (new URLSearchParams(location.search).get('edit') === '1') enterEdit();
})();
