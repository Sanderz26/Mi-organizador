package com.roa.organizador;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Display;

import androidx.core.app.NotificationCompat;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/**
 * Aries ve la pantalla cuando se lo piden: Android pregunta, se toma UNA captura y se deja de compartir enseguida.
 * La imagen no se guarda.
 */
public class ScreenService extends Service {
    interface Done { void ok(String b64); void error(String msg); }
    private static final String CH = "pantalla";
    private static final int NID = 7310;
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static Done waiting;
    private static final Runnable late = () -> fail("No alcancé a ver la pantalla. Pídemelo otra vez.");

    private MediaProjection mp;
    private VirtualDisplay vd;
    private ImageReader reader;
    private Image last;

    static void test(Done d) { waiting = d; }
    /** Pide permiso y toma la captura */
    static void ask(Context c, Done done) {
        main.post(() -> {
            if (waiting != null) fail("Me lo pediste otra vez.");
            waiting = done;
            main.postDelayed(late, 45000);
            try { c.startActivity(new Intent(c, ScreenAsk.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION)); }
            catch (Throwable e) { fail("Android no me dejó pedir permiso para ver la pantalla."); }
        });
    }
    private static Done take() { Done d = waiting; waiting = null; main.removeCallbacks(late); AriesBubble.veil(false); return d; }
    static void fail(String msg) { main.post(() -> { Done d = take(); if (d != null) d.error(msg); }); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(CH, "Aries viendo la pantalla", NotificationManager.IMPORTANCE_LOW);
                ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(ch);
            }
            Notification n = new NotificationCompat.Builder(this, CH).setSmallIcon(R.mipmap.ic_launcher).setContentTitle("Aries está mirando tu pantalla").setPriority(NotificationCompat.PRIORITY_LOW).build();
            if (Build.VERSION.SDK_INT >= 29) startForeground(NID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION); else startForeground(NID, n);
            if (waiting == null) { stopSelf(); return START_NOT_STICKY; }
            AriesBubble.veil(true);
            Intent data = i.getParcelableExtra("data");
            mp = ((MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE)).getMediaProjection(i.getIntExtra("code", 0), data);
            mp.registerCallback(new MediaProjection.Callback() {}, main);
            DisplayMetrics m = new DisplayMetrics();
            ((DisplayManager) getSystemService(DISPLAY_SERVICE)).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(m);
            float k = Math.min(1f, 1600f / Math.max(m.widthPixels, m.heightPixels));
            int w = Math.round(m.widthPixels * k), h = Math.round(m.heightPixels * k);
            reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
            // Se queda siempre con el cuadro más nuevo: los primeros todavía muestran la pregunta de Android
            reader.setOnImageAvailableListener((r) -> {
                try { Image im = r.acquireLatestImage(); if (im != null) { if (last != null) last.close(); last = im; } } catch (Throwable ignored) {}
            }, main);
            vd = mp.createVirtualDisplay("aries", w, h, m.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, main);
            main.postDelayed(() -> finish(w, h), 1000);
        } catch (Throwable e) { android.util.Log.e("ARIESCAP", "x", e); fail("Android no me dejó ver la pantalla."); stopSelf(); }
        return START_NOT_STICKY;
    }

    private void finish(int w, int h) {
        String b64 = null;
        try {
            if (last != null) {
                Image.Plane p = last.getPlanes()[0];
                ByteBuffer buf = p.getBuffer();
                int row = p.getRowStride() / p.getPixelStride();
                Bitmap b = Bitmap.createBitmap(row, h, Bitmap.Config.ARGB_8888);
                b.copyPixelsFromBuffer(buf);
                if (row != w) b = Bitmap.createBitmap(b, 0, 0, w, h);
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                b.compress(Bitmap.CompressFormat.JPEG, 82, o);
                b64 = Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP);
            }
        } catch (Throwable ignored) {}
        Done d = take();
        if (d != null) { if (b64 != null) d.ok(b64); else d.error("No pude leer la captura de la pantalla."); }
        stopSelf();
    }

    @Override public void onDestroy() {
        try { if (last != null) last.close(); } catch (Throwable ignored) {}
        try { if (vd != null) vd.release(); } catch (Throwable ignored) {}
        try { if (reader != null) reader.close(); } catch (Throwable ignored) {}
        try { if (mp != null) mp.stop(); } catch (Throwable ignored) {}
        super.onDestroy();
    }
}
