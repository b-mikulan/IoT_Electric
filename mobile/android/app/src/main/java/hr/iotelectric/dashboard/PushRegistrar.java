package hr.iotelectric.dashboard;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.CookieManager;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

// Registers this phone's FCM token with the saved dashboard, signed in with the
// WebView's session cookie. Native only: no plugin, because every page can reach
// the bridge. Without google-services.json there is no FirebaseApp and nothing runs.
final class PushRegistrar {
    private static final String TAG = "PushRegistrar";
    private static final String PREFS = "PushRegistrar";
    private static final String SESSION_COOKIE = "iot_dashboard_session";
    private static final long REFRESH_MS = TimeUnit.HOURS.toMillis(24);
    private static final int TIMEOUT_MS = 10_000;
    // One thread: queued registrations run in order, so the changed-or-24h check never races.
    private static final ExecutorService executor = Executors.newSingleThreadExecutor();

    private PushRegistrar() {}

    // UI thread: onPageFinished and onResume.
    static void maybeRegister(Context ctx, String pageUrl) {
        if (FirebaseApp.getApps(ctx).isEmpty()) return;
        String origin = savedOrigin(ctx);
        if (!isRegistrationPage(origin, pageUrl)) return;
        String session = sessionValue(CookieManager.getInstance().getCookie(origin));
        if (session == null) return;
        askPermissionOnce(ctx);
        Context app = ctx.getApplicationContext();
        boolean allowed = NotificationManagerCompat.from(app).areNotificationsEnabled();
        executor.execute(() -> {
            try {
                String token = Tasks.await(FirebaseMessaging.getInstance().getToken(), TIMEOUT_MS, TimeUnit.MILLISECONDS);
                register(app, origin, token, session, allowed);
            } catch (Exception e) {
                Log.i(TAG, "No FCM token: " + e.getClass().getSimpleName());
            }
        });
    }

    // FirebaseMessagingService thread; the cookie is read on the UI thread like the other path.
    static void onNewToken(Context ctx, String token) {
        Context app = ctx.getApplicationContext();
        new Handler(Looper.getMainLooper()).post(() -> {
            String origin = savedOrigin(app);
            if (origin.isEmpty()) return;
            String session = sessionValue(CookieManager.getInstance().getCookie(origin));
            if (session == null) return;
            boolean allowed = NotificationManagerCompat.from(app).areNotificationsEnabled();
            executor.execute(() -> register(app, origin, token, session, allowed));
        });
    }

    // Written by the shell pages through Capacitor Preferences (www/shell.js).
    static String savedOrigin(Context ctx) {
        String origin = ctx.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE).getString("serverOrigin", null);
        return origin == null ? "" : origin;
    }

    // Same scheme, host and port as the saved origin; "https://iot.example.evil" is not "https://iot.example".
    static boolean isOnServer(String origin, String url) {
        if (origin == null || origin.isEmpty() || url == null || !url.startsWith(origin)) return false;
        return url.length() == origin.length() || "/?#".indexOf(url.charAt(origin.length())) >= 0;
    }

    static boolean isRegistrationPage(String origin, String pageUrl) {
        if (!isOnServer(origin, pageUrl)) return false;
        String path = pageUrl.substring(origin.length()).replaceAll("[?#].*$", "");
        return !path.equals("/login") && !path.equals("/setup-password");
    }

    static String sessionValue(String cookies) {
        if (cookies == null) return null;
        for (String part : cookies.split(";")) {
            String cookie = part.trim();
            if (cookie.startsWith(SESSION_COOKIE + "=") && cookie.length() > SESSION_COOKIE.length() + 1) {
                return cookie.substring(SESSION_COOKIE.length() + 1);
            }
        }
        return null;
    }

    // Tap-through target: only a path on the saved origin, never another host.
    static String notificationUrl(String origin, String path) {
        if (origin == null || origin.isEmpty() || path == null) return null;
        if (!path.startsWith("/") || path.startsWith("//")) return null;
        return origin + path;
    }

    // A tapped notification names the server it came from; an older server names none.
    static boolean isOtherServer(String savedOrigin, String from) {
        return from != null && !from.isEmpty() && !from.equals(savedOrigin);
    }

    static boolean samePage(String a, String b) {
        return a.replaceAll("#.*$", "").equals(b.replaceAll("#.*$", ""));
    }

    private static void askPermissionOnce(Context ctx) {
        if (Build.VERSION.SDK_INT < 33 || !(ctx instanceof Activity)) return;
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.getBoolean("permissionAsked", false)) return;
        prefs.edit().putBoolean("permissionAsked", true).apply();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        ActivityCompat.requestPermissions((Activity) ctx, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 0x7051);
    }

    // Executor thread only.
    private static void register(Context app, String origin, String token, String session, boolean allowed) {
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        // The origin and permission state are part of the fingerprint: a new server or a
        // granted permission re-registers at once. Only a hash is stored, never the cookie.
        // "v2": phones registered before the origin field register again at once.
        String fingerprint = sha256("v2\n" + origin + "\n" + token + "\n" + session + "\n" + allowed);
        long now = System.currentTimeMillis();
        if (fingerprint.equals(prefs.getString("fingerprint", null)) && now - prefs.getLong("registeredAt", 0) < REFRESH_MS) return;

        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(origin + "/api/push/devices").openConnection();
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            // A redirect (to /login) is not a registration, and the cookie must not follow it elsewhere.
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Cookie", SESSION_COOKIE + "=" + session);
            byte[] body = new JSONObject()
                .put("token", token)
                .put("label", Build.MODEL)
                .put("notificationsAllowed", allowed)
                .put("origin", origin)
                .toString()
                .getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body);
            }
            int status = connection.getResponseCode();
            if (status >= 200 && status < 300) {
                prefs.edit().putString("fingerprint", fingerprint).putLong("registeredAt", now).apply();
            } else {
                Log.i(TAG, "Registration not accepted: HTTP " + status);
            }
        } catch (Exception e) {
            Log.i(TAG, "Registration failed: " + e.getClass().getSimpleName());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String sha256(String text) {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
