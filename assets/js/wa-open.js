// تطبيق الأندرويد فقط: عند فتح رابط واتساب تظهر نافذة لاختيار «واتساب» أو «واتساب أعمال».
(function () {
    'use strict';
    if (!window.AndroidBridge) return;
    var APPS = [
        { pkg: 'com.whatsapp', name: 'واتساب', sub: 'التطبيق العادي', bg: '#25d366', fg: '#fff' },
        { pkg: 'com.whatsapp.w4b', name: 'واتساب أعمال', sub: 'WhatsApp Business', bg: '#128c7e', fg: '#fff' }
    ];
    function isWA(u) { return typeof u === 'string' && /^https?:\/\/(api\.whatsapp\.com|wa\.me)\//i.test(u); }
    function parts(u) {
        try {
            var x = new URL(u), phone = x.searchParams.get('phone') || x.pathname.replace(/\D/g, '');
            return { phone: phone, text: x.searchParams.get('text') || '' };
        } catch (e) { return null; }
    }
    function go(pkg, p) {
        var q = 'phone=' + encodeURIComponent(p.phone) + (p.text ? '&text=' + encodeURIComponent(p.text) : '');
        window.location.href = 'intent://send?' + q + '#Intent;scheme=whatsapp;package=' + pkg + ';end';
    }
    function choose(url) {
        var p = parts(url);
        if (!p || !window.Swal) { window.location.href = url; return; }
        var html = '<div style="text-align:right">' + APPS.map(function (a, i) {
            return '<button type="button" data-i="' + i + '" style="display:flex;align-items:center;gap:12px;width:100%;text-align:right;border:1.5px solid #e2e8f0;border-radius:14px;padding:10px 12px;margin-top:8px;background:transparent;color:inherit;cursor:pointer;font-family:inherit">' +
                '<span style="width:40px;height:40px;border-radius:12px;background:' + a.bg + ';color:' + a.fg + ';display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0"><i class="fab fa-whatsapp"></i></span>' +
                '<span style="display:flex;flex-direction:column"><span style="font-weight:700;font-size:15px">' + a.name + '</span><span style="font-size:12px;opacity:.65">' + a.sub + '</span></span></button>';
        }).join('') + '</div>';
        Swal.fire({
            title: 'فتح المحادثة بواسطة', html: html, showConfirmButton: false, showCancelButton: true, cancelButtonText: 'إلغاء',
            didOpen: function (pop) {
                Array.prototype.forEach.call(pop.querySelectorAll('button[data-i]'), function (b) {
                    b.onclick = function () { var a = APPS[+b.getAttribute('data-i')]; Swal.close(); go(a.pkg, p); };
                });
            }
        });
    }
    var _open = window.open;
    window.open = function (u) {
        if (isWA(u)) { choose(u); return null; }
        return _open.apply(window, arguments);
    };
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[href]');
        if (a && isWA(a.href)) { e.preventDefault(); e.stopPropagation(); choose(a.href); }
    }, true);
})();
