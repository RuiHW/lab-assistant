package com.labassistant.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LabAndroidPlugin.class);
        super.onCreate(savedInstanceState);
        LabAndroidPlugin.captureIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        LabAndroidPlugin.captureIntent(this, intent);
    }
}
