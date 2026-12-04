/* رسائل التنبيه الموحّدة: كل رسالة سريعة (toast) تظهر في منتصف الشاشة بنفس الشكل في كل الصفحات.
   لا يغيّر أي وظيفة: يعدّل فقط موضع وشكل الرسائل التي تُستدعى بـ Swal.fire({ toast: true, ... }). */
(function () {
    if (!window.Swal || Swal.__halkToast) return;
    Swal.__halkToast = true;
    var css = document.createElement('style');
    css.textContent =
        'body.swal2-toast-shown .swal2-container.swal2-center{top:50%!important;left:50%!important;right:auto!important;bottom:auto!important;transform:translate(-50%,-50%)!important;width:min(92vw,420px)!important;padding:0!important;pointer-events:none}' +
        '.swal2-popup.swal2-toast.halk-toast{width:auto!important;min-width:230px;max-width:min(92vw,420px);margin:0 auto!important;padding:14px 20px!important;border-radius:16px!important;box-shadow:0 14px 40px rgba(15,23,42,.30)!important;border:1px solid rgba(148,163,184,.35);justify-content:center;pointer-events:auto;direction:rtl;font-family:inherit}' +
        '.swal2-popup.swal2-toast.halk-toast .swal2-title{font-size:14px!important;font-weight:800;margin:0 10px!important;text-align:center;line-height:1.6;font-family:inherit}' +
        '.swal2-popup.swal2-toast.halk-toast .swal2-html-container{font-size:12.5px!important;margin:2px 10px 0!important;text-align:center;line-height:1.6;font-family:inherit}' +
        '.swal2-popup.swal2-toast.halk-toast .swal2-icon{margin:0 0 0 4px!important}';
    (document.head || document.documentElement).appendChild(css);
    var orig = Swal.fire;
    Swal.fire = function (a) {
        if (a && typeof a === 'object' && a.toast === true) {
            var cc = Object.assign({}, a.customClass || {});
            cc.popup = ((cc.popup || '') + ' halk-toast').trim();
            var b = Object.assign({}, a, { position: 'center', customClass: cc });
            var args = Array.prototype.slice.call(arguments);
            args[0] = b;
            return orig.apply(this, args);
        }
        return orig.apply(this, arguments);
    };
})();
