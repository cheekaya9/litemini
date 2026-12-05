/* إعدادات صفحات المندوب / المتابعة — موصولة بقاعدة بيانات وحسابات liteelsayed.
   الجلسة تأتي من تسجيل الدخول في index.html (تسليم عبر localStorage.liteelsayed_handoff). */
var CONFIG = {
    SUPABASE_URL: 'https://qvrhiuziememutmafsak.supabase.co',
    SUPABASE_KEY: 'sb_publishable_WEaudIpaOBEAJkkhziDEJA_3hCJtQIm',
    TABLES: { SHIPMENTS: 'invoices', USERS: 'profiles' },
    DATE_FILTER_STORAGE_KEY: 'global-selected-abydet',
    AUTH_STORAGE_KEY: 'liteelsayed-sb',
    HOME_PAGE: 'index.html',
    USER_PUBLIC_FIELDS: ['id', 'username', 'full_name', 'phone', 'role', 'approved'],
    SHIPMENT_SERVER_FIELDS: ['m','اسم العميل','العنوان','الزون','المنتج','الهاتف','هاتف بديل','المبلغ','الراسل','كود الشحنة','المندوب','الحالة','سبب الحالة','المدفوع','ملاحظات','التاريخ','الصافي','الشحن','عدد','تقفيل','عمولة المندوب','الموظف','حدث','اليومية','ارشيف']
};

/* ---------- الجلسة ---------- */
(function prepareSession() {
    try {
        // ترحيل تلقائي من المفاتيح القديمة (حتى لا يخرج أحد من حسابه)
        var oldSb = localStorage.getItem('halk-sb');
        if (oldSb) { if (!localStorage.getItem(CONFIG.AUTH_STORAGE_KEY)) localStorage.setItem(CONFIG.AUTH_STORAGE_KEY, oldSb); localStorage.removeItem('halk-sb'); }
        var raw = localStorage.getItem('liteelsayed_handoff') || localStorage.getItem('halk_handoff');
        if (!raw) return;
        localStorage.removeItem('liteelsayed_handoff');
        localStorage.removeItem('halk_handoff');
        var h = JSON.parse(raw);
        if (!h || !h.access_token || !h.refresh_token) return;
        var exp = h.expires_at || (Math.floor(Date.now() / 1000) + 3000);
        localStorage.setItem(CONFIG.AUTH_STORAGE_KEY, JSON.stringify({
            access_token: h.access_token, refresh_token: h.refresh_token, token_type: 'bearer',
            expires_at: exp, expires_in: Math.max(1, exp - Math.floor(Date.now() / 1000)), user: h.user || null
        }));
    } catch (e) {}
})();

/* IMPORTANT: جدول invoices في liteelsayed مفتاحه «كود الشحنة» ولا يحتوي عمود id، بينما الصفحات تعتمد على id.
   هذا الغلاف يترجم id <-> كود الشحنة داخل الاستعلامات والنتائج دون المساس بالجدول. */
function _appFixIds(res) {
    try {
        if (res && res.data) {
            var fix = function (r) { if (r && typeof r === 'object' && r.id === undefined && r['كود الشحنة'] !== undefined) r.id = r['كود الشحنة']; };
            if (Array.isArray(res.data)) res.data.forEach(fix); else fix(res.data);
        }
    } catch (e) {}
    return res;
}
function _appWrapBuilder(qb) {
    var proxy = new Proxy(qb, {
        get: function (target, prop) {
            if (prop === 'then') return function (a, b) { return target.then(function (r) { return _appFixIds(r); }).then(a, b); };
            var v = target[prop];
            if (typeof v !== 'function') return v;
            return function () {
                var args = Array.prototype.slice.call(arguments);
                if (prop === 'eq' && args[0] === 'id') args[0] = 'كود الشحنة';
                if (prop === 'select' && typeof args[0] === 'string') args[0] = args[0].split(',').map(function (c) { return c.trim() === 'id' ? '"كود الشحنة"' : c; }).join(',');
                var out = v.apply(target, args);
                if (out === target) return proxy;
                return (out && typeof out.then === 'function') ? _appWrapBuilder(out) : out;
            };
        }
    });
    return proxy;
}

