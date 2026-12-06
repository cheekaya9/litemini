package com.litemini.shipments;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.CallLog;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Foreground service: records the rep's position about once a minute (even with the screen off / app in background)
 * and uploads batches to the rep-track edge function using a per-device token. Points that could not be sent
 * (no network) stay in a small queue and are sent later.
 */
public class TrackingService extends Service {
    static final String PREFS = "tracking";
    static final String K_URL = "url", K_TOKEN = "token", K_QUEUE = "queue";
    private static final long INTERVAL_MS = 60 * 1000L;
    private static final int MAX_QUEUE = 500;
    private static final String CHANNEL = "tracking";
    private static final String CH_SHIP = "shipments";
    private static final String K_NID = "nid";           // last shipment-notification id already shown (-1 = not initialised)
    private static final long NOTIF_EVERY_MS = 30 * 1000L;
    private long lastNotifPoll = 0;
    private int notifSeq = 9000;
    // call-log sync (proof that the rep really phoned the customer): only calls to numbers of the rep's own shipments are uploaded
    static final String K_GPS_ALLOWED = "gpsAllowed";   // يقرؤها MainActivity لحجب الشاشة حتى يشغّل المندوب GPS
    private static final String CH_GPS = "gpsalert";
    private long lastGpsAlert = 0;
    private boolean gpsAlerted = false;
    private static final String K_CALLTS = "callts", K_CALLSENT = "callsent";
    private static final long CALL_EVERY_MS = 60 * 1000L;
    private long lastCallSync = 0, numbersAt = 0;
    private java.util.HashSet<String> numbers = new java.util.HashSet<String>();

    private LocationManager lm;
    private SharedPreferences sp;
    private PowerManager.WakeLock wl;
    private Handler main;
    private Thread uploader;
    private volatile boolean running = false;
    private volatile boolean gpsOn = true;           // مدير النظام يستطيع إيقاف GPS لهذا المندوب
    private boolean updatesOn = false;
    private Location last;

    private final LocationListener listener = new LocationListener() {
        @Override public void onLocationChanged(Location l) { onFix(l); }
        @Override public void onStatusChanged(String p, int s, Bundle e) {}
        @Override public void onProviderEnabled(String p) {}
        @Override public void onProviderDisabled(String p) {}
    };

    public static void start(Context c, String url, String token) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(K_URL, url).putString(K_TOKEN, token).apply();
        Intent i = new Intent(c, TrackingService.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }

