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
        final java.io.File dir = getExternalFilesDir(null);
        ScreenService.test(new ScreenService.Done() {
            @Override public void ok(String b64) { try (java.io.FileOutputStream o = new java.io.FileOutputStream(new java.io.File(dir, "cap.jpg"))) { o.write(android.util.Base64.decode(b64, 0)); } catch (Exception e) {} android.util.Log.i("ARIESCAP", "OK " + b64.length()); }
            @Override public void error(String m) { android.util.Log.i("ARIESCAP", "ERR " + m); }
        });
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
