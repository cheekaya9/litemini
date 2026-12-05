// نبضة الحضور: تسجّل آخر ظهور للحساب الحالي كل دقيقة أثناء فتح الصفحة (تظهر للمدير فقط في إدارة الحسابات)
(function () {
  var ok = false, t = null;
  function schedule() { clearTimeout(t); t = setTimeout(ping, ok ? 60000 : 8000); }
  function ping() {
    try {
      if (document.visibilityState === 'hidden' || typeof getSharedSupabaseClient !== 'function') return schedule();
      var c = getSharedSupabaseClient();
      c.auth.getSession().then(function (r) {
        if (!(r && r.data && r.data.session)) return;
        return c.rpc('touch_last_seen').then(function (x) { ok = ok || !(x && x.error); });
      }).catch(function () {}).then(schedule);
    } catch (e) { schedule(); }
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { clearTimeout(t); ping(); } });
  schedule();
})();
