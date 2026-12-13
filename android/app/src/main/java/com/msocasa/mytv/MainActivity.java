package com.msocasa.mytv;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.msocasa.mytv.diffusion.MytvDiffusionPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Plugins locaux (US-49) : a enregistrer AVANT super.onCreate, qui cree le pont Capacitor.
        registerPlugin(MytvDiffusionPlugin.class);
        registerPlugin(MytvEcranPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // Retour Android = retour dans l'historique de l'interface ; a la racine, comportement systeme.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }
}
