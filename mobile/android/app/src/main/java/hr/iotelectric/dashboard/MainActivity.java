package hr.iotelectric.dashboard;

import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Capacitor shows server.errorPath for HTTP errors too. The dashboard answers
        // a wrong password with 401 and a denied page with 403; those must stay visible.
        // Only network failures (onReceivedError) open the local offline page.
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {}
        });
    }

    // WebView writes cookies to disk only periodically; without this a session
    // cookie set shortly before the app is swiped away is lost.
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
