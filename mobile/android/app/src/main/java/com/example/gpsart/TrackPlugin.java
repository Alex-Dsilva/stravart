package com.example.gpsart;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import org.json.JSONException;
import org.json.JSONObject;

/** Lets the web app start, follow and stop {@link TrackService}. Types: src/record/track-plugin.ts */
@CapacitorPlugin(
    name = "Track",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
    }
)
public class TrackPlugin extends Plugin {

    private Intent serviceIntent() {
        return new Intent(getContext(), TrackService.class);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String sid = call.getString("sid");
        if (!TrackStore.isSafeId(sid)) {
            call.reject("Invalid walk id", "BAD_ID");
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            call.reject("Precise location is not allowed for this app.", "NO_PERMISSION");
            return;
        }
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null || !lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            call.reject("Location is turned off.", "LOCATION_OFF");
            return;
        }
        Long startedAt = call.getLong("startedAt");
        TrackStore.get(getContext()).begin(sid, startedAt != null ? startedAt : System.currentTimeMillis(), Boolean.TRUE.equals(call.getBoolean("pen", true)), call.getString("mode", "walk"));
        try {
            ContextCompat.startForegroundService(getContext(), serviceIntent().setAction(TrackService.ACTION_START));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Could not start recording: " + e.getMessage(), "START_FAILED");
        }
    }

    /** New points since index `from`, plus the pen state and whether recording is running. */
    @PluginMethod
    public void poll(PluginCall call) {
        TrackStore store = TrackStore.get(getContext());
        String sid = call.getString("sid");
        Integer from = call.getInt("from", 0);
        JSArray fixes = new JSArray();
        if (sid != null && sid.equals(store.sid())) {
            for (String line : store.since(from != null ? from : 0)) {
                try {
                    fixes.put(new JSONObject(line));
                } catch (JSONException ignored) {
                    // skip a damaged line
                }
            }
        }
        JSObject res = new JSObject();
        res.put("fixes", fixes);
        res.put("pen", store.pen());
        res.put("running", TrackService.isRunning());
        call.resolve(res);
    }

    @PluginMethod
    public void setPen(PluginCall call) {
        boolean pen = Boolean.TRUE.equals(call.getBoolean("pen", true));
        TrackStore.get(getContext()).setPen(pen);
        if (TrackService.isRunning()) {
            getContext().startService(serviceIntent().setAction(TrackService.ACTION_PEN).putExtra(TrackService.EXTRA_PEN, pen));
        }
        call.resolve();
    }

    /** Stop recording. The points stay until discard(). */
    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(serviceIntent());
        call.resolve();
    }

    @PluginMethod
    public void discard(PluginCall call) {
        String sid = call.getString("sid");
        if (!TrackStore.isSafeId(sid)) {
            call.reject("Invalid walk id", "BAD_ID");
            return;
        }
        TrackStore store = TrackStore.get(getContext());
        if (sid.equals(store.sid())) getContext().stopService(serviceIntent());
        store.discard(sid);
        call.resolve();
    }

    /** The walk that is open (recording, or stopped but not yet saved), if any. */
    @PluginMethod
    public void active(PluginCall call) {
        TrackStore store = TrackStore.get(getContext());
        JSObject res = new JSObject();
        if (store.sid() != null) {
            res.put("sid", store.sid());
            res.put("startedAt", store.startedAt());
            res.put("pen", store.pen());
            res.put("mode", store.mode());
            res.put("running", TrackService.isRunning());
            res.put("count", store.size());
        }
        call.resolve(res);
    }

    /** Whether Android battery optimisation applies to this app (it can stop recording on some phones). */
    @PluginMethod
    public void batteryInfo(PluginCall call) {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject res = new JSObject();
        res.put("optimized", pm != null && !pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(res);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
