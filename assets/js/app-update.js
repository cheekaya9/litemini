/* تحديث التطبيق داخل APK: زر ⟳ بجوار الإشعارات مع عدّاد عند وجود نسخة جديدة،
   وتحديث تلقائي عند شاشة الدخول. يعمل فقط داخل تطبيق الأندرويد. */
(function () {
  if (!window.AndroidBridge) return;
  var base = location.href.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
  var baseline = null, pending = 0, btn = null, badge = null;

  function hash(t) { var h = 5381; for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return h + ':' + t.length; }
  function probe() {
    return fetch(base + 'index.html?_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (t) { return t ? hash(t) : null; })
      .catch(function () { return null; });
  }
  function onLoginScreen() {
    var o = document.getElementById('loginOverlay');
    return !!o && !o.classList.contains('hidden');
  }
  function apply() {
    try { if (window.AndroidBridge.refreshApp) { window.AndroidBridge.refreshApp(); return; } } catch (e) {}
    location.reload();
  }
  function render() {
    if (!badge) return;
    badge.textContent = pending; badge.style.display = pending ? '' : 'none';
    if (btn) btn.title = pending ? 'يوجد تحديث جديد — اضغط للتحديث' : 'تحديث التطبيق';
  }
  function check() {
    probe().then(function (h) {
      if (!h) return;
      if (baseline === null) { baseline = h; return; }
      if (h !== baseline) { pending = 1; render(); if (onLoginScreen()) apply(); }
    });
  }
  function build() {
    if (btn) return;
    var bell = document.getElementById('notifBadge'), ref, host;
    if (bell) { ref = bell.closest('button'); host = ref && ref.parentNode; }
    else { ref = document.getElementById('themeToggleBtn'); host = ref; }
    if (!ref) return;
    btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'appUpdateBtn';
    btn.className = bell ? 'icon-btn notif-btn' : 'btn btn-light btn-sm rounded-circle shadow-sm flex-shrink-0 position-relative';
    btn.innerHTML = '<i class="fas fa-sync-alt"></i><span class="notif-badge" id="appUpdateBadge" style="display:none">0</span>';
    badge = btn.querySelector('span');
    if (!bell) { badge.className = 'position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger border border-light'; badge.style.fontSize = '.55rem'; }
    btn.onclick = apply;
    if (bell) host.parentNode.insertBefore(btn, host.nextSibling); else ref.parentNode.insertBefore(btn, ref);
    render();
  }
  function start() { build(); check(); setInterval(check, 180000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
