package com.example.gpsart;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TrackPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
