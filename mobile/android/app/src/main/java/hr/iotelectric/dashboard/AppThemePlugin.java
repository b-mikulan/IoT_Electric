package hr.iotelectric.dashboard;

import android.content.Context;
import android.webkit.WebView;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Collections;

/**
 * The app's theme choice (system, light or dark), kept in one place.
 *
 * The bundled pages and the dashboard are different origins and share no
 * storage, and native night mode does not reach the WebView's
 * prefers-color-scheme. So the choice is handed to every page as
 * window.__iotAppTheme by a script that runs before the page's own scripts;
 * the shell pages and the dashboard's theme.js read it. "system" still
 * follows the phone through prefers-color-scheme.
 */
@CapacitorPlugin(name = "AppTheme")
public class AppThemePlugin extends Plugin {
    private static final String PREFS = "iot_electric_app";
    private static final String KEY = "theme";
    private static ScriptHandler startScript;

    static String saved(Context context) {
        String choice = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "system");
        return isValid(choice) ? choice : "system";
    }

    /** Replaces the document-start script so every later page load sees the choice. */
    static void install(WebView webView, String choice) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        if (startScript != null) startScript.remove();
        startScript = WebViewCompat.addDocumentStartJavaScript(webView, script(choice), Collections.singleton("*"));
    }

    static String script(String choice) {
        return "window.__iotAppTheme = \"" + choice + "\";";
    }

    private static boolean isValid(String choice) {
        return "system".equals(choice) || "light".equals(choice) || "dark".equals(choice);
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject result = new JSObject();
        result.put("choice", saved(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String choice = call.getString("choice", "system");
        if (!isValid(choice)) {
            call.reject("Unknown theme: " + choice);
            return;
        }
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, choice).apply();
        getBridge().executeOnMainThread(() -> {
            install(getBridge().getWebView(), choice);
            // The page that asked applies the choice itself; this keeps it in step.
            getBridge().getWebView().evaluateJavascript(script(choice), null);
            call.resolve();
        });
    }
}
