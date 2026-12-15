package hr.iotelectric.dashboard;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    // A tapped alarm whose page has not opened yet, e.g. because the session had expired
    // and sign-in came first. Opened on the first signed-in page of the saved server.
    // Kept across recreation (e.g. Android ended the process during sign-in); the URL
    // names its server, which onPageFinished checks against the saved one.
    private static final String PENDING_URL = "pendingAlarmUrl";
    private String pendingUrl;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Before super.onCreate: a launch intent from a tap, handled there, replaces it.
        if (savedInstanceState != null) pendingUrl = savedInstanceState.getString(PENDING_URL);
        registerPlugin(AppThemePlugin.class);
        super.onCreate(savedInstanceState);
        // Every page, the dashboard included, learns the app's theme before it paints.
        AppThemePlugin.install(bridge.getWebView(), AppThemePlugin.saved(this));
        // Capacitor shows server.errorPath for HTTP errors too. The dashboard answers
        // a wrong password with 401 and a denied page with 403; those must stay visible.
        // Only network failures (onReceivedError) open the local offline page.
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            // Only the bundled shell pages and the saved server open in the app. Capacitor's own
            // handling (super) keeps the shell pages here and sends every other address to the
            // browser, so no other site's page runs in this WebView. allowNavigation stays empty,
            // which also limits the native bridge to the shell pages.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (PushRegistrar.isOnServer(PushRegistrar.savedOrigin(MainActivity.this), request.getUrl().toString())) return false;
                return super.shouldOverrideUrlLoading(view, request);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {}

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                PushRegistrar.maybeRegister(MainActivity.this, url);
                String origin = PushRegistrar.savedOrigin(MainActivity.this);
                if (pendingUrl != null && PushRegistrar.isRegistrationPage(origin, url)) {
                    String target = pendingUrl;
                    pendingUrl = null;
                    // Dropped when the app was switched to another server before sign-in.
                    if (PushRegistrar.isRegistrationPage(origin, target) && !PushRegistrar.samePage(url, target)) view.loadUrl(target);
                }
            }
        });
        AlarmMessagingService.createChannel(this);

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

    @Override
    public void onResume() {
        super.onResume();
        PushRegistrar.maybeRegister(this, bridge.getWebView().getUrl());
    }

    // A tapped alarm notification carries "path" (FCM puts a background message's data
    // in the extras). BridgeActivity.load() passes the launch intent here as well, after
    // the start page has begun loading, so a tap that starts the app lands here too.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null || bridge == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String origin = PushRegistrar.savedOrigin(this);
        String from = intent.getStringExtra("origin");
        String url = PushRegistrar.notificationUrl(origin, intent.getStringExtra("path"));
        intent.removeExtra("path");
        intent.removeExtra("origin");
        if (url == null) return;
        // The app now points at another building, whose alarm list would not show this alarm.
        if (PushRegistrar.isOtherServer(origin, from)) {
            // A toast shows two lines at most, so the address goes without its scheme.
            String server = Uri.parse(from).getAuthority();
            Toast.makeText(this, "Alarm je sa servera " + (server == null ? from : server) + ". Prebaci se na taj server.", Toast.LENGTH_LONG).show();
            return;
        }
        pendingUrl = url;
        bridge.getWebView().loadUrl(url);
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(PENDING_URL, pendingUrl);
    }

    // WebView writes cookies to disk only periodically; without this a session
    // cookie set shortly before the app is swiped away is lost.
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
