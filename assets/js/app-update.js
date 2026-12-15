/* شريط التحديث داخل APK: يظهر ثابتاً أعلى الشاشة عند وجود تحديث.
   - أزرق: تحديث الصفحات (يُطبَّق بإعادة التحميل).
   - برتقالي: إصدار جديد من التطبيق نفسه (ينزَّل ويُثبَّت من داخل التطبيق).
   الضغط على الشريط يعرض قائمة «ما الجديد» (من changelog.json). يعمل داخل تطبيق الأندرويد فقط. */
(function () {
  if (!window.AndroidBridge) return;
  var base = location.href.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
  var baseline = null, webPending = false, apkInfo = null, bar = null, spacer = null, cl = null;

  function hash(t) { var h = 5381; for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return h + ':' + t.length; }
  function probe() {
    return fetch(base + 'index.html?_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (t) { return t ? hash(t) : null; })
      .catch(function () { return null; });
  }
  function loadLog() {
    return fetch(base + 'changelog.json?_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { cl = j; return j; }).catch(function () { return null; });
  }
  function onLoginScreen() { var o = document.getElementById('loginOverlay'); return !!o && !o.classList.contains('hidden'); }
  function applyWeb() {
    try { if (window.AndroidBridge.refreshApp) { window.AndroidBridge.refreshApp(); return; } } catch (e) {}
    location.reload();
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function ensureBar() {
    if (bar) return;
    bar = document.createElement('div'); bar.id = 'appUpdateBar';
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483000;display:none;align-items:center;gap:10px;padding:9px 14px;color:#fff;font-family:Cairo,Tahoma,sans-serif;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.3);direction:rtl';
    spacer = document.createElement('div'); spacer.id = 'appUpdateSpacer'; spacer.style.display = 'none';
    bar.onclick = openPanel;
    document.body.insertBefore(spacer, document.body.firstChild);
    document.body.appendChild(bar);
  }
  function render() {
    ensureBar();
    var native = !!apkInfo, show = native || webPending;
    if (!show) { bar.style.display = 'none'; spacer.style.display = 'none'; return; }
    bar.style.background = native ? 'linear-gradient(90deg,#ea580c,#c2410c)' : 'linear-gradient(90deg,#2563eb,#1d4ed8)';
    bar.innerHTML = '<span style="font-size:18px">' + (native ? '⬇️' : '🔄') + '</span>' +
      '<div style="line-height:1.3"><div style="font-weight:700;font-size:14px">' + (native ? 'إصدار جديد من التطبيق' : 'يوجد تحديث جديد') + '</div>' +
      '<div style="font-weight:500;font-size:12px;opacity:.9">' + (native ? 'اضغط لعرض التفاصيل والتثبيت' : 'اضغط لعرض ما تغيّر') + '</div></div>';
    bar.style.display = 'flex'; spacer.style.display = 'block';
    spacer.style.height = bar.offsetHeight + 'px';
  }
  function openPanel() {
    var native = !!apkInfo, sec = native ? (cl && cl.apk) : (cl && cl.web), items = (sec && sec.items) || [];
    var title = (sec && sec.title) || (native ? 'إصدار جديد من التطبيق' : 'ما الجديد؟');
    if (!window.Swal) { native ? install() : applyWeb(); return; }
    var html = '<div style="text-align:right">' + (items.length ? items.map(function (i) {
      return '<div style="display:flex;gap:8px;font-size:14px;padding:7px 0;border-bottom:1px solid rgba(148,163,184,.25)"><b style="color:#2563eb">•</b><span>' + esc(i) + '</span></div>';
    }).join('') : '<div style="font-size:14px;opacity:.8">تحسينات وإصلاحات.</div>') + '</div>';
    Swal.fire({
      title: title, html: html, showCancelButton: false, allowOutsideClick: true,
      confirmButtonText: native ? 'تنزيل وتثبيت' : 'تحديث الآن',
      confirmButtonColor: native ? '#16a34a' : '#2563eb'
    }).then(function (r) { if (r.isConfirmed) { native ? install() : applyWeb(); } });
  }
  function install() {
    try { window.AndroidBridge.installApk(apkInfo.url); } catch (e) {}
  }
  function check() {
    probe().then(function (h) {
      if (!h) return;
      if (baseline === null) { baseline = h; return; }
      if (h !== baseline) {
        webPending = true;
        loadLog().then(render);
        if (onLoginScreen()) applyWeb();
      }
    });
    if (typeof window.AndroidBridge.getVersionCode === 'function') {
      loadLog().then(function (j) {
        if (!j || !j.apk) return;
        var cur = 0; try { cur = window.AndroidBridge.getVersionCode(); } catch (e) {}
        apkInfo = (cur && j.apk.code > cur && j.apk.url) ? j.apk : null;
        render();
      });
    }
  }
  // زر ⟳ يدوي بجوار زر الوضع الليلي في الصفحات التي لا تحتوي زراً خاصاً بها
  function addRefreshBtn() {
    if (document.getElementById('appRefreshBtn')) return;
    var th = document.getElementById('themeToggleBtn') || document.getElementById('themeIcon');
    if (!th) return; th = th.closest('button') || th; if (/theme-fab/.test(th.className)) return;
    var b = document.createElement('button'); b.type = 'button'; b.id = 'appRefreshBtn'; b.title = 'تحديث التطبيق';
    b.className = th.className; b.innerHTML = '<i class="fas fa-sync-alt"></i>';
    b.onclick = applyWeb; th.parentNode.insertBefore(b, th.nextSibling);
  }
  function start() { ensureBar(); addRefreshBtn(); check(); setInterval(check, 180000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
    window.addEventListener('resize', function () { if (bar && bar.style.display !== 'none') spacer.style.height = bar.offsetHeight + 'px'; }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
