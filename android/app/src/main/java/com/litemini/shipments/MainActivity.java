package com.litemini.shipments;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Thin Android shell: opens the web app (GitHub Pages link), keeps the login, handles file pick / save,
 * and has an "update" button that clears the cache and reloads, so nothing is ever re-installed.
 */
public class MainActivity extends Activity {
    private static final String DEFAULT_URL = "https://cheekaya9.github.io/litemini/";
    private static final int REQ_FILE = 1;

    private WebView web;
    private SharedPreferences prefs;
    private String appUrl = "";
    private ValueCallback<Uri[]> fileCallback;
    private boolean errorShown = false;
    private LinearLayout gate;
    private TextView gateTitle, gateMsg;
    private Button gateBtn;
    private String gateMode = "";
    private boolean permAsked = false;
    private final android.os.Handler gateH = new android.os.Handler();
    private final Runnable gateTick = new Runnable() { public void run() { updateGate(); gateH.postDelayed(this, 2000); } };

    // ---------- UI ----------
    /** يطلب الأذونات عند أول تشغيل: الإشعارات وسجل المكالمات والموقع (ما يُمنح لا يُسأل عنه مرة ثانية). */
    private void requestAppPermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        java.util.ArrayList<String> need = new java.util.ArrayList<String>();
        java.util.ArrayList<String> all = new java.util.ArrayList<String>();
        if (Build.VERSION.SDK_INT >= 33) all.add("android.permission.POST_NOTIFICATIONS");
        all.add("android.permission.READ_CALL_LOG");
        all.add("android.permission.ACCESS_FINE_LOCATION");
        all.add("android.permission.ACCESS_COARSE_LOCATION");
        for (String perm : all) {
            if (checkSelfPermission(perm) != android.content.pm.PackageManager.PERMISSION_GRANTED) need.add(perm);
        }
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 77);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestAppPermissions();
        prefs = getSharedPreferences("shipments", MODE_PRIVATE);
        appUrl = prefs.getString("url", "");
        if (appUrl.isEmpty()) { appUrl = DEFAULT_URL; prefs.edit().putString("url", appUrl).apply(); }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(Color.parseColor("#071d44"));

        root.setFitsSystemWindows(true); // بدون شريط علوي: نترك مساحة لشريط الحالة

        web = new WebView(this);
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.addView(root, new android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        buildGate();
        frame.addView(gate, new android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(frame);

        setupWebView();

        // إعادة إنشاء الشاشة بعد أن أغلقها النظام في الخلفية (مثل فتح واتساب ثم العودة): نستعيد الصفحة التي كان فيها المستخدم
        // بدل التحميل من البداية (شاشة الدخول ثم التحميل). التحميل الكامل يبقى عند التشغيل الجديد فقط.
        boolean restored = false;
        if (savedInstanceState != null) {
            try {
                android.webkit.WebBackForwardList list = web.restoreState(savedInstanceState);
                restored = list != null && list.getSize() > 0;
            } catch (Throwable ignore) { restored = false; }
        }
        if (!restored) refreshApp(false);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        try { if (web != null) web.saveState(outState); } catch (Throwable ignore) {}
    }

    // ---------- حجب البيانات حتى يشغّل المندوب GPS ----------
    private void buildGate() {
        gate = new LinearLayout(this);
        gate.setOrientation(LinearLayout.VERTICAL);
        gate.setGravity(Gravity.CENTER);
        gate.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        gate.setBackgroundColor(Color.parseColor("#071d44"));
        gate.setPadding(dp(28), dp(28), dp(28), dp(28));
        gate.setClickable(true);   // يمنع اللمس من الوصول للصفحة تحته
        gate.setVisibility(View.GONE);
        gateTitle = new TextView(this);
        gateTitle.setTextColor(Color.WHITE); gateTitle.setTextSize(22); gateTitle.setGravity(Gravity.CENTER);
        gateTitle.setTypeface(null, android.graphics.Typeface.BOLD);
        gateMsg = new TextView(this);
        gateMsg.setTextColor(Color.parseColor("#cbd5e1")); gateMsg.setTextSize(15); gateMsg.setGravity(Gravity.CENTER);
        gateMsg.setPadding(0, dp(14), 0, dp(24));
        gateBtn = new Button(this);
        gateBtn.setTextColor(Color.WHITE); gateBtn.setTextSize(16); gateBtn.setAllCaps(false);
        gateBtn.setBackgroundColor(Color.parseColor("#10b981"));
        gateBtn.setPadding(dp(28), dp(10), dp(28), dp(10));
        gateBtn.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { onGateClick(); } });
        gate.addView(gateTitle); gate.addView(gateMsg); gate.addView(gateBtn);
    }

    /** "" = لا حجب، "perm" = إذن الموقع ناقص، "off" = GPS مغلق. الحجب فقط لمندوب مسجّل دخوله وصلاحيته ON */
    private String gateNeeded() {
        try {
            SharedPreferences tp = getSharedPreferences(TrackingService.PREFS, MODE_PRIVATE);
            if (tp.getString(TrackingService.K_TOKEN, "").length() < 32) return "";
            if (!tp.getBoolean(TrackingService.K_GPS_ALLOWED, true)) return "";
            if (!has("android.permission.ACCESS_FINE_LOCATION")) return "perm";
            android.location.LocationManager lm = (android.location.LocationManager) getSystemService(Context.LOCATION_SERVICE);
            boolean en = lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER);
            return en ? "" : "off";
        } catch (Throwable t) { return ""; }
    }

    private void updateGate() {
        if (gate == null) return;
        String m = gateNeeded();
        gateMode = m;
        if (m.isEmpty()) { gate.setVisibility(View.GONE); return; }
        if (m.equals("perm")) {
            gateTitle.setText("إذن الموقع مطلوب");
            gateMsg.setText("لا يمكن فتح بيانات الشحنات قبل السماح للتطبيق باستخدام الموقع.");
            gateBtn.setText("السماح بالموقع");
        } else {
            gateTitle.setText("شغّل GPS للمتابعة");
            gateMsg.setText("GPS مغلق على جهازك. لا يمكن فتح بيانات الشحنات قبل تشغيله.");
            gateBtn.setText("تشغيل GPS");
        }
        gate.setVisibility(View.VISIBLE);
    }

    private void onGateClick() {
        try {
            if (gateMode.equals("perm")) {
                if (Build.VERSION.SDK_INT >= 23 && permAsked && !shouldShowRequestPermissionRationale("android.permission.ACCESS_FINE_LOCATION")) {
                    startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                } else {
                    permAsked = true;
                    requestPermissions(new String[]{"android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"}, 79);
                }
            } else if (gateMode.equals("off")) {
                startActivity(new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS));
            }
        } catch (Throwable ignore) {}
    }

    @Override protected void onResume() { super.onResume(); gateH.post(gateTick); }
    @Override protected void onPause() { gateH.removeCallbacks(gateTick); super.onPause(); }

    private Button barButton(String text, String color) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(13);
        b.setAllCaps(false);
        b.setBackgroundColor(Color.parseColor(color));
        b.setMinHeight(0);
        b.setMinimumHeight(dp(36));
        b.setPadding(dp(14), 0, dp(14), 0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36));
        lp.setMargins(dp(4), 0, dp(4), 0);
        b.setLayoutParams(lp);
        return b;
    }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density + 0.5f); }

    // ---------- WebView ----------
    private void setupWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);          // keeps the login (localStorage)
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setBuiltInZoomControls(false);
        s.setSupportZoom(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        CookieManager.getInstance().setAcceptCookie(true);

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return handleUrl(req.getUrl());
            }
            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { errorShown = false; }
            @Override
            public void onPageFinished(WebView v, String url) { v.evaluateJavascript(DOWNLOAD_HOOK, null); }
            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView v, int code, String desc, String failingUrl) {
                if (Build.VERSION.SDK_INT < 23 && failingUrl != null && failingUrl.equals(appUrl) && !errorShown) { errorShown = true; showOffline(); }
            }
            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame() && !errorShown) { errorShown = true; showOffline(); }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    Toast.makeText(MainActivity.this, "تعذّر فتح اختيار الملفات", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        web.setDownloadListener(new android.webkit.DownloadListener() {
            @Override
            public void onDownloadStart(String url, String ua, String cd, String mime, long len) {
                if (url.startsWith("blob:") || url.startsWith("data:")) return; // handled by the JS hook
                try {
                    DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                    String name = URLUtil.guessFileName(url, cd, mime);
                    r.setMimeType(mime);
                    r.addRequestHeader("cookie", CookieManager.getInstance().getCookie(url));
                    r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    r.setDestinationInExternalFilesDir(MainActivity.this, Environment.DIRECTORY_DOWNLOADS, name);
                    ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
                    Toast.makeText(MainActivity.this, "بدأ التحميل: " + name, Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "تعذّر التحميل", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    /** Clears the HTTP cache and reloads, so the newest version of the app is always shown. */
    private void refreshApp(boolean toast) {
        if (appUrl.isEmpty()) { askForUrl(); return; }
        if (!isOnline()) { showOffline(); return; }
        errorShown = false;
        web.clearCache(true);
        Map<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", "no-cache");
        h.put("Pragma", "no-cache");
        web.loadUrl(appUrl, h);
        if (toast) Toast.makeText(this, "جاري تحميل آخر تحديث…", Toast.LENGTH_SHORT).show();
    }

    private void downloadAndInstall(final String url) {
        if (url == null || !url.startsWith("https://github.com/cheekaya9/litemini/releases/")) {
            Toast.makeText(this, "رابط التحديث غير صالح", Toast.LENGTH_LONG).show();
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "فعّل «السماح بالتثبيت من هذا المصدر» ثم ارجع واضغط تثبيت مرة أخرى", Toast.LENGTH_LONG).show();
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) { }
            return;
        }
        Toast.makeText(this, "جاري تنزيل التحديث…", Toast.LENGTH_LONG).show();
        new Thread(new Runnable() {
            public void run() {
                try {
                    File dir = new File(getCacheDir(), "updates");
                    dir.mkdirs();
                    final File f = new File(dir, "liteelsayed.apk");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(30000);
                    c.setInstanceFollowRedirects(true);
                    if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
                    InputStream in = c.getInputStream();
                    FileOutputStream out = new FileOutputStream(f);
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    out.close();
                    in.close();
                    runOnUiThread(new Runnable() {
                        public void run() {
                            try {
                                Uri apk = Uri.parse("content://" + getPackageName() + ".apkprovider/liteelsayed.apk");
                                Intent i = new Intent(Intent.ACTION_VIEW);
                                i.setDataAndType(apk, "application/vnd.android.package-archive");
                                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(i);
                            } catch (Exception e) {
                                Toast.makeText(MainActivity.this, "تعذّر فتح التثبيت", Toast.LENGTH_LONG).show();
                            }
                        }
                    });
                } catch (Exception e) {
                    runOnUiThread(new Runnable() { public void run() { Toast.makeText(MainActivity.this, "تعذّر تنزيل التحديث، حاول لاحقاً", Toast.LENGTH_LONG).show(); } });
                }
            }
        }).start();
    }

    private boolean isOnline() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            return cm.getActiveNetworkInfo() != null && cm.getActiveNetworkInfo().isConnected();
        } catch (Exception e) { return true; }
    }

    private boolean handleUrl(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
        if (scheme.equals("blob") || scheme.equals("about") || scheme.equals("data")) return false;
        if (scheme.equals("intent")) {
            try {
                Intent it = Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME);
                it.addCategory(Intent.CATEGORY_BROWSABLE);
                it.setComponent(null);
                it.setSelector(null);
                startActivity(it);
            } catch (ActivityNotFoundException e) {
                Toast.makeText(this, "التطبيق غير مثبت على الجهاز", Toast.LENGTH_SHORT).show();
            } catch (Exception ignored) { }
            return true;
        }
        try {
            Uri base = Uri.parse(appUrl);
            if ((scheme.equals("http") || scheme.equals("https")) && base.getHost() != null
                    && base.getHost().equalsIgnoreCase(u.getHost())) return false;
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase();
            Intent view = new Intent(Intent.ACTION_VIEW, u);
            if (host.equals("api.whatsapp.com") || host.equals("wa.me") || host.endsWith(".whatsapp.com") || host.equals("whatsapp.com")) {
                // نافذة اختيار أندرويد: واتساب / واتساب بيزنس / النسخ المزدوجة
                startActivity(Intent.createChooser(view, "افتح بواسطة"));
            } else {
                startActivity(view);
            }
        } catch (Exception ignored) { }
        return true;
    }

    private void showOffline() {
        new AlertDialog.Builder(this)
                .setTitle("تعذّر الاتصال")
                .setMessage("اتأكد من الإنترنت ثم جرّب تاني.")
                .setPositiveButton("إعادة المحاولة", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) { errorShown = false; refreshApp(false); }
                })
                .setNegativeButton("إغلاق", null)
                .show();
    }

    // ---------- link dialog ----------
    private void askForUrl() {
        final EditText in = new EditText(this);
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        in.setSingleLine(true);
        in.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        in.setText(appUrl.isEmpty() ? DEFAULT_URL : appUrl);
        in.setSelectAllOnFocus(true);
        final AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle("رابط التطبيق")
                .setMessage("اكتب رابط الموقع (أو رابط مستودع GitHub)")
                .setView(in)
                .setPositiveButton("حفظ وفتح", null)
                .setNegativeButton("إلغاء", null);
        final AlertDialog d = b.create();
        d.setOnShowListener(new DialogInterface.OnShowListener() {
            public void onShow(DialogInterface x) {
                d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() {
                    public void onClick(View v) {
                        String r = normalizeUrl(in.getText().toString());
                        if (r == null) { in.setError("الرابط غير صحيح"); return; }
                        appUrl = r;
                        prefs.edit().putString("url", appUrl).apply();
                        d.dismiss();
                        refreshApp(false);
                    }
                });
            }
        });
        d.show();
    }

    /** https link, or a github.com/owner/repo link converted to its GitHub Pages address. */
    static String normalizeUrl(String in) {
        String s = in == null ? "" : in.trim();
        if (s.isEmpty() || s.contains(" ")) return null;
        if (!s.matches("^[a-zA-Z][a-zA-Z0-9+.-]*://.*")) s = "https://" + s;
        Uri u = Uri.parse(s);
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase();
        if (!(s.startsWith("https://") || s.startsWith("http://")) || !host.contains(".")) return null;
        if (host.equals("github.com") || host.equals("www.github.com")) {
            java.util.List<String> parts = new java.util.ArrayList<String>();
            for (String seg : u.getPathSegments()) if (!seg.isEmpty()) parts.add(seg);
            if (parts.size() < 2) return null;
            String owner = parts.get(0).toLowerCase();
            String repo = parts.get(1).replaceAll("(?i)\\.git$", "");
            String pages = owner + ".github.io";
            return repo.equalsIgnoreCase(pages) ? "https://" + pages + "/" : "https://" + pages + "/" + repo + "/";
        }
        String out = u.buildUpon().fragment(null).build().toString();
        if (u.getPath() == null || u.getPath().isEmpty()) out += "/";
        return out;
    }

    // ---------- file chooser result ----------
    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE && fileCallback != null) {
            Uri[] r = null;
            if (res == RESULT_OK && data != null) r = WebChromeClient.FileChooserParams.parseResult(res, data);
            fileCallback.onReceiveValue(r);
            fileCallback = null;
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK && gate != null && gate.getVisibility() == View.VISIBLE) { moveTaskToBack(true); return true; }
        if (code == KeyEvent.KEYCODE_BACK && web.canGoBack()) { web.goBack(); return true; }
        return super.onKeyDown(code, e);
    }

    // ---------- saving files produced by the page (Excel / zip via blob:) ----------
    /** Page -> app: hands over files that the page creates in memory (blob:) so they can be saved. */
    private static final String DOWNLOAD_HOOK =
        "(function(){if(window.__dlHook)return;window.__dlHook=1;" +
        "function send(a){try{var h=a.href;var name=a.download||'file';" +
        "fetch(h).then(function(r){return r.blob();}).then(function(b){var fr=new FileReader();" +
        "fr.onloadend=function(){var d=String(fr.result);AndroidBridge.saveFile(name,b.type||'application/octet-stream',d.substring(d.indexOf(',')+1));};" +
        "fr.readAsDataURL(b);});}catch(e){}}" +
        "function isDl(a){return a&&a.download!==undefined&&a.hasAttribute&&a.hasAttribute('download')&&/^(blob:|data:)/.test(a.href||'');}" +
        "var oc=HTMLAnchorElement.prototype.click;" +
        "HTMLAnchorElement.prototype.click=function(){if(isDl(this)){send(this);return;}return oc.apply(this,arguments);};" +
        "document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a'):null;" +
        "if(isDl(a)){e.preventDefault();send(a);}},true);})();";

    private class Bridge {
        /** رقم إصدار التطبيق المثبّت (للمقارنة بآخر إصدار) */
        @JavascriptInterface
        public int getVersionCode() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; } catch (Exception e) { return 0; }
        }
        /** ينزّل APK جديد ثم يفتح نافذة التثبيت (فوق النسخة الحالية بنفس المفتاح) */
        @JavascriptInterface
        public void installApk(final String url) {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.downloadAndInstall(url); } });
        }
        /** يُستدعى من الصفحة (زر التحديث): يمسح الكاش ويعيد التحميل لآخر نسخة */
        @JavascriptInterface
        public void refreshApp() {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.refreshApp(true); } });
        }
        /** يبدأ تتبع الموقع في الخلفية (للمندوب فقط): الرابط = دالة rep-track والتوكن الخاص بالجهاز */
        @JavascriptInterface
        public void startTracking(final String url, final String token) {
            if (url == null || token == null || token.length() < 32 || !url.startsWith("https://")) return;
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.beginTracking(url, token); } });
        }
        @JavascriptInterface
        public void stopTracking() {
            runOnUiThread(new Runnable() { public void run() { pendingUrl = null; pendingToken = null; TrackingService.stop(MainActivity.this); } });
        }
        @JavascriptInterface
        public boolean isTracking() {
            return getSharedPreferences(TrackingService.PREFS, MODE_PRIVATE).getString(TrackingService.K_TOKEN, "").length() >= 32;
        }
        @JavascriptInterface
        public void saveFile(final String name, final String mime, final String base64) {
            runOnUiThread(new Runnable() { public void run() { storeFile(name, mime, base64); } });
        }
    }

    private String pendingUrl, pendingToken;

    private boolean has(String perm) {
        return Build.VERSION.SDK_INT < 23 || checkSelfPermission(perm) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** يشغّل خدمة التتبع إن كان إذن الموقع ممنوحًا، وإلا يطلبه ثم يكمل تلقائيًا */
    private void beginTracking(String url, String token) {
        pendingUrl = url; pendingToken = token;
        if (!has("android.permission.ACCESS_FINE_LOCATION")) {
            if (Build.VERSION.SDK_INT >= 23) requestPermissions(new String[]{"android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"}, 77);
            return;
        }
        try { TrackingService.start(this, url, token); } catch (Throwable t) { return; }
        pendingUrl = null; pendingToken = null;
        askBackgroundAndBattery();
    }

    /** «السماح طوال الوقت» (أندرويد 10+) واستثناء التطبيق من توفير البطارية: يُطلبان مرة واحدة فقط */
    private void askBackgroundAndBattery() {
        if (Build.VERSION.SDK_INT >= 29 && !has("android.permission.ACCESS_BACKGROUND_LOCATION")
                && !prefs.getBoolean("bgAsked", false)) {
            prefs.edit().putBoolean("bgAsked", true).apply();
            requestPermissions(new String[]{"android.permission.ACCESS_BACKGROUND_LOCATION"}, 78);
            return;
        }
        askBatteryExemption();
    }

    private void askBatteryExemption() {
        try {
            if (Build.VERSION.SDK_INT >= 23 && !prefs.getBoolean("batAsked", false)) {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                if (!pm.isIgnoringBatteryOptimizations(getPackageName())) {
                    prefs.edit().putBoolean("batAsked", true).apply();
                    Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                }
            }
        } catch (Throwable ignore) {}
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == 77 && pendingUrl != null && has("android.permission.ACCESS_FINE_LOCATION")) {
            beginTracking(pendingUrl, pendingToken);
        } else if (code == 78) {
            askBatteryExemption();
        }
    }

    private void storeFile(String name, String mime, String base64) {
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            Uri uri = null;
            String where;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new Exception("insert failed");
                OutputStream os = getContentResolver().openOutputStream(uri);
                os.write(bytes);
                os.close();
                where = "مجلد التنزيلات (Downloads)";
            } else {
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) dir = getFilesDir();
                dir.mkdirs();
                File f = new File(dir, safe);
                FileOutputStream os = new FileOutputStream(f);
                os.write(bytes);
                os.close();
                where = f.getParent();
            }
            final Uri openUri = uri;
            final String openMime = mime;
            AlertDialog.Builder b = new AlertDialog.Builder(this)
                    .setTitle("تم حفظ الملف")
                    .setMessage(safe + "\n\n" + where)
                    .setNegativeButton("تم", null);
            if (openUri != null) {
                b.setPositiveButton("فتح", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        try {
                            Intent i = new Intent(Intent.ACTION_VIEW);
                            i.setDataAndType(openUri, openMime);
                            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(i);
                        } catch (Exception e) {
                            Toast.makeText(MainActivity.this, "لا يوجد تطبيق لفتح هذا الملف", Toast.LENGTH_SHORT).show();
                        }
                    }
                });
            }
            b.show();
        } catch (Exception e) {
            new AlertDialog.Builder(this).setTitle("تعذّر حفظ الملف")
                    .setMessage("جرّب تاني، واتأكد إن فيه مساحة فاضية.").setPositiveButton("حسنًا", null).show();
        }
    }
}
