package com.roa.organizador;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;

/** Ventana invisible que muestra la pregunta de Android para compartir la pantalla */
public class ScreenAsk extends Activity {
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (b != null) return;
        MediaProjectionManager m = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        try {
            startActivityForResult(Build.VERSION.SDK_INT >= 34 ? m.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) : m.createScreenCaptureIntent(), 1);
        } catch (Throwable e) { ScreenService.fail("Android no me dejó pedir permiso para ver la pantalla."); close(); }
    }

    @Override protected void onActivityResult(int req, int code, Intent data) {
        if (code == RESULT_OK && data != null) {
            try {
                Intent i = new Intent(this, ScreenService.class).putExtra("code", code).putExtra("data", data);
                if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
            } catch (Throwable e) { ScreenService.fail("Android no me dejó ver la pantalla."); }
        } else ScreenService.fail("No me diste permiso para ver la pantalla, así que no la miré.");
        close();
    }

    private void close() { finish(); overridePendingTransition(0, 0); }
}