/* جلب كل الصفوف على دفعات (الخادم يعيد 1000 صف كحد أقصى في الطلب الواحد).
   make() يُرجِع استعلامًا جديدًا (مع الفلاتر والترتيب بمفتاح فريد)، وتُضاف إليه .range() لكل دفعة. */
async function appFetchAll(make) {
    var PAGE = 1000, all = [], from = 0;
    for (;;) {
        var r = await make().range(from, from + PAGE - 1);
        if (r.error) return { data: null, error: r.error };
        var d = r.data || [];
        all = all.concat(d);
        if (d.length < PAGE) break;
        from += PAGE;
        if (from > 200000) break;
    }
    return { data: all, error: null };
}

/* وضع التضمين: الصفحة مفتوحة داخل تبويب في التطبيق الرئيسي (iframe بنفس النطاق) — تأخذ رمز الدخول المؤقت منه فقط، ولا تنسخ رمز التجديد */
var APP_EMBED = (function () { try { return window.parent !== window && !!window.parent.zoneBridge && /[?&]embed=1/.test(location.search); } catch (e) { return false; } })();
async function appEmbedSession() { try { return await window.parent.zoneBridge.session(); } catch (e) { return null; } }
/* معرّف المستخدم الحالي (أو null لو لا جلسة) */
async function appSessionUid() {
    if (APP_EMBED) { var s = await appEmbedSession(); return s ? s.uid : null; }
    var r = await getSharedSupabaseClient().auth.getSession();
    return (r.data && r.data.session) ? r.data.session.user.id : null;
}

var _sharedSupabaseClient = null;
function getSharedSupabaseClient() {
    if (!window.supabase) throw new Error('مكتبة قواعد البيانات غير متوفرة.');
    if (!_sharedSupabaseClient && APP_EMBED) {
        _sharedSupabaseClient = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
            global: { fetch: async function (url, opts) {
                var s = await appEmbedSession();
                var h = new Headers((opts && opts.headers) || {});
                if (s && s.access_token) h.set('Authorization', 'Bearer ' + s.access_token);
                return fetch(url, Object.assign({}, opts, { headers: h }));
            } }
        });
    }
    if (!_sharedSupabaseClient) {
        var c = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
            auth: { storageKey: CONFIG.AUTH_STORAGE_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
        });
        var origFrom = c.from.bind(c);
        c.from = function (t) { var qb = origFrom(t); return t === CONFIG.TABLES.SHIPMENTS ? _appWrapBuilder(qb) : qb; };
        c.auth.onAuthStateChange(function (ev, ses) {
            if (ev === 'SIGNED_OUT') clearStoredUserSession();
            else if (ses && ses.refresh_token && localStorage.getItem('remember_login') === 'true') localStorage.setItem('refresh_token', ses.refresh_token);
        });
        _sharedSupabaseClient = c;
    }
    return _sharedSupabaseClient;
}

function getStoredUser() { try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch (e) { return null; } }
function saveUserSession(user) { if (user) localStorage.setItem('user', JSON.stringify(user)); }
var _loggingOut = false;
/* تتبع المندوب في الخلفية (تطبيق الأندرويد فقط): تسجيل الجهاز لدى الدالة rep-track ثم تسليم التوكن للتطبيق */
function appTrackUrl() { return CONFIG.SUPABASE_URL + '/functions/v1/rep-track'; }
async function appStartTracking() {
    try {
        if (!window.AndroidBridge || !AndroidBridge.startTracking) return;
        if (AndroidBridge.isTracking && AndroidBridge.isTracking()) return; // يعمل فعلًا
        var c = getSharedSupabaseClient();
        var sess = (await c.auth.getSession()).data.session;
        if (!sess || !sess.access_token) return;
        var r = await fetch(appTrackUrl(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + sess.access_token, 'apikey': CONFIG.SUPABASE_KEY },
            body: JSON.stringify({ action: 'register' })
        });
        if (!r.ok) return;
        var j = await r.json();
        if (j && j.token) AndroidBridge.startTracking(appTrackUrl(), j.token);
    } catch (e) {}
}
function appStopTracking() {
    try {
        if (!window.AndroidBridge || !AndroidBridge.stopTracking) return;
        var tok = '';
        try { var st = JSON.parse(localStorage.getItem(CONFIG.AUTH_STORAGE_KEY) || '{}'); tok = st.access_token || ''; } catch (e) {}
        AndroidBridge.stopTracking();
        if (tok) fetch(appTrackUrl(), {
            method: 'POST', keepalive: true,
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'apikey': CONFIG.SUPABASE_KEY },
            body: JSON.stringify({ action: 'revoke' })
        }).catch(function () {});
    } catch (e) {}
}

