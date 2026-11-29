package com.example.gpsart;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Locale;

/**
 * Keeps recording GPS while the screen is off. Android requires a foreground service with an
 * ongoing notification for this; the notification also lets the person lift or lower the pen.
 * It is started from the visible app, so "while using the app" location permission is enough.
 */
public class TrackService extends Service implements LocationListener {
    static final String ACTION_START = "com.example.gpsart.track.START";
    static final String ACTION_PEN = "com.example.gpsart.track.PEN";
    static final String EXTRA_PEN = "pen";
    /** Test readings from DebugFixReceiver; ignored unless this is a debug build. */
    static final String ACTION_DEBUG_FIX = "com.example.gpsart.track.DEBUG_FIX";
    private static final String TAG = "GPSArtTrack";
    private static final String CHANNEL = "recording";
    private static final int NOTIFICATION_ID = 4711;
    // Same rules as acceptFixes() and LIMITS in the web app; only used for the distance in the notification.
    private static final float MAX_ACCURACY_M = 20f;

    private static volatile boolean running;

    private HandlerThread thread;
    private LocationManager locationManager;
    private PowerManager.WakeLock wakeLock;
    private long lastNotified;
    private boolean gpsOff;
    private double drawnM;
    private boolean haveLast;
    private double lastLat;
    private double lastLng;
    private long lastT;
    private boolean lastPen;
    private float minStepM = 3f;
    private float maxSpeedMs = 12f;

    static boolean isRunning() {
        return running;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        TrackStore store = TrackStore.get(this);
        if (intent != null && ACTION_PEN.equals(intent.getAction())) {
            store.setPen(intent.getBooleanExtra(EXTRA_PEN, true));
            if (running) notifyNow();
            return START_STICKY;
        }
        if (intent != null && ACTION_DEBUG_FIX.equals(intent.getAction())) {
            boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (!running) {
                stopSelf();
                return START_NOT_STICKY;
            }
            if (debuggable) injectTestReading(intent);
            return START_STICKY;
        }
        // A start from the app, or a restart by the system after the app was killed (intent == null).
        if (store.sid() == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), type);
        } catch (RuntimeException e) {
            // Newer Android may refuse a restart from the background; the app offers to carry on when opened.
            Log.w(TAG, "cannot record in the foreground", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!running) startTracking(store);
        return START_STICKY;
    }

    @SuppressLint("MissingPermission") // TrackPlugin.start checks precise location before starting
    private void startTracking(TrackStore store) {
        String mode = store.mode();
        minStepM = "car".equals(mode) ? 8f : "bike".equals(mode) ? 4f : 3f;
        maxSpeedMs = "car".equals(mode) ? 60f : "bike".equals(mode) ? 25f : 12f;
        restoreDistance(store);
        thread = new HandlerThread("gps-art-track");
        thread.start();
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        try {
            locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, thread.getLooper());
        } catch (RuntimeException e) {
            Log.w(TAG, "cannot request GPS updates", e);
            stopSelf();
            return;
        }
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gpsart:track");
        wakeLock.acquire(8 * 60 * 60 * 1000L); // safety limit: 8 hours
        running = true;
        Log.i(TAG, "recording started, " + store.size() + " points so far");
    }

    @Override
    public void onLocationChanged(Location loc) {
        TrackStore store = TrackStore.get(this);
        boolean pen = store.pen();
        store.add(loc);
        count(loc.getLatitude(), loc.getLongitude(), loc.hasAccuracy() ? loc.getAccuracy() : 9999f, loc.getTime(), pen);
        gpsOff = false;
        if (SystemClock.elapsedRealtime() - lastNotified > 5000) notifyNow();
    }

    private void injectTestReading(Intent intent) {
        try {
            Location loc = new Location(LocationManager.GPS_PROVIDER);
            loc.setLatitude(Double.parseDouble(intent.getStringExtra("lat")));
            loc.setLongitude(Double.parseDouble(intent.getStringExtra("lng")));
            String acc = intent.getStringExtra("acc");
            loc.setAccuracy(acc != null ? Float.parseFloat(acc) : 5f);
            loc.setTime(System.currentTimeMillis());
            onLocationChanged(loc);
        } catch (RuntimeException e) {
            Log.w(TAG, "bad test reading", e);
        }
    }

    @Override
    public void onProviderDisabled(String provider) {
        gpsOff = true;
        notifyNow();
    }

    @Override
    public void onProviderEnabled(String provider) {
        gpsOff = false;
        notifyNow();
    }

    @Override
    @Deprecated
    public void onStatusChanged(String provider, int status, Bundle extras) {
        // required before Android 11, unused
    }

    private synchronized void count(double lat, double lng, float acc, long t, boolean pen) {
        if (acc > MAX_ACCURACY_M) return;
        if (haveLast) {
            float[] d = new float[1];
            Location.distanceBetween(lastLat, lastLng, lat, lng, d);
            double dt = (t - lastT) / 1000.0;
            if (pen == lastPen && d[0] < minStepM) return;
            if (dt <= 0 || d[0] / dt > maxSpeedMs) return;
            if (pen && lastPen) drawnM += d[0];
        }
        haveLast = true;
        lastLat = lat;
        lastLng = lng;
        lastT = t;
        lastPen = pen;
    }

    /** After a restart, recount the distance from the points already stored. */
    private void restoreDistance(TrackStore store) {
        drawnM = 0;
        haveLast = false;
        for (String line : store.since(0)) {
            try {
                JSONObject o = new JSONObject(line);
                count(o.getDouble("lat"), o.getDouble("lng"), (float) o.getDouble("acc"), o.getLong("t"), o.getBoolean("pen"));
            } catch (JSONException ignored) {
                // skip a damaged line
            }
        }
    }

    private synchronized void notifyNow() {
        lastNotified = SystemClock.elapsedRealtime();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        try {
            nm.notify(NOTIFICATION_ID, buildNotification());
        } catch (SecurityException e) {
            // notifications not allowed (Android 13+): recording still runs
        }
    }

    private Notification buildNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Walk recording", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while a walk is being drawn with GPS");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        TrackStore store = TrackStore.get(this);
        boolean pen = store.pen();
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent toggle = new Intent(this, TrackService.class).setAction(ACTION_PEN).putExtra(EXTRA_PEN, !pen);
        PendingIntent togglePi = PendingIntent.getService(this, 1, toggle, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String title = gpsOff ? "Location is off: turn it on to keep drawing" : pen ? "Drawing with GPS" : "Pen up: walking without drawing";
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_track)
            .setContentTitle(title)
            .setContentText(String.format(Locale.US, "%.2f km drawn", drawnM / 1000))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setWhen(store.startedAt())
            .setContentIntent(content)
            .addAction(0, pen ? "Lift pen" : "Pen down", togglePi)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (locationManager != null) locationManager.removeUpdates(this);
        if (thread != null) thread.quitSafely();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        Log.i(TAG, "recording stopped");
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
