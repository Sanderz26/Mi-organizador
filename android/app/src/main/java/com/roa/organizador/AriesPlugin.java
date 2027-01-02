package com.roa.organizador;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Puente entre la app (JavaScript) y el servicio nativo de "Aries" */
@CapacitorPlugin(
    name = "Aries",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class AriesPlugin extends Plugin {
    static volatile AriesPlugin self;

    @Override public void load() {
        self = this;
        AriesService.listener = new AriesService.Listener() {
            @Override public void onWake() { fireWake(false); }
            @Override public void onWakeBubble() {
                bubbleAlive = false;
                JSObject o = new JSObject();
                o.put("bubble", true); o.put("launched", false); o.put("locked", false);
                notifyListeners("wake", o, true);
            }
            @Override public void onStatus(String state, int pct, String reason) {
                JSObject o = new JSObject();
                o.put("state", state); o.put("pct", pct); o.put("reason", reason);
                notifyListeners("status", o);
            }
        };
        if (MainActivity.launchedByAries) fireWake(true);
        if (MainActivity.pendingBubble) { MainActivity.pendingBubble = false; AriesService.Listener l = AriesService.listener; if (l != null) l.onWakeBubble(); }
        if (MainActivity.pendingAlarm != null) fireAlarm(MainActivity.pendingAlarm, true);
    }

    /** La app se cerró (se quitó de recientes): ya no hay quién maneje la conversación */
    @Override protected void handleOnDestroy() {
        if (self == this) self = null;
        super.handleOnDestroy();
    }

    /** launched: la app se abrió desde segundo plano por "Aries" */
    static void fireWake(boolean launched) {
        AriesPlugin p = self;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("launched", launched);
        o.put("locked", p.isLocked());
        p.notifyListeners("wake", o, true);
        if (launched) MainActivity.launchedByAries = false;
    }

    /** La app confirmó que maneja la conversación de la carita chiquita */
    static volatile boolean bubbleAlive = false;

    static void fireBubble(String kind) {
        AriesPlugin p = self;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("kind", kind);
        p.notifyListeners("bubble", o);
    }

    // ---------- Carita chiquita ----------
    @PluginMethod
    public void bubbleState(PluginCall call) {
        bubbleAlive = true;
        String st = call.getString("state", "listening");
        String text = call.getString("text", null);
        getActivity().runOnUiThread(() -> AriesBubble.state(st, text));
        call.resolve();
    }

    @PluginMethod
    public void bubbleHide(PluginCall call) { getActivity().runOnUiThread(AriesBubble::hide); call.resolve(); }

    @PluginMethod
    public void bubbleListen(PluginCall call) {
        bubbleAlive = true;
        call.setKeepAlive(true);
        BubbleEars.listen(getContext().getApplicationContext(), new BubbleEars.Done() {
            @Override public void text(String t) { JSObject o = new JSObject(); o.put("text", t); call.resolve(o); bridge.releaseCall(call); }
            @Override public void audio(String b64) { JSObject o = new JSObject(); o.put("audio", b64); call.resolve(o); bridge.releaseCall(call); }
            @Override public void error(String msg) { call.reject(msg); bridge.releaseCall(call); }
        });
    }

    @PluginMethod
    public void bubbleStopListen(PluginCall call) { BubbleEars.stop(); call.resolve(); }

    // ---------- Reproducir voz (Azure) con la app en segundo plano ----------
    private android.media.MediaPlayer player;
    private PluginCall playCall;

    @PluginMethod
    public void playAudio(PluginCall call) {
        stopPlayer();
        try {
            byte[] data = android.util.Base64.decode(call.getString("b64", ""), android.util.Base64.DEFAULT);
            java.io.File f = new java.io.File(getContext().getCacheDir(), "voz.mp3");
            try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(data); }
            player = new android.media.MediaPlayer();
            player.setAudioAttributes(new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ASSISTANT).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build());
            player.setDataSource(f.getAbsolutePath());
            player.setOnCompletionListener(mp -> finishPlay());
            player.setOnErrorListener((mp, w, e) -> { finishPlay(); return true; });
            player.prepare();
            playCall = call;
            call.setKeepAlive(true);
            player.start();
        } catch (Throwable e) { stopPlayer(); call.reject("No se pudo reproducir la voz"); }
    }

    private void finishPlay() {
        PluginCall c = playCall;
        playCall = null;
        stopPlayer();
        if (c != null) { c.resolve(); bridge.releaseCall(c); }
    }

    private void stopPlayer() {
        if (player != null) { try { player.stop(); } catch (Throwable ignored) {} try { player.release(); } catch (Throwable ignored) {} player = null; }
    }

    @PluginMethod
    public void stopAudio(PluginCall call) { finishPlay(); call.resolve(); }

    static void fireAlarm(String id, boolean launched) {
        AriesPlugin p = self;
        if (p == null) { MainActivity.pendingAlarm = id; return; }
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("launched", launched);
        o.put("locked", p.isLocked());
        o.put("used", AlarmScheduler.used(p.getContext(), id));
        o.put("check", id.equals(AlarmRingService.checkId));
        p.notifyListeners("alarm", o, true);
        if (id.equals(MainActivity.pendingAlarm)) MainActivity.pendingAlarm = null;
    }

    /** Se apagó o pospuso desde la notificación: la app cierra su pantalla de alarma */
    static void fireAlarmStopped(String id) {
        AriesPlugin p = self;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("id", id);
        p.notifyListeners("alarmStopped", o);
    }

    // ---------- Alarmas ----------
    @PluginMethod
    public void syncAlarms(PluginCall call) {
        com.getcapacitor.JSArray arr = call.getArray("alarms", new com.getcapacitor.JSArray());
        AlarmScheduler.save(getContext(), arr.toString());
        JSObject o = new JSObject();
        o.put("exact", AlarmScheduler.canExact(getContext()));
        call.resolve(o);
    }

    static void fireSnoozes() { AriesPlugin p = self; if (p != null) p.notifyListeners("snoozes", new JSObject()); }

    /** Alarmas pospuestas: id → hora (ms) a la que vuelven a sonar */
    @PluginMethod
    public void getSnoozes(PluginCall call) {
        JSObject o = new JSObject();
        org.json.JSONObject sn = AlarmScheduler.snoozes(getContext());
        java.util.Iterator<String> it = sn.keys();
        long now = System.currentTimeMillis();
        while (it.hasNext()) { String id = it.next(); long t = sn.optLong(id, 0); if (t > now) o.put(id, t); }
        JSObject r = new JSObject();
        r.put("snoozes", o);
        call.resolve(r);
    }

    @PluginMethod
    public void cancelSnooze(PluginCall call) { AlarmScheduler.unsnooze(getContext(), call.getString("id", "")); call.resolve(); }

    /** Tonos de alarma que trae Android */
    @PluginMethod
    public void listTones(PluginCall call) {
        com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
        for (int type : new int[] { android.media.RingtoneManager.TYPE_ALARM, android.media.RingtoneManager.TYPE_RINGTONE }) {
            try {
                android.media.RingtoneManager rm = new android.media.RingtoneManager(getContext());
                rm.setType(type);
                android.database.Cursor cur = rm.getCursor();
                while (cur.moveToNext()) {
                    JSObject o = new JSObject();
                    o.put("title", cur.getString(android.media.RingtoneManager.TITLE_COLUMN_INDEX));
                    o.put("uri", rm.getRingtoneUri(cur.getPosition()).toString());
                    o.put("type", type == android.media.RingtoneManager.TYPE_ALARM ? "alarma" : "llamada");
                    arr.put(o);
                }
            } catch (Throwable ignored) {}
        }
        JSObject r = new JSObject();
        r.put("tones", arr);
        call.resolve(r);
    }

    /** Suena unos segundos con el tono y volumen indicados */
    @PluginMethod
    public void previewTone(PluginCall call) {
        JSObject a = call.getObject("alarm", new JSObject());
        AlarmRingService.preview(getContext(), a.toString());
        call.resolve();
    }

    @PluginMethod
    public void stopPreview(PluginCall call) { AlarmRingService.stop(getContext()); call.resolve(); }

    /** Alarma de levantarse: volumen durante la misión, y la pregunta de los 7 minutos */
    @PluginMethod
    public void alarmLevel(PluginCall call) { AlarmRingService.setLevel(call.getFloat("level", 1f)); call.resolve(); }
    @PluginMethod
    public void scheduleCheck(PluginCall call) { AlarmScheduler.scheduleCheck(getContext(), call.getString("id", ""), call.getInt("min", 7)); call.resolve(); }
    @PluginMethod
    public void cancelCheck(PluginCall call) { AlarmScheduler.cancelCheck(getContext(), call.getString("id", "")); call.resolve(); }
    @PluginMethod
    public void checkOk(PluginCall call) { AlarmRingService.stop(getContext()); call.resolve(); }

    /** Hace sonar una alarma ya mismo (para probarla tal cual) */
    @PluginMethod
    public void testAlarm(PluginCall call) { AlarmScheduler.resetDay(getContext(), call.getString("id", "")); AlarmScheduler.ring(getContext(), call.getString("id", "")); call.resolve(); }

    @PluginMethod
    public void stopAlarm(PluginCall call) { AlarmScheduler.stop(getContext(), call.getString("id", "")); call.resolve(); }

    @PluginMethod
    public void snoozeAlarm(PluginCall call) { AlarmScheduler.snooze(getContext(), call.getString("id", ""), call.getInt("min", 0)); call.resolve(); }

    @PluginMethod
    public void askNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) { requestPermissionForAlias("notifications", call, "afterNotif"); return; }
        call.resolve();
    }

    @PermissionCallback
    private void afterNotif(PluginCall call) { call.resolve(); }

    private boolean isLocked() {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isKeyguardLocked();
    }

    private void savePrefs(PluginCall call) {
        SharedPreferences.Editor e = AriesService.prefs(getContext()).edit();
        if (call.hasOption("sens")) e.putFloat("sens", call.getFloat("sens", 0.8f));
        if (call.hasOption("mode")) e.putString("mode", call.getString("mode", "siempre"));
        if (call.hasOption("from")) e.putString("from", call.getString("from", "07:00"));
        if (call.hasOption("to")) e.putString("to", call.getString("to", "23:00"));
        e.apply();
    }

    @PluginMethod
    public void start(PluginCall call) {
        savePrefs(call);
        boolean mic = getPermissionState("microphone") == PermissionState.GRANTED;
        boolean notif = Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
        if (!mic || !notif) { requestPermissionForAliases(new String[] { "microphone", "notifications" }, call, "afterPerms"); return; }
        doStart(call);
    }

    @PermissionCallback
    private void afterPerms(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) { call.reject("Sin permiso para usar el micrófono."); return; }
        doStart(call);
    }

    private void doStart(PluginCall call) {
        AriesService.prefs(getContext()).edit().putBoolean("enabled", true).apply();
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AriesService.class).setAction(AriesService.ACTION_CONFIG));
            call.resolve(status());
        } catch (Throwable e) {
            call.reject("Android no dejó iniciar a Aries: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        AriesService.prefs(getContext()).edit().putBoolean("enabled", false).apply();
        if (AriesService.instance != null) getContext().startService(new Intent(getContext(), AriesService.class).setAction(AriesService.ACTION_STOP));
        call.resolve();
    }

    @PluginMethod
    public void configure(PluginCall call) {
        savePrefs(call);
        if (AriesService.instance != null) getContext().startService(new Intent(getContext(), AriesService.class).setAction(AriesService.ACTION_CONFIG));
        call.resolve();
    }

    /** La app va a usar el micrófono (dictado): Aries lo suelta */
    @PluginMethod
    public void hold(PluginCall call) { AriesService.hold(true); call.resolve(); }

    /** La app terminó con el micrófono: Aries vuelve a escuchar */
    @PluginMethod
    public void release(PluginCall call) { AriesService.hold(false); call.resolve(); }

    private JSObject status() {
        JSObject o = new JSObject();
        o.put("running", AriesService.instance != null);
        o.put("enabled", AriesService.prefs(getContext()).getBoolean("enabled", false));
        o.put("state", AriesService.state);
        o.put("pct", AriesService.pct);
        o.put("reason", AriesService.reason);
        return o;
    }

    @PluginMethod
    public void getStatus(PluginCall call) { call.resolve(status()); }

    @PluginMethod
    public void permissions(PluginCall call) {
        Context c = getContext();
        JSObject o = new JSObject();
        o.put("microphone", getPermissionState("microphone") == PermissionState.GRANTED);
        o.put("notifications", Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        o.put("fullScreen", Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent());
        o.put("overlay", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        o.put("battery", Build.VERSION.SDK_INT < 23 || pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        o.put("exactAlarm", AlarmScheduler.canExact(c));
        o.put("screen", ScreenService.instance != null);
        call.resolve(o);
    }

    @PluginMethod
    public void openSetting(PluginCall call) {
        String which = call.getString("which", "");
        Context c = getContext();
        Uri pkg = Uri.parse("package:" + c.getPackageName());
        Intent i;
        switch (which) {
            case "fullScreen":
                i = Build.VERSION.SDK_INT >= 34 ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg) : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg);
                break;
            case "screen":
                i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                break;
            case "overlay":
                i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg);
                break;
            case "battery":
                i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg);
                break;
            case "exactAlarm":
                i = Build.VERSION.SDK_INT >= 31 ? new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg) : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg);
                break;
            case "notifications":
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName());
                break;
            default:
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg);
        }
        try { getActivity().startActivity(i); }
        catch (Throwable e) { getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)); }
        call.resolve();
    }

    /** Una captura de lo que hay en pantalla (solo cuando se lo piden a Aries) */
    @PluginMethod
    public void grabScreen(PluginCall call) {
        ScreenService s = ScreenService.instance;
        if (s == null) { call.reject("Para ver tu pantalla necesito un permiso. Abre la app, entra a Ajustes, Asistente de IA, y activa Ver la pantalla."); return; }
        if (isLocked()) { call.reject("La tablet está bloqueada."); return; }
        android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        h.post(() -> {
            AriesBubble.veil(true);
            h.postDelayed(() -> {
                try {
                    s.grab(new ScreenService.Done() {
                        @Override public void ok(String b64) { h.post(() -> AriesBubble.veil(false)); JSObject o = new JSObject(); o.put("b64", b64); call.resolve(o); }
                        @Override public void error(String msg) { h.post(() -> AriesBubble.veil(false)); call.reject(msg); }
                    });
                } catch (Throwable e) { AriesBubble.veil(false); call.reject("Android no me dejó ver la pantalla."); }
            }, 120);
        });
    }

    @PluginMethod
    public void lockState(PluginCall call) { JSObject o = new JSObject(); o.put("locked", isLocked()); call.resolve(o); }

    /** Pide el PIN para salir de la pantalla de bloqueo */
    @PluginMethod
    public void unlock(PluginCall call) {
        Activity a = getActivity();
        KeyguardManager km = (KeyguardManager) a.getSystemService(Context.KEYGUARD_SERVICE);
        if (km == null || !km.isKeyguardLocked() || Build.VERSION.SDK_INT < 26) { JSObject o = new JSObject(); o.put("ok", !isLocked()); call.resolve(o); return; }
        a.runOnUiThread(() -> km.requestDismissKeyguard(a, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() {
                if (a instanceof MainActivity) ((MainActivity) a).showOverLock(false);
                JSObject o = new JSObject(); o.put("ok", true); call.resolve(o);
            }
            @Override public void onDismissCancelled() { JSObject o = new JSObject(); o.put("ok", false); call.resolve(o); }
            @Override public void onDismissError() { JSObject o = new JSObject(); o.put("ok", false); call.resolve(o); }
        }));
    }

    /** Terminó la conversación: si se abrió sola, la app vuelve al fondo y la pantalla se apaga como siempre */
    @PluginMethod
    public void finish(PluginCall call) {
        boolean background = call.getBoolean("background", false);
        Activity a = getActivity();
        a.runOnUiThread(() -> {
            if (a instanceof MainActivity) ((MainActivity) a).showOverLock(false);
            if (background) a.moveTaskToBack(true);
        });
        call.resolve();
    }
}
