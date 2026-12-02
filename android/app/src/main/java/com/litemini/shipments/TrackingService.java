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

    private LocationManager lm;
    private SharedPreferences sp;
    private PowerManager.WakeLock wl;
    private Handler main;
    private Thread uploader;
    private volatile boolean running = false;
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
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(K_TOKEN).remove(K_QUEUE).apply();
        c.stopService(new Intent(c, TrackingService.class));
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        sp = getSharedPreferences(PREFS, MODE_PRIVATE);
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
            Location best = null;
            for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                try {
                    if (lm.isProviderEnabled(p)) {
                        Location l = lm.getLastKnownLocation(p);
                        if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                        lm.requestLocationUpdates(p, INTERVAL_MS, 0f, listener, Looper.getMainLooper());
                    }
                } catch (SecurityException se) { /* permission missing */ } catch (Throwable ignore) {}
            }
            if (best != null && System.currentTimeMillis() - best.getTime() < 5 * 60 * 1000L) onFix(best);
        } catch (Throwable ignore) {}
        startUploader();
        return START_STICKY;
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
        if (l == null) return;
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

    @Override
    public void onDestroy() {
        running = false;
        try { lm.removeUpdates(listener); } catch (Throwable ignore) {}
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Throwable ignore) {}
        try { if (uploader != null) uploader.interrupt(); } catch (Throwable ignore) {}
        super.onDestroy();
    }
}
