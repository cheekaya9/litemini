/* liteelsayed - اتجاهات من عنوان الشحنة
 * الاستخدام: <span class="detail-address addr-link" data-addr="..." onclick="event.stopPropagation();openAddressDirections(this)">
 * مابيلمسش أي داتا: بيقرأ نص العنوان بس ويفتح تطبيق الخرائط. */
(function () {
    'use strict';

    function toEn(s) {
        return String(s == null ? '' : s)
            .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
            .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
            .replace(/[٫]/g, '.')
            .replace(/[،؛]/g, ',');
    }

    function validLL(lat, lng) {
        return isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
    }

    // يرجع { kind:'coords', lat, lng } أو { kind:'link', url } أو { kind:'text', text } أو null لو مفيش عنوان
    function parseAddress(raw) {
        var txt = toEn(raw).replace(/\s+/g, ' ').trim();
        if (!txt || txt === '-') return null;

        // 1) رابط خريطة داخل العنوان
        var m = txt.match(/https?:\/\/[^\s<>"']+/i);
        if (m) {
            var url = m[0].replace(/[)\].,،]+$/, '');
            if (/(^|\.)((maps\.app\.goo\.gl)|(goo\.gl\/maps)|(google\.[a-z.]+\/maps)|(maps\.google\.[a-z.]+)|(waze\.com)|(openstreetmap\.org)|(maps\.apple\.com))/i.test(url.replace(/^https?:\/\//i, ''))) {
                var c = url.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/) ||
                        url.match(/[?&](?:q|ll|query|destination|daddr)=(-?\d{1,3}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i) ||
                        url.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);
                if (c && validLL(parseFloat(c[1]), parseFloat(c[2]))) {
                    return { kind: 'coords', lat: parseFloat(c[1]), lng: parseFloat(c[2]) };
                }
                return { kind: 'link', url: url };
            }
        }

        // 2) إحداثيات GPS مكتوبة (4 أرقام عشرية على الأقل علشان مانغلطش مع أرقام عادية)
        var g = txt.match(/(-?\d{1,2}\.\d{4,})\s*[,;\/\s]\s*(-?\d{1,3}\.\d{4,})/);
        if (g && validLL(parseFloat(g[1]), parseFloat(g[2]))) {
            return { kind: 'coords', lat: parseFloat(g[1]), lng: parseFloat(g[2]) };
        }

        // 3) نص عادي
        return { kind: 'text', text: txt };
    }

    function googleUrl(p) {
        var dest = p.kind === 'coords' ? p.lat + ',' + p.lng : (/مصر|egypt/i.test(p.text) ? p.text : p.text + ' مصر');
        return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(dest);
    }
    function wazeUrl(p) {
        if (p.kind === 'coords') return 'https://waze.com/ul?ll=' + p.lat + ',' + p.lng + '&navigate=yes';
        return 'https://waze.com/ul?q=' + encodeURIComponent(/مصر|egypt/i.test(p.text) ? p.text : p.text + ' مصر') + '&navigate=yes';
    }

    function openUrl(url) {
        try { window.open(url, '_blank', 'noopener'); } catch (e) { location.href = url; }
    }

    function toast(icon, title) {
        if (window.Swal) Swal.fire({ icon: icon, title: title, toast: true, position: 'top-end', showConfirmButton: false, timer: 1800 });
    }

    function copyText(t) {
        function ok() { toast('success', 'تم نسخ العنوان'); }
        function legacy() {
            try {
                var ta = document.createElement('textarea');
                ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
                document.body.appendChild(ta); ta.select();
                var done = document.execCommand('copy');
                document.body.removeChild(ta);
                done ? ok() : toast('warning', 'فشل النسخ');
            } catch (e) { toast('warning', 'فشل النسخ'); }
        }
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, legacy);
        else legacy();
    }

    function esc(s) {
        return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }

    var busy = false;

    window.openAddressDirections = function (el) {
        var raw = el && el.getAttribute ? el.getAttribute('data-addr') : '';
        var p = parseAddress(raw);
        if (!p) { toast('info', 'مفيش عنوان للشحنة دي'); return; }
        if (!window.Swal) { openUrl(p.kind === 'link' ? p.url : googleUrl(p)); return; }
        if (busy) return;
        busy = true;

        var shown = p.kind === 'coords' ? ('📍 ' + p.lat + ', ' + p.lng) : p.kind === 'link' ? 'رابط خريطة داخل العنوان' : p.text;
        var copyVal = p.kind === 'coords' ? (p.lat + ',' + p.lng) : p.kind === 'link' ? p.url : p.text;
        var note = p.kind === 'coords' ? '<div style="font-size:12px;color:#16a34a;font-weight:700;margin-top:4px">✔ نقطة دقيقة من العنوان</div>' : '';

        function btn(id, bg, fg, ico, title, sub) {
            return '<button type="button" id="' + id + '" style="display:flex;align-items:center;gap:12px;width:100%;text-align:right;border:1.5px solid #e2e8f0;border-radius:14px;padding:10px 12px;margin-top:8px;background:transparent;cursor:pointer;color:inherit;font-family:inherit">' +
                '<span style="width:40px;height:40px;border-radius:12px;background:' + bg + ';color:' + fg + ';display:flex;align-items:center;justify-content:center;font-weight:800;font-size:17px;flex-shrink:0">' + ico + '</span>' +
                '<span style="display:flex;flex-direction:column;flex-grow:1"><span style="font-weight:700;font-size:15px">' + title + '</span><span style="font-size:12px;opacity:.65">' + sub + '</span></span></button>';
        }

        var html = '<div style="text-align:right">' +
            '<div style="background:rgba(15,118,110,.1);border-radius:12px;padding:10px 12px;font-size:14px;font-weight:600;color:#0f766e;word-break:break-word">' + esc(shown) + note + '</div>' +
            (p.kind === 'link'
                ? btn('adrLink', '#ea4335', '#fff', 'G', 'فتح رابط الخريطة', 'بيفتح الموقع وتختار منه الاتجاهات')
                : btn('adrG', '#ea4335', '#fff', 'G', 'خرائط جوجل', 'اتجاهات من موقعك الحالي') +
                  btn('adrW', '#33ccff', '#05324a', 'W', 'Waze', 'بيعرض الزحمة والطرق البديلة')) +
            btn('adrC', '#e2e8f0', '#334155', '⧉', 'نسخ العنوان', 'للصقه في أي تطبيق تاني') +
            '</div>';

        Swal.fire({
            title: 'الاتجاهات إلى العنوان',
            html: html,
            showConfirmButton: false,
            showCancelButton: true,
            cancelButtonText: 'إلغاء',
            didOpen: function (pop) {
                function on(id, fn) { var b = pop.querySelector('#' + id); if (b) b.onclick = function () { Swal.close(); fn(); }; }
                on('adrG', function () { openUrl(googleUrl(p)); });
                on('adrW', function () { openUrl(wazeUrl(p)); });
                on('adrLink', function () { openUrl(p.url); });
                on('adrC', function () { copyText(copyVal); });
            },
            didDestroy: function () { busy = false; }
        });
    };

    // للاختبار فقط
    window.__parseAddress = parseAddress;
    window.__googleUrl = googleUrl;
    window.__wazeUrl = wazeUrl;
})();
