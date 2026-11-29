package com.example.gpsart;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * DEBUG BUILDS ONLY (src/debug): lets adb feed test GPS readings into a running recording,
 * so recording can be tested without walking outside. Nothing else on the phone is affected.
 *
 * adb shell am broadcast -n com.example.gpsart/.DebugFixReceiver -a com.example.gpsart.DEBUG_FIX \
 *     --es lat 12.9716 --es lng 77.5946 --es acc 5
 */
public class DebugFixReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Intent forward = new Intent(context, TrackService.class).setAction(TrackService.ACTION_DEBUG_FIX).putExtras(intent);
        try {
            context.startService(forward);
        } catch (RuntimeException e) {
            Log.w("GPSArtTrack", "test reading not delivered (is a recording running?)", e);
        }
    }
}