function clearStoredUserSession() {
    if (_loggingOut) return; // منع التنقّل المزدوج (النداء المباشر + حدث SIGNED_OUT) الذي يُبطئ/يُجمّد الصفحة
    _loggingOut = true;
    appStopTracking();
    try { if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.AppNative) Capacitor.Plugins.AppNative.clearUser(); } catch (e) {}
    try { if (_sharedSupabaseClient) _sharedSupabaseClient.auth.signOut({ scope: 'local' }).catch(function () {}); } catch (e) {}
    localStorage.removeItem('user');
    localStorage.removeItem(CONFIG.AUTH_STORAGE_KEY);
    localStorage.removeItem('current_user');
    localStorage.removeItem('refresh_token');
    window.location.replace(CONFIG.HOME_PAGE);
}

/* قائمة الحسابات (للمدير فقط بحكم سياسات الأمان) */
async function invokeUsersAdminAction(action, payload, currentUserOverride) {
    if (action !== 'admin_list_users') throw new Error('الإجراء غير مدعوم: ' + action);
    var r = await getSharedSupabaseClient().from(CONFIG.TABLES.USERS).select('id,username,phone,role,approved');
    if (r.error) throw r.error;
    return { users: (r.data || []).map(function (u) { return Object.assign({ full_name: u.username }, u); }) };
}

/* تعديل الحساب: كلمة المرور فقط (الاسم والهاتف تعدّلهما الإدارة من إدارة الحسابات) */
async function appChangePassword(pass) {
    if (!pass) return;
    var r = await getSharedSupabaseClient().auth.updateUser({ password: pass });
    if (r.error) throw r.error;
}

function getFirstDefinedShipmentValue(record, keys) {
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
            return record[key];
        }
    }
    return undefined;
}

function assignShipmentAliases(record, canonicalKey, aliases) {
    const value = getFirstDefinedShipmentValue(record, [canonicalKey, ...aliases]);
    if (value === undefined) return;
    record[canonicalKey] = value;
    aliases.forEach((alias) => {
        record[alias] = value;
    });
}

function normalizeShipmentRecordHeaders(record) {
    if (!record || typeof record !== 'object') return record;

    const normalized = { ...record };

    assignShipmentAliases(normalized, 'm', ['م']);
    assignShipmentAliases(normalized, 'اسم العميل', ['اسم_العميل']);
    assignShipmentAliases(normalized, 'المنتج', ['الصنف']);
    assignShipmentAliases(normalized, 'الهاتف', ['الهات']);
    assignShipmentAliases(normalized, 'هاتف بديل', ['هاتف_بديل', 'هات_بديل', 'هات بديل']);
    assignShipmentAliases(normalized, 'كود الشحنة', ['order_id', 'كود_الشحنة', 'الكود', 'كود']);
    assignShipmentAliases(normalized, 'سبب الحالة', ['سبب_الحالة']);
    assignShipmentAliases(normalized, 'التاريخ', ['الابيديت', 'تاريخ_التحديث']);
    assignShipmentAliases(normalized, 'اليومية', ['اليوميه']);
    assignShipmentAliases(normalized, 'عدد', ['كود اضافي', 'كود_اضافي']);
    assignShipmentAliases(normalized, 'عمولة المندوب', ['عمولة_المندوب']);
    assignShipmentAliases(normalized, 'عمولة المندوب الفرعي', ['عمولة_المندوب_الفرعي']);
    assignShipmentAliases(normalized, 'الموظف', ['اسم الموظف', 'اسم الموظ', 'اسم_الموظف']);
    assignShipmentAliases(normalized, 'الصافي', ['الصاي']);
    assignShipmentAliases(normalized, 'المندوب الفرعي', ['المندوب_الفرعي', 'المندوب الفرعي', 'المندوب_الرعي', 'المندوب الرعي']);
    if (!normalized['نوع المندوب'] && normalized['المندوب الفرعي']) {
        // Fallback or keep empty? The user wants it explicitly set by code.
    }

    const realServerIdCandidate = normalized.id ?? normalized.ID;
    const hasRealServerId =
        realServerIdCandidate !== null &&
        realServerIdCandidate !== undefined &&
        String(realServerIdCandidate).trim() !== '' &&
        !Number.isNaN(Number(realServerIdCandidate));

    if (hasRealServerId) {
        normalized.id = String(realServerIdCandidate).trim();
        normalized.ID = normalized.id;
    }

    return normalized;
}

