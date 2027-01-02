package com.roa.organizador;

import android.accessibilityservice.AccessibilityService;
import android.annotation.TargetApi;
import android.graphics.Bitmap;
import android.os.Build;
import android.util.Base64;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.Executors;

/**
 * Deja que Aries vea la pantalla cuando se lo piden: toma UNA captura y la entrega a la app.
 * No lee eventos, no toca nada y no guarda la imagen.
 */
public class ScreenService extends AccessibilityService {
    interface Done { void ok(String b64); void error(String msg); }
    static volatile ScreenService instance;

    @Override protected void onServiceConnected() { instance = this; }
    @Override public boolean onUnbind(android.content.Intent i) { instance = null; return super.onUnbind(i); }
    @Override public void onDestroy() { instance = null; super.onDestroy(); }
    @Override public void onAccessibilityEvent(AccessibilityEvent e) {}
    @Override public void onInterrupt() {}

    @TargetApi(30)
    void grab(Done done) {
        if (Build.VERSION.SDK_INT < 30) { done.error("Esta versión de Android no permite ver la pantalla."); return; }
        takeScreenshot(Display.DEFAULT_DISPLAY, Executors.newSingleThreadExecutor(), new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult r) {
                try {
                    Bitmap hw = Bitmap.wrapHardwareBuffer(r.getHardwareBuffer(), r.getColorSpace());
                    Bitmap b = hw.copy(Bitmap.Config.ARGB_8888, false);
                    r.getHardwareBuffer().close();
                    float k = Math.min(1f, 1600f / Math.max(b.getWidth(), b.getHeight()));
                    if (k < 1f) b = Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * k), Math.round(b.getHeight() * k), true);
                    ByteArrayOutputStream o = new ByteArrayOutputStream();
                    b.compress(Bitmap.CompressFormat.JPEG, 82, o);
                    done.ok(Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP));
                } catch (Throwable e) { done.error("No pude leer la captura de la pantalla."); }
            }
            @Override public void onFailure(int code) {
                // 6 = ventana protegida (bancos, claves); 3 = muy seguidas
                done.error(code == 6 ? "Esa app no deja que nadie vea su pantalla." : code == 3 ? "Espera un segundo y pídemelo otra vez." : "Android no me dejó ver la pantalla.");
            }
        });
    }
}
