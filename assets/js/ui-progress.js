/* شريط التقدّم الموحّد: نفس الشكل لكل عملية (تحديث / حذف / فتح ملف / رفع ...) في كل الصفحات.
   الاستخدام:
     AppProgress.show({ title: 'جاري تنفيذ التغييرات...', text: 'جاري البدء...', onCancel: fn|null });
     AppProgress.set(done, total, 'نص الخطوة');   // أو AppProgress.setPct(45, 'نص الخطوة')
     AppProgress.hide();
   لا يعتمد على أي مكتبة، ولا يغيّر أي وظيفة: يعرض فقط نافذة تقدّم فوق الصفحة. */
(function () {
    if (window.AppProgress) return;
    var css = document.createElement('style');
    css.textContent =
        '#appProgress{position:fixed;inset:0;z-index:2147482000;display:none;align-items:center;justify-content:center;background:rgba(15,23,42,.45);direction:rtl;font-family:inherit}' +
        '#appProgress .ap-card{background:#fff;color:#1e293b;border-radius:16px;width:min(92vw,400px);padding:24px 26px;text-align:center;box-shadow:0 20px 60px rgba(15,23,42,.35);border:1px solid rgba(148,163,184,.35)}' +
        '#appProgress .ap-title{font-size:1.15rem;font-weight:800;margin:0 0 14px}' +
        '#appProgress .ap-track{height:20px;border-radius:10px;background:#e5e7eb;overflow:hidden}' +
        '#appProgress .ap-fill{height:100%;width:0;border-radius:10px;background-color:#10b981;background-image:linear-gradient(45deg,rgba(255,255,255,.25) 25%,transparent 25%,transparent 50%,rgba(255,255,255,.25) 50%,rgba(255,255,255,.25) 75%,transparent 75%,transparent);background-size:1.2rem 1.2rem;animation:ap-stripes 1s linear infinite;transition:width .25s ease}' +
        '@keyframes ap-stripes{from{background-position:1.2rem 0}to{background-position:0 0}}' +
        '#appProgress .ap-text{margin-top:14px;font-weight:700;font-size:.95rem;line-height:1.6}' +
        '#appProgress .ap-count{direction:ltr;unicode-bidi:isolate;margin-top:2px;font-size:.82rem;color:#64748b}' +
        '#appProgress .ap-cancel{margin-top:14px;border:1px solid #ef4444;background:transparent;color:#ef4444;border-radius:999px;padding:6px 24px;font-weight:700;font-size:.85rem;cursor:pointer;font-family:inherit;display:none}' +
        '#appProgress .ap-cancel:hover{background:#ef4444;color:#fff}' +
        '#appProgress .ap-cancel:disabled{opacity:.5;cursor:not-allowed}' +
        '#appProgress.ap-dark .ap-card{background:#1e293b;color:#e2e8f0;border-color:#334155}' +
        '#appProgress.ap-dark .ap-track{background:#334155}' +
        '#appProgress.ap-dark .ap-count{color:#94a3b8}';
    (document.head || document.documentElement).appendChild(css);

    var el, titleEl, fillEl, textEl, countEl, cxEl, cancelFn = null, open = false;
    function build() {
        if (el) return;
        el = document.createElement('div');
        el.id = 'appProgress';
        el.setAttribute('role', 'alertdialog');
        el.setAttribute('aria-live', 'polite');
        el.innerHTML = '<div class="ap-card"><h3 class="ap-title"></h3><div class="ap-track"><div class="ap-fill"></div></div>' +
            '<div class="ap-text"></div><div class="ap-count"></div><button type="button" class="ap-cancel">إلغاء</button></div>';
        (document.body || document.documentElement).appendChild(el);
        titleEl = el.querySelector('.ap-title'); fillEl = el.querySelector('.ap-fill');
        textEl = el.querySelector('.ap-text'); countEl = el.querySelector('.ap-count'); cxEl = el.querySelector('.ap-cancel');
        cxEl.addEventListener('click', function () {
            if (typeof cancelFn !== 'function') return;
            cxEl.disabled = true; cxEl.textContent = 'جاري الإلغاء...'; textEl.textContent = 'جاري إلغاء العملية...';
            try { cancelFn(); } catch (e) {}
        });
    }
    // الوضع الداكن: ورقة الأنماط #darkTheme في الصفحة الرئيسية، أو data-bs-theme / data-t في الصفحات الأخرى
    function isDark() {
        try {
            var dt = document.getElementById('darkTheme');
            if (dt) return !dt.disabled;
            return (document.body && document.body.getAttribute('data-bs-theme') === 'dark') || document.documentElement.getAttribute('data-t') === 'dark' || document.documentElement.getAttribute('data-theme') === 'dark';
        } catch (e) { return false; }
    }
    function clampPct(p) { p = Number(p); if (!isFinite(p)) p = 0; return Math.max(0, Math.min(100, Math.round(p))); }

    window.AppProgress = {
        show: function (o) {
            o = o || {}; build();
            titleEl.textContent = o.title || 'جاري تنفيذ العملية...';
            textEl.textContent = o.text || 'جاري البدء...';
            countEl.textContent = '0%'; fillEl.style.width = '0%';
            cancelFn = typeof o.onCancel === 'function' ? o.onCancel : null;
            cxEl.disabled = false; cxEl.textContent = 'إلغاء'; cxEl.style.display = cancelFn ? 'inline-block' : 'none';
            el.classList.toggle('ap-dark', isDark());
            el.style.display = 'flex'; open = true;
        },
        setPct: function (pct, text) {
            if (!open) return;
            var p = clampPct(pct);
            fillEl.style.width = p + '%'; countEl.textContent = p + '%';
            if (text !== undefined && text !== null) textEl.textContent = text;
        },
        // pct (اختياري): نسبة جاهزة عندما تكون العملية على مرحلتين
        set: function (done, total, text, pct) {
            if (!open) return;
            var p = pct != null ? clampPct(pct) : (total ? clampPct(done / total * 100) : 100);
            fillEl.style.width = p + '%'; countEl.textContent = p + '% (' + done + ' / ' + total + ')';
            if (text !== undefined && text !== null) textEl.textContent = text;
        },
        // إظهار/إخفاء زر الإلغاء أثناء العملية (fn = null يخفيه)
        setCancel: function (fn) {
            if (!el) return;
            cancelFn = typeof fn === 'function' ? fn : null;
            cxEl.disabled = false; cxEl.textContent = 'إلغاء'; cxEl.style.display = cancelFn ? 'inline-block' : 'none';
        },
        // عملية واحدة بطلب واحد (حفظ حساب / حذف ...): شريط يتقدّم تدريجيًا ثم يكتمل عند الانتهاء، ويرمي الخطأ كما هو
        task: function (title, text, fn) {
            var self = window.AppProgress, p = 10, t;
            self.show({ title: title, text: text }); self.setPct(p);
            t = setInterval(function () { p += (90 - p) * 0.12; self.setPct(p); }, 200);
            return Promise.resolve().then(fn).then(function (v) {
                clearInterval(t); self.setPct(100, 'تم');
                return new Promise(function (res) { setTimeout(function () { self.hide(); res(v); }, 180); });
            }, function (e) { clearInterval(t); self.hide(); throw e; });
        },
        setText: function (t) { if (open && t != null) textEl.textContent = t; },
        setTitle: function (t) { if (open && t) titleEl.textContent = t; },
        hide: function () { if (!el) return; el.style.display = 'none'; open = false; cancelFn = null; },
        isOpen: function () { return open; }
    };
})();
