package hr.iotelectric.dashboard;

import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppThemePlugin.class);
        super.onCreate(savedInstanceState);
        // Every page, the dashboard included, learns the app's theme before it paints.
        AppThemePlugin.install(bridge.getWebView(), AppThemePlugin.saved(this));
        // Capacitor shows server.errorPath for HTTP errors too. The dashboard answers
        // a wrong password with 401 and a denied page with 403; those must stay visible.
        // Only network failures (onReceivedError) open the local offline page.
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {}
        });

        // Back returns to the home screen from every other page, the dashboard
        // included, like the "← Početna" bar. WebView history is not used: entries
        // the dashboard adds (sign-in redirects) would make back step through them.
        // On the home screen it falls through to the default handling.
        // Registered after super.onCreate so it runs before Capacitor's own handler.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = bridge.getWebView();
                String url = webView.getUrl();
                String local = bridge.getLocalUrl();
                if (url != null && !isHome(url, local)) {
                    webView.loadUrl(local + "/");
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    private static boolean isHome(String url, String local) {
        if (!url.equals(local) && !url.startsWith(local + "/")) return false;
        String path = url.substring(local.length()).replaceAll("[?#].*$", "");
        return path.isEmpty() || path.equals("/") || path.equals("/index.html");
    }

    // WebView writes cookies to disk only periodically; without this a session
    // cookie set shortly before the app is swiped away is lost.
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