    public static void stop(Context c) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(K_TOKEN).remove(K_QUEUE).remove(K_NID).remove(K_CALLTS).remove(K_CALLSENT).apply();
        c.stopService(new Intent(c, TrackingService.class));
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        gpsOn = sp.getBoolean(K_GPS_ALLOWED, true);
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        main = new Handler(Looper.getMainLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (sp.getString(K_TOKEN, "").length() < 32) { stopSelf(); return START_NOT_STICKY; }
        startForeground(4711, buildNotification());
        if (running) return START_STICKY;
        running = true;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "liteelsayed:tracking");
            wl.setReferenceCounted(false);
            wl.acquire();
        } catch (Throwable ignore) {}
        try {
            // first position right away (last known), then updates about every minute
            Location best = startUpdates();
            if (best != null && System.currentTimeMillis() - best.getTime() < 5 * 60 * 1000L) onFix(best);
        } catch (Throwable ignore) {}
        startUploader();
        try { registerReceiver(provRx, new android.content.IntentFilter(LocationManager.PROVIDERS_CHANGED_ACTION)); } catch (Throwable ignore) {}
        checkDevice();
        return START_STICKY;
    }

    /** حالة GPS على الجهاز: on / off / noperm */
    private String devState() {
        try {
            if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") != android.content.pm.PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION") != android.content.pm.PackageManager.PERMISSION_GRANTED) return "noperm";
            boolean en = lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            return en ? "on" : "off";
        } catch (Throwable t) { return "on"; }
    }

    private final android.content.BroadcastReceiver provRx = new android.content.BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { checkDevice(); }
    };

    /** (على الخيط الرئيسي) إن أُغلق GPS والمدير سامح بالتتبع: إشعار عاجل يتكرر كل 5 دقائق، وعند إعادة تشغيله يُستأنف التتبع */
    private void checkDevice() {
        if (!running) return;
        if (!gpsOn) { cancelGpsAlert(); return; }
        String st = devState();
        if ("on".equals(st)) {
            if (gpsAlerted) {
                cancelGpsAlert();
                stopUpdates();
                Location b = startUpdates();
                if (b != null && System.currentTimeMillis() - b.getTime() < 5 * 60 * 1000L) onFix(b);
            } else if (!updatesOn) {
                Location b = startUpdates();
                if (b != null && System.currentTimeMillis() - b.getTime() < 5 * 60 * 1000L) onFix(b);
            }
        } else {
            if (updatesOn) stopUpdates();
            long now = System.currentTimeMillis();
            if (!gpsAlerted || now - lastGpsAlert > 5 * 60 * 1000L) { lastGpsAlert = now; gpsAlerted = true; showGpsAlert(st); }
        }
    }

    private void cancelGpsAlert() {
        if (!gpsAlerted) return;
        gpsAlerted = false;
        try { ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).cancel(4712); } catch (Throwable ignore) {}
    }

    private void showGpsAlert(String st) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH_GPS) == null) {
                NotificationChannel ch = new NotificationChannel(CH_GPS, "تنبيه إغلاق GPS", NotificationManager.IMPORTANCE_HIGH);
                ch.enableVibration(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
            boolean noperm = "noperm".equals(st);
            Intent open = noperm ? new Intent(this, MainActivity.class) : new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int fl = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getActivity(this, 4712, open, fl);
            String text = noperm ? "إذن الموقع مسحوب — اضغط لفتح التطبيق وتفعيله" : "GPS مغلق على جهازك — اضغط لتشغيله الآن";
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH_GPS) : new Notification.Builder(this);
            b.setContentTitle("⚠ تتبع الموقع متوقف").setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
                    .setSmallIcon(android.R.drawable.ic_dialog_alert).setOngoing(true).setContentIntent(pi)
                    .setVisibility(Notification.VISIBILITY_PUBLIC);
            if (Build.VERSION.SDK_INT < 26) { b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL); }
            nm.notify(4712, b.build());
        } catch (Throwable ignore) {}
    }

    /** يسجّل تحديثات الموقع ويرجع آخر موقع معروف */
    private Location startUpdates() {
        Location best = null;
        if (updatesOn) return null;
        updatesOn = true;
        for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            try {
                if (lm.isProviderEnabled(p)) {
                    Location l = lm.getLastKnownLocation(p);
                    if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                    lm.requestLocationUpdates(p, INTERVAL_MS, 0f, listener, Looper.getMainLooper());
                }
            } catch (SecurityException se) { /* permission missing */ } catch (Throwable ignore) {}
        }
        return best;
    }

    private void stopUpdates() {
        updatesOn = false;
        try { lm.removeUpdates(listener); } catch (Throwable ignore) {}
    }

    /** يطبّق إعداد المدير: OFF = إيقاف التتبع ومسح الطابور، ON = إعادة التشغيل */
    private void applyGps(final boolean on) {
        if (on == gpsOn) return;
        gpsOn = on;
        sp.edit().putBoolean(K_GPS_ALLOWED, on).apply();
        if (!on) synchronized (this) { sp.edit().remove(K_QUEUE).apply(); }
        main.post(new Runnable() { public void run() {
            if (!running) return;
            if (on) { Location b = startUpdates(); if (b != null && System.currentTimeMillis() - b.getTime() < 5 * 60 * 1000L) onFix(b); }
            else stopUpdates();
        } });
    }

    private Notification buildNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "تتبع الموقع", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int fl = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, fl);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setContentTitle("liteelsayed").setContentText("تتبع الموقع يعمل").setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true).setContentIntent(pi);
        return b.build();
    }

    private void onFix(Location l) {
        if (l == null || !gpsOn) return;
        // ignore very inaccurate fixes and fixes older than 5 min
        if (l.hasAccuracy() && l.getAccuracy() > 200f) return;
        if (System.currentTimeMillis() - l.getTime() > 5 * 60 * 1000L) return;
        // two providers may report together: keep at least ~25 s between stored points
        if (last != null && Math.abs(l.getTime() - last.getTime()) < 25000L) return;
        last = l;
        try {
            JSONObject o = new JSONObject();
            o.put("lat", l.getLatitude());
            o.put("lng", l.getLongitude());
            o.put("t", l.getTime());
            o.put("b", battery());
            synchronized (this) {
                JSONArray q = loadQueue();
                q.put(o);
                if (q.length() > MAX_QUEUE) {
                    JSONArray n = new JSONArray();
                    for (int i = q.length() - MAX_QUEUE; i < q.length(); i++) n.put(q.get(i));
                    q = n;
                }
                sp.edit().putString(K_QUEUE, q.toString()).apply();
            }
        } catch (Throwable ignore) {}
        synchronized (this) { notifyAll(); }
    }

    private int battery() {
        try {
            Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int lv = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), sc = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            return lv < 0 ? -1 : Math.round(lv * 100f / sc);
        } catch (Throwable t) { return -1; }
    }

    private JSONArray loadQueue() {
        try { return new JSONArray(sp.getString(K_QUEUE, "[]")); } catch (Throwable t) { return new JSONArray(); }
    }

    private void startUploader() {
        uploader = new Thread(new Runnable() {
            public void run() {
                while (running) {
                    try {
                        synchronized (TrackingService.this) { TrackingService.this.wait(20000L); }
                        flush();
                        main.post(new Runnable() { public void run() { checkDevice(); } });
                        if (System.currentTimeMillis() - lastNotifPoll >= NOTIF_EVERY_MS) { lastNotifPoll = System.currentTimeMillis(); pollNotifications(); }
                        if (System.currentTimeMillis() - lastCallSync >= CALL_EVERY_MS) { lastCallSync = System.currentTimeMillis(); syncCalls(); }
                    } catch (InterruptedException e) { return; } catch (Throwable ignore) {}
                }
            }
        });
        uploader.start();
    }

    private void flush() {
        JSONArray batch;
        synchronized (this) {
            JSONArray q = loadQueue();
            if (q.length() == 0) return;
            batch = new JSONArray();
            for (int i = 0; i < q.length() && i < 100; i++) { try { batch.put(q.get(i)); } catch (Throwable ignore) {} }
        }
        String url = sp.getString(K_URL, ""), token = sp.getString(K_TOKEN, "");
        if (url.length() == 0 || token.length() < 32) return;
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            body.put("action", "upload");
            body.put("token", token);
            body.put("points", batch);
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            OutputStream os = c.getOutputStream();
            os.write(body.toString().getBytes("UTF-8"));
            os.close();
            int code = c.getResponseCode();
            if (code == 200) {
                try { java.io.InputStream is = c.getInputStream(); java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[1024]; int n; while ((n = is.read(buf)) > 0) bo.write(buf, 0, n); JSONObject jr = new JSONObject(bo.toString("UTF-8")); if (jr.has("gps")) applyGps(jr.optBoolean("gps", true)); } catch (Throwable ignore) {}
                synchronized (this) {
                    JSONArray q = loadQueue();
                    JSONArray rest = new JSONArray();
                    for (int i = batch.length(); i < q.length(); i++) rest.put(q.get(i));
                    sp.edit().putString(K_QUEUE, rest.toString()).apply();
                }
            } else if (code == 401 || code == 403) {
                // token revoked / account disabled: stop tracking for good
                sp.edit().remove(K_TOKEN).remove(K_QUEUE).apply();
                main.post(new Runnable() { public void run() { stopSelf(); } });
            }
        } catch (Throwable ignore) {
            // offline: keep the queue, try again later
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ===== call log: upload calls made/received with the customers of this rep's shipments =====
    private static String d10(String x) {
        if (x == null) return "";
        String d = x.replaceAll("\\D", "");
        return d.length() > 10 ? d.substring(d.length() - 10) : d;
    }

    private void syncCalls() {
        try {
            if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission("android.permission.READ_CALL_LOG") != PackageManager.PERMISSION_GRANTED) return;
            String token = sp.getString(K_TOKEN, "");
            if (sp.getString(K_URL, "").length() == 0 || token.length() < 32) return;
            long now = System.currentTimeMillis();
            // numbers of the rep's own shipments (refreshed every 5 minutes)
            if (numbers.isEmpty() || now - numbersAt > 5 * 60 * 1000L) {
                JSONObject rq = new JSONObject();
                rq.put("action", "call_numbers");
                rq.put("token", token);
                JSONObject r = callTrack(rq);
                if (r == null) return;
                JSONArray a = r.optJSONArray("numbers");
                java.util.HashSet<String> h = new java.util.HashSet<String>();
                if (a != null) for (int i = 0; i < a.length(); i++) h.add(a.optString(i));
                numbers = h;
                numbersAt = now;
            }
            if (numbers.isEmpty()) return;
            // look back 3 h from the last successful sync (a long call is written to the log only when it ends)
            long last = sp.getLong(K_CALLTS, now - 12 * 3600 * 1000L);
            long since = Math.max(last - 3 * 3600 * 1000L, now - 30L * 86400 * 1000L);
            JSONArray sentKeys;
            try { sentKeys = new JSONArray(sp.getString(K_CALLSENT, "[]")); } catch (Throwable t) { sentKeys = new JSONArray(); }
            java.util.HashSet<String> sent = new java.util.HashSet<String>();
            JSONArray keep = new JSONArray();
            for (int i = 0; i < sentKeys.length(); i++) {
                String k = sentKeys.optString(i);
                long kt = 0; try { kt = Long.parseLong(k.substring(0, k.indexOf('|'))); } catch (Throwable ignore) {}
                if (kt > now - 24 * 3600 * 1000L) { sent.add(k); keep.put(k); }
            }
            JSONArray calls = new JSONArray();
            java.util.ArrayList<String> newKeys = new java.util.ArrayList<String>();
            Cursor c = null;
            try {
                c = getContentResolver().query(CallLog.Calls.CONTENT_URI,
                        new String[]{CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION},
                        CallLog.Calls.DATE + " > ?", new String[]{String.valueOf(since)}, CallLog.Calls.DATE + " ASC");
                while (c != null && c.moveToNext() && calls.length() < 100) {
                    String num = c.getString(0);
                    int type = c.getInt(1);
                    long date = c.getLong(2);
                    long dur = c.getLong(3);
                    if (num == null || !numbers.contains(d10(num))) continue;   // personal calls are never read further
                    String t = type == CallLog.Calls.OUTGOING_TYPE ? "outgoing" : type == CallLog.Calls.INCOMING_TYPE ? "incoming"
                            : type == CallLog.Calls.MISSED_TYPE ? "missed" : type == 5 ? "rejected" : null;
                    if (t == null) continue;
                    String key = date + "|" + d10(num);
                    if (sent.contains(key)) continue;
                    JSONObject o = new JSONObject();
                    o.put("number", num); o.put("type", t); o.put("t", date); o.put("d", dur);
                    calls.put(o);
                    newKeys.add(key);
                }
            } finally { if (c != null) c.close(); }
            if (calls.length() > 0) {
                JSONObject rq = new JSONObject();
                rq.put("action", "calls");
                rq.put("token", token);
                rq.put("calls", calls);
                JSONObject r = callTrack(rq);
                if (r == null || !r.optBoolean("ok", false)) return;      // try again next minute
                for (String k : newKeys) keep.put(k);
                sp.edit().putString(K_CALLSENT, keep.toString()).apply();
            }
            sp.edit().putLong(K_CALLTS, now).apply();
        } catch (Throwable ignore) {}
    }

    // ===== shipment notifications (new / status change / edit) shown even when the app is closed or the screen is off =====
    private JSONObject callTrack(JSONObject body) {
        String url = sp.getString(K_URL, "");
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            OutputStream os = c.getOutputStream();
            os.write(body.toString().getBytes("UTF-8"));
            os.close();
            int code = c.getResponseCode();
            if (code == 401 || code == 403) {
                sp.edit().remove(K_TOKEN).remove(K_QUEUE).apply();
                main.post(new Runnable() { public void run() { stopSelf(); } });
                return null;
            }
            if (code != 200) return null;
            java.io.InputStream in = c.getInputStream();
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return new JSONObject(bo.toString("UTF-8"));
        } catch (Throwable t) { return null; } finally { if (c != null) c.disconnect(); }
    }

    private void pollNotifications() {
        String token = sp.getString(K_TOKEN, "");
        if (sp.getString(K_URL, "").length() == 0 || token.length() < 32) return;
        try {
            long nid = sp.getLong(K_NID, -1);
            JSONObject req = new JSONObject();
            req.put("action", "notifications");
            req.put("token", token);
            req.put("gps_state", devState());
            if (nid < 0) {
                req.put("init", true);                      // first run: start from the latest id, don't flood the rep with old ones
                JSONObject r = callTrack(req);
                if (r != null && r.has("gps")) applyGps(r.optBoolean("gps", true));
                if (r != null && r.has("max")) sp.edit().putLong(K_NID, r.getLong("max")).apply();
                return;
            }
            req.put("after", nid);
            JSONObject r = callTrack(req);
            if (r == null) return;
            if (r.has("gps")) applyGps(r.optBoolean("gps", true));
            JSONArray rows = r.optJSONArray("rows");
            if (rows == null || rows.length() == 0) return;
            long maxId = nid;
            for (int i = 0; i < rows.length(); i++) maxId = Math.max(maxId, rows.getJSONObject(i).optLong("id", 0));
            sp.edit().putLong(K_NID, maxId).apply();        // save first: never show the same one twice
            showGrouped(rows);
        } catch (Throwable ignore) {}
    }

    private static String sfx(String d) { return (d == null || d.length() == 0 || "null".equals(d)) ? "" : " — يومية " + d; }
    private static String shortBody(JSONObject o) { return o.optString("body", "").replaceFirst("^الشحنة\\s*", ""); }

    /** same grouping as the in-app panel: same kind + daily => one message; too many groups => one summary */
    private void showGrouped(JSONArray rows) throws Exception {
        java.util.LinkedHashMap<String, java.util.ArrayList<JSONObject>> g = new java.util.LinkedHashMap<String, java.util.ArrayList<JSONObject>>();
        int[] cnt = new int[4]; // new, status, edit, removed
        for (int i = 0; i < rows.length(); i++) {
            JSONObject o = rows.getJSONObject(i);
            String k = o.optString("kind", "edit"), d = o.optString("daily", "");
            String key = k + "|" + d;
            if (!g.containsKey(key)) g.put(key, new java.util.ArrayList<JSONObject>());
            g.get(key).add(o);
            cnt["new".equals(k) ? 0 : "status".equals(k) ? 1 : "removed".equals(k) ? 3 : 2]++;
        }
        java.util.ArrayList<String[]> out = new java.util.ArrayList<String[]>();
        for (java.util.ArrayList<JSONObject> l : g.values()) {
            JSONObject o0 = l.get(0); int n = l.size();
            String k = o0.optString("kind", "edit"), d = o0.optString("daily", "");
            if (n == 1) { out.add(new String[]{o0.optString("title"), o0.optString("body")}); continue; }
            String t, b;
            if ("new".equals(k)) { t = n + " شحنات جديدة" + sfx(d); b = "تمت إضافة " + n + " شحنات جديدة لك. افتح التطبيق لمشاهدتها."; }
            else if ("removed".equals(k)) { t = n + " شحنات سُحبت منك" + sfx(d); b = "لم تعد هذه الشحنات ضمن شحناتك."; }
            else {
                t = "status".equals(k) ? n + " تحديثات على حالة شحناتك" + sfx(d) : n + " شحنات تم تعديلها" + sfx(d);
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < l.size() && i < 3; i++) { if (i > 0) sb.append(" • "); sb.append(shortBody(l.get(i))); }
                if (n > 3) sb.append(" • …");
                b = sb.toString();
            }
            out.add(new String[]{t, b});
        }
        if (out.size() > 3) {
            StringBuilder sb = new StringBuilder();
            if (cnt[0] > 0) sb.append(cnt[0]).append(" شحنة جديدة");
            if (cnt[1] > 0) { if (sb.length() > 0) sb.append(" • "); sb.append(cnt[1]).append(" تغيير حالة"); }
            if (cnt[2] > 0) { if (sb.length() > 0) sb.append(" • "); sb.append(cnt[2]).append(" تعديل بيانات"); }
            if (cnt[3] > 0) { if (sb.length() > 0) sb.append(" • "); sb.append(cnt[3]).append(" سحب"); }
            out.clear();
            out.add(new String[]{rows.length() + " تحديثات على شحناتك", sb + ". افتح التطبيق للتفاصيل."});
        }
        for (String[] m : out) postShipmentNotification(m[0], m[1]);
    }

    private void postShipmentNotification(String title, String text) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH_SHIP) == null) {
                NotificationChannel ch = new NotificationChannel(CH_SHIP, "إشعارات الشحنات", NotificationManager.IMPORTANCE_HIGH);
                ch.enableVibration(true);
                ch.setVibrationPattern(new long[]{0, 300, 200, 300});
                ch.enableLights(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(this, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int fl = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_UPDATE_CURRENT;
            int id = ++notifSeq;
            PendingIntent pi = PendingIntent.getActivity(this, id, open, fl);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH_SHIP) : new Notification.Builder(this);
            b.setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
                    .setSmallIcon(android.R.drawable.ic_dialog_info).setAutoCancel(true).setContentIntent(pi)
                    .setVisibility(Notification.VISIBILITY_PUBLIC).setWhen(System.currentTimeMillis()).setShowWhen(true);
            if (Build.VERSION.SDK_INT < 26) { b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL); }
            if (notifSeq > 9400) notifSeq = 9000;
            nm.notify(id, b.build());
            // wake the screen briefly so the rep notices it
            try {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock w = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "liteelsayed:notify");
                w.acquire(3000L);
            } catch (Throwable ignore) {}
        } catch (Throwable ignore) {}
    }

    @Override
    public void onDestroy() {
        running = false;
        try { unregisterReceiver(provRx); } catch (Throwable ignore) {}
        try { ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).cancel(4712); } catch (Throwable ignore) {}
        try { lm.removeUpdates(listener); } catch (Throwable ignore) {}
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Throwable ignore) {}
        try { if (uploader != null) uploader.interrupt(); } catch (Throwable ignore) {}
        super.onDestroy();
    }
}
