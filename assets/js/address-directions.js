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

    // ---------- نقاط العناوين المحفوظة (جدول address_points) ----------
    function normKey(t) {
        return toEn(t).toLowerCase()
            .replace(/[ً-ٰٟـ]/g, '')
            .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
            .replace(/[^ء-يa-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    }
    function sb() { try { return (typeof supabaseClient !== 'undefined' && supabaseClient) || window.supabaseClient || null; } catch (e) { return null; } }
    function withTimeout(pr, ms) { return Promise.race([pr, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })]); }
    async function getPoint(key) {
        try {
            var c = sb(); if (!c || !key) return null;
            var r = await withTimeout(c.from('address_points').select('lat,lng').eq('addr_key', key).maybeSingle(), 4000);
            if (r && r.data && validLL(r.data.lat, r.data.lng)) return { lat: r.data.lat, lng: r.data.lng };
        } catch (e) {}
        return null;
    }
    async function savePoint(key, text, lat, lng) {
        try {
            var c = sb(); if (!c) return false;
            var by = ''; try { by = (typeof currentUser !== 'undefined' && currentUser && (currentUser.username || currentUser.id)) || ''; } catch (e) {}
            var r = await c.from('address_points').upsert({ addr_key: key, addr_text: text.slice(0, 500), lat: lat, lng: lng, source: 'pin', set_by: String(by), updated_at: new Date().toISOString() }, { onConflict: 'addr_key' });
            return !r.error;
        } catch (e) { return false; }
    }

    // ---------- تنظيف العنوان + بحث تلقائي عن الإحداثيات (اقتراح فقط يؤكده المستخدم) ----------
    var AR = '[\\u0621-\\u064A]';
    function cleanAddress(raw) {
        var t = toEn(raw).replace(/\s+/g, ' ').trim();
        if (!t || /^(-|غير محدد|لا يوجد)$/.test(t)) return '';
        t = t.replace(/(\+?20|0)?1[0125]\d{8}/g, ' ').replace(/\d{9,12}/g, ' ');
        t = t.replace(/(^|\s)(برجاء|يرجى|الرجاء|اتصل|الاتصال|ممنوع|سعر|المبلغ|ملاحظات)[\s\S]*$/, ' ');
        t = t.replace(/(^|\s)(الدور|دور|طابق)\s*(الاول|الأول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|ارضي|الارضي|\d+)/g, ' ');
        t = t.replace(/(^|\s)(شقه|شقة|محل|مكتب|بوابه|بوابة|مدخل|قطعه|قطعة|مجاوره|مجاورة|بلوك|عماره|عمارة|عقار|منزل|بيت|فيله|فيلا|برج)\s*(رقم\s*)?\d+[ء-ي]?(?=\s|$)/g, ' ');
        t = t.replace(/(^|\s)ش[.\/]\s*/g, '$1شارع ').replace(/(^|\s)م\.\s*(?=التحرير|رمسيس|الجيزه|الجيزة|الاوبرا|الاسماعيليه|الإسماعيلية|العباسيه|العباسية|الحجاز|الساعه|الساعة)/g, '$1ميدان ');
        t = t.replace(/[-_\/\\*|()\[\]"'،,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
        return t;
    }
    function splitAddress(clean) {
        var m = clean.match(/(^|\s)(امام|أمام|خلف|وراء|بجوار|بجانب|بالقرب من|مقابل|قصاد|متفرع من|تقاطع|ناصيه|ناصية)(\s|$)/);
        if (!m) return { core: clean, landmark: '' };
        var i = m.index + m[1].length, before = clean.slice(0, i).trim(), after = clean.slice(i + m[2].length).trim();
        return { core: before || after, landmark: before ? after : '' };
    }
    function candidates(raw, zone) {
        var c = cleanAddress(raw); if (!c) return [];
        var sp = splitAddress(c), z = (zone || '').trim(), out = [];
        function add(q, lvl) { q = q.replace(/\s+/g, ' ').trim(); if (q && !out.some(function (o) { return o.q === q; })) out.push({ q: q, lvl: lvl }); }
        function withZone(x) { return z && x.indexOf(z) < 0 ? x + ' ' + z : x; }
        add(withZone(sp.core) + ' مصر', 'exact');
        add(c + ' مصر', 'exact');
        if (sp.landmark) add(withZone(sp.landmark) + ' مصر', 'near');
        if (z) add(z + ' مصر', 'zone');
        return out;
    }
    async function jget(url) {
        var ctl = new AbortController(), tm = setTimeout(function () { ctl.abort(); }, 6000);
        try { var r = await fetch(url, { signal: ctl.signal, headers: { 'Accept': 'application/json' } }); return r.ok ? await r.json() : null; }
        catch (e) { return null; } finally { clearTimeout(tm); }
    }
    async function geocodeOne(q, zone) {
        var d = await jget('https://photon.komoot.io/api/?limit=4&lat=30.0444&lon=31.2357&q=' + encodeURIComponent(q));
        if (d && d.features) {
            var eg = d.features.filter(function (f) { return f.properties && f.properties.countrycode === 'EG' && f.geometry && f.geometry.coordinates; });
            var pick = (zone && eg.filter(function (f) { return JSON.stringify(f.properties).indexOf(zone) >= 0; })[0]) || eg[0];
            if (pick && validLL(pick.geometry.coordinates[1], pick.geometry.coordinates[0])) return { lat: pick.geometry.coordinates[1], lng: pick.geometry.coordinates[0] };
        }
        var n = await jget('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=eg&accept-language=ar&q=' + encodeURIComponent(q));
        if (n && n[0] && validLL(parseFloat(n[0].lat), parseFloat(n[0].lon))) return { lat: parseFloat(n[0].lat), lng: parseFloat(n[0].lon) };
        return null;
    }
    // يرجع { lat, lng, lvl } أو null
    async function geocodeAddress(raw, zone) {
        var cs = candidates(raw, zone);
        for (var i = 0; i < cs.length; i++) {
            var r = await geocodeOne(cs[i].q, zone);
            if (r) return { lat: r.lat, lng: r.lng, lvl: cs[i].lvl };
        }
        return null;
    }

    var leafletP = null;
    function loadLeaflet() {
        if (window.L && window.L.map) return Promise.resolve();
        if (leafletP) return leafletP;
        leafletP = new Promise(function (res, rej) {
            var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'vendor/leaflet/leaflet.css'; document.head.appendChild(l);
            var sc = document.createElement('script'); sc.src = 'vendor/leaflet/leaflet.js';
            sc.onload = function () { res(); }; sc.onerror = function () { leafletP = null; rej(new Error('leaflet')); };
            document.head.appendChild(sc);
        });
        return leafletP;
    }

    function pickPoint(text, key, start, auto) {
        busy = true;
        loadLeaflet().then(function () {
            var map, marker;
            Swal.fire({
                title: 'حدّد موقع العميل',
                html: '<div style="text-align:right"><div id="adrMap" style="height:300px;border-radius:14px;overflow:hidden;direction:ltr"></div>' +
                    '<button type="button" id="adrMe" style="display:flex;align-items:center;gap:10px;width:100%;text-align:right;border:1.5px solid #e2e8f0;border-radius:14px;padding:8px 12px;margin-top:8px;background:transparent;color:inherit;cursor:pointer;font-family:inherit">' +
                    '<span style="width:34px;height:34px;border-radius:10px;background:#e2e8f0;display:flex;align-items:center;justify-content:center">🎯</span>' +
                    '<span style="display:flex;flex-direction:column"><span style="font-weight:700;font-size:14px">استخدم موقعي الحالي</span><span style="font-size:11px;opacity:.65">إذا كنت عند العميل</span></span></button>' +
                    '<div id="adrHint" style="font-size:12px;opacity:.8;margin-top:6px;font-weight:600">اضغط على الخريطة أو اسحب الدبوس لمكان العميل</div></div>',
                showCancelButton: true, confirmButtonText: 'حفظ وفتح المسار', cancelButtonText: 'رجوع',
                width: 380, focusConfirm: false,
                didOpen: function (pop) {
                    var c = start ? [start.lat, start.lng] : [30.0444, 31.2357];
                    map = L.map(pop.querySelector('#adrMap')).setView(c, start ? 16 : 11);
                    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
                    marker = L.marker(c, { draggable: true }).addTo(map);
                    map.on('click', function (e) { marker.setLatLng(e.latlng); });
                    setTimeout(function () { map.invalidateSize(); }, 200);
                    if (auto) {
                        var hint = pop.querySelector('#adrHint'); hint.textContent = '⏳ جاري البحث عن موقع مقترح...';
                        geocodeAddress(auto.raw, auto.zone).then(function (g) {
                            if (!document.body.contains(hint)) return;
                            if (!g) { hint.textContent = 'لم أجد موقعاً مقترحاً — حدّده يدوياً على الخريطة'; return; }
                            var ll = [g.lat, g.lng]; marker.setLatLng(ll); map.setView(ll, g.lvl === 'exact' ? 17 : g.lvl === 'near' ? 16 : 14);
                            hint.style.color = g.lvl === 'exact' ? '#16a34a' : '#b45309';
                            hint.textContent = g.lvl === 'exact' ? '✔ موقع مقترح — تأكد منه وحرّك الدبوس إن لزم' : g.lvl === 'near' ? '⚠ موقع المعلم القريب فقط — حرّك الدبوس لمكان العميل' : '⚠ منطقة تقريبية فقط — حرّك الدبوس لمكان العميل';
                        });
                    }
                    pop.querySelector('#adrMe').onclick = function () {
                        if (!navigator.geolocation) { toast('warning', 'تحديد الموقع غير متاح'); return; }
                        navigator.geolocation.getCurrentPosition(function (pos) {
                            var ll = [pos.coords.latitude, pos.coords.longitude]; marker.setLatLng(ll); map.setView(ll, 17);
                        }, function () { toast('warning', 'تعذّر قراءة موقعك'); }, { enableHighAccuracy: true, timeout: 12000 });
                    };
                },
                preConfirm: function () { var ll = marker.getLatLng(); return { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) }; },
                didDestroy: function () { try { map && map.remove(); } catch (e) {} busy = false; }
            }).then(async function (r) {
                if (!r.isConfirmed || !r.value) return;
                var ok = await savePoint(key, text, r.value.lat, r.value.lng);
                toast(ok ? 'success' : 'warning', ok ? 'تم حفظ موقع العنوان' : 'لم يُحفظ الموقع (سيُفتح المسار فقط)');
                openUrl(googleUrl({ kind: 'coords', lat: r.value.lat, lng: r.value.lng }));
            });
        }).catch(function () { busy = false; toast('warning', 'تعذّر تحميل الخريطة'); });
    }

    window.openAddressDirections = async function (el) {
        var raw = el && el.getAttribute ? el.getAttribute('data-addr') : '';
        var p = parseAddress(raw);
        if (!p) { toast('info', 'مفيش عنوان للشحنة دي'); return; }
        if (!window.Swal) { openUrl(p.kind === 'link' ? p.url : googleUrl(p)); return; }
        if (busy) return;
        busy = true;

        var zoneTxt = (el && el.getAttribute && el.getAttribute('data-zone')) || '';
        var addrText = p.kind === 'text' ? p.text : '', key = '', saved = false, needsPin = false;
        if (p.kind === 'text') {
            key = normKey(p.text);
            var pt = key ? await getPoint(key) : null;
            if (pt) { p = { kind: 'coords', lat: pt.lat, lng: pt.lng }; saved = true; }
            else needsPin = !!key && !!sb();
        }

        var shown = saved ? addrText : p.kind === 'coords' ? ('📍 ' + p.lat + ', ' + p.lng) : p.kind === 'link' ? 'رابط خريطة داخل العنوان' : p.text;
        var copyVal = saved ? addrText : p.kind === 'coords' ? (p.lat + ',' + p.lng) : p.kind === 'link' ? p.url : p.text;
        var note = saved ? '<div style="font-size:12px;color:#16a34a;font-weight:700;margin-top:4px">✔ موقع محفوظ — مسار دقيق مضمون</div>' :
            p.kind === 'coords' ? '<div style="font-size:12px;color:#16a34a;font-weight:700;margin-top:4px">✔ نقطة دقيقة من العنوان</div>' : '';
        var warn = needsPin ? '<div style="background:#fef3c7;color:#92400e;border-radius:12px;padding:8px 12px;font-size:12px;font-weight:700;margin-top:8px">⚠ لا توجد نقطة دقيقة لهذا العنوان — جوجل قد لا تجد الطريق بالنص</div>' : '';

        function btn(id, bg, fg, ico, title, sub, hl) {
            return '<button type="button" id="' + id + '" style="display:flex;align-items:center;gap:12px;width:100%;text-align:right;border:1.5px solid ' + (hl ? '#2563eb' : '#e2e8f0') + ';border-radius:14px;padding:10px 12px;margin-top:8px;background:' + (hl ? 'rgba(37,99,235,.08)' : 'transparent') + ';color:inherit;cursor:pointer;font-family:inherit">' +
                '<span style="width:40px;height:40px;border-radius:12px;background:' + bg + ';color:' + fg + ';display:flex;align-items:center;justify-content:center;font-weight:800;font-size:17px;flex-shrink:0">' + ico + '</span>' +
                '<span style="display:flex;flex-direction:column;flex-grow:1"><span style="font-weight:700;font-size:15px">' + title + '</span><span style="font-size:12px;opacity:.65">' + sub + '</span></span></button>';
        }

        var html = '<div style="text-align:right">' +
            '<div style="background:rgba(15,118,110,.1);border-radius:12px;padding:10px 12px;font-size:14px;font-weight:600;color:#0f766e;word-break:break-word">' + esc(shown) + note + '</div>' + warn +
            (p.kind === 'link'
                ? btn('adrLink', '#ea4335', '#fff', 'G', 'فتح رابط الخريطة', 'بيفتح الموقع وتختار منه الاتجاهات')
                : (needsPin ? btn('adrP', '#2563eb', '#fff', '📍', 'تحديد الموقع على الخريطة', 'مرة واحدة فقط ويُحفظ لكل الشحنات', true) : '') +
                  btn('adrG', '#ea4335', '#fff', 'G', needsPin ? 'خرائط جوجل (بحث بالنص)' : 'خرائط جوجل', needsPin ? 'قد لا ينجح' : 'اتجاهات من موقعك الحالي') +
                  btn('adrW', '#33ccff', '#05324a', 'W', 'Waze', 'بيعرض الزحمة والطرق البديلة')) +
            (saved ? btn('adrE', '#e2e8f0', '#334155', '✏️', 'تعديل الموقع', 'تغيير النقطة المحفوظة') : '') +
            btn('adrC', '#e2e8f0', '#334155', '⧉', 'نسخ العنوان', 'للصقه في أي تطبيق تاني') +
            '</div>';

        var reopened = false;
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
                on('adrP', function () { reopened = true; setTimeout(function () { pickPoint(addrText, key, null, { raw: addrText, zone: zoneTxt }); }, 50); });
                on('adrE', function () { reopened = true; setTimeout(function () { pickPoint(addrText, key, { lat: p.lat, lng: p.lng }); }, 50); });
            },
            didDestroy: function () { if (!reopened) busy = false; }
        });
    };

    // للاختبار فقط
    window.__parseAddress = parseAddress;
    window.__googleUrl = googleUrl;
    window.__normKey = normKey;
    window.__cleanAddress = cleanAddress;
    window.__candidates = candidates;
    window.__wazeUrl = wazeUrl;
})();