function getShipmentDatabaseId(record) {
    if (!record || typeof record !== 'object') return '';
    const rawId = record.id ?? record.ID;
    if (rawId === null || rawId === undefined) return '';
    const normalizedId = String(rawId).trim();
    if (!normalizedId || Number.isNaN(Number(normalizedId))) return '';
    return normalizedId;
}

function buildShipmentServerPayload(payload) {
    if (!payload || typeof payload !== 'object') return payload;

    const hasRealServerId = Object.prototype.hasOwnProperty.call(payload, 'id') &&
        payload.id !== null &&
        payload.id !== undefined &&
        String(payload.id).trim() !== '' &&
        !Number.isNaN(Number(payload.id));
    const normalized = normalizeShipmentRecordHeaders(payload);
    const serverPayload = {};

    CONFIG.SHIPMENT_SERVER_FIELDS.forEach((field) => {
        if (Object.prototype.hasOwnProperty.call(normalized, field)) {
            serverPayload[field] = normalized[field];
        }
    });

    if (hasRealServerId) {
        serverPayload.id = Number(payload.id);
    }

    return serverPayload;
}

function buildShipmentExcelRow(record, overrides = {}) {
    const normalized = normalizeShipmentRecordHeaders(record || {});
    const row = {};

    CONFIG.SHIPMENT_SERVER_FIELDS.forEach((field) => {
        row[field] = normalized[field] ?? '';
    });

    Object.keys(overrides).forEach((key) => {
        row[key] = overrides[key];
    });

    return row;
}

function getShipmentUpdateDate(record) {
    if (!record || typeof record !== 'object') return '';
    return String(
        record['التاريخ'] ??
        record.الابيديت ??
        record['الابيديت'] ??
        ''
    ).trim();
}

function getShipmentDailyValue(record) {
    if (!record || typeof record !== 'object') return '';
    return String(
        record['اليومية'] ??
        record.اليومية ??
        record['اليوميه'] ??
        ''
    ).trim();
}

function getSavedDateFilter() {
    return localStorage.getItem(CONFIG.DATE_FILTER_STORAGE_KEY) || '';
}

function saveDateFilter(value) {
    const normalizedValue = String(value || '').trim();
    if (normalizedValue) {
        localStorage.setItem(CONFIG.DATE_FILTER_STORAGE_KEY, normalizedValue);
    } else {
        localStorage.removeItem(CONFIG.DATE_FILTER_STORAGE_KEY);
    }
}


function normalizeSenderName(value) {
    if (value == null) return '';
    let s = String(value);

    // 1. إزالة المسافات الزائدة من البداية/النهاية وتوحيد المسافات المتعددة إلى مسافة واحدة
    s = s.trim().replace(/\s+/g, ' ');

    // 2. إزالة التشكيل العربي (الحركات) إن وجد
    s = s.replace(/[\u064B-\u065F\u0670]/g, '');

    // 3. توحيد أشكال الألف (أ، إ، آ) إلى ألف عادية (ا)
    s = s.replace(/[أإآ]/g, 'ا');

    // 4. توحيد الياء (ى) مع الياء العادية (ي) — اختياري حسب طبيعة الأسماء المستخدمة
    s = s.replace(/ى/g, 'ي');

    // 5. توحيد حالة الأحرف اللاتينية إلى أحرف كبيرة (لتوحيد MK / mk / Mk)
    s = s.replace(/[a-zA-Z]+/g, (m) => m.toUpperCase());

    return s;
}

/* توافق مؤقت: صفحات قديمة ما زالت في كاش بعض الأجهزة تستدعي الأسماء القديمة. تُحذف هذه الأسطر بعد 2026-12-20. */
var halkFetchAll = appFetchAll, halkSessionUid = appSessionUid, halkChangePassword = appChangePassword,
    halkStartTracking = appStartTracking, halkStopTracking = appStopTracking, HALK_EMBED = APP_EMBED;
