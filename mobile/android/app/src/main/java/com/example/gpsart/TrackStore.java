package com.example.gpsart;

import android.content.Context;
import android.content.SharedPreferences;
import android.location.Location;
import android.os.Build;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * GPS points of the walk being recorded. Each point is appended to a file the moment it
 * arrives, so a crash or a killed app loses nothing; a copy is kept in memory for the app.
 * One walk is active at a time and stays until the app saves it or throws it away.
 */
final class TrackStore {
    private static final String TAG = "GPSArtTrack";
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9-]{1,64}");
    private static TrackStore instance;

    private final Context context;
    private final SharedPreferences prefs;
    private final List<String> lines = new ArrayList<>();
    private String sid;
    private long startedAt;
    private boolean pen = true;
    private String mode = "walk";
    private FileOutputStream out;

    static synchronized TrackStore get(Context c) {
        if (instance == null) instance = new TrackStore(c.getApplicationContext());
        return instance;
    }

    static boolean isSafeId(String id) {
        return id != null && SAFE_ID.matcher(id).matches();
    }

    private TrackStore(Context c) {
        context = c;
        prefs = c.getSharedPreferences("track", Context.MODE_PRIVATE);
        sid = prefs.getString("sid", null);
        startedAt = prefs.getLong("startedAt", 0);
        pen = prefs.getBoolean("pen", true);
        mode = prefs.getString("mode", "walk");
        if (sid != null) readFile();
    }

    synchronized String sid() {
        return sid;
    }

    synchronized long startedAt() {
        return startedAt;
    }

    synchronized boolean pen() {
        return pen;
    }

    /** walk, bike or car: sets which GPS jumps are filtered out. */
    synchronized String mode() {
        return mode;
    }

    synchronized int size() {
        return lines.size();
    }

    /** Start a new walk, or carry on with the one already open. */
    synchronized void begin(String id, long started, boolean penDown, String how) {
        if (!id.equals(sid)) {
            close();
            sid = id;
            startedAt = started;
            lines.clear();
            readFile(); // carrying on with a walk stored earlier
        }
        pen = penDown;
        mode = "bike".equals(how) || "car".equals(how) ? how : "walk";
        prefs.edit().putString("sid", sid).putLong("startedAt", startedAt).putBoolean("pen", pen).putString("mode", mode).apply();
    }

    synchronized void setPen(boolean penDown) {
        pen = penDown;
        prefs.edit().putBoolean("pen", pen).apply();
    }

    synchronized void add(Location loc) {
        if (sid == null) return;
        JSONObject o = new JSONObject();
        try {
            o.put("t", loc.getTime());
            o.put("lat", loc.getLatitude());
            o.put("lng", loc.getLongitude());
            o.put("acc", loc.hasAccuracy() ? loc.getAccuracy() : 9999);
            o.put("spd", loc.hasSpeed() ? loc.getSpeed() : -1);
            o.put("pen", pen);
            o.put("mock", isMock(loc));
        } catch (JSONException e) {
            return;
        }
        String line = o.toString();
        lines.add(line);
        try {
            if (out == null) out = new FileOutputStream(file(sid), true);
            out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (IOException e) {
            Log.w(TAG, "could not save GPS point", e);
        }
    }

    /** Points from index `from` on, as JSON lines. */
    synchronized List<String> since(int from) {
        int start = Math.max(0, Math.min(from, lines.size()));
        return new ArrayList<>(lines.subList(start, lines.size()));
    }

    /** Forget a walk (after the app saved it to the gallery, or threw it away). */
    synchronized void discard(String id) {
        if (id.equals(sid)) {
            close();
            lines.clear();
            sid = null;
            prefs.edit().clear().apply();
        }
        //noinspection ResultOfMethodCallIgnored
        file(id).delete();
    }

    private File file(String id) {
        File dir = new File(context.getFilesDir(), "tracks");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, id + ".jsonl");
    }

    private void readFile() {
        File f = file(sid);
        if (!f.exists()) return;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (line.startsWith("{") && line.endsWith("}")) lines.add(line); // skips a half-written last line
            }
        } catch (IOException e) {
            Log.w(TAG, "could not read stored walk", e);
        }
    }

    private void close() {
        if (out != null) {
            try {
                out.close();
            } catch (IOException ignored) {
                // nothing more to do
            }
        }
        out = null;
    }

    @SuppressWarnings("deprecation")
    private static boolean isMock(Location loc) {
        return Build.VERSION.SDK_INT >= 31 ? loc.isMock() : loc.isFromMockProvider();
    }
}
