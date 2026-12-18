package __PACKAGE_NAME__;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.View;
import android.view.WindowManager;
import android.media.MediaPlayer;
import android.content.res.AssetFileDescriptor;

import androidx.webkit.WebViewAssetLoader;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private WebView webView;
    private MediaPlayer openingPlayer;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (__FULLSCREEN__) {
            getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                    WindowManager.LayoutParams.FLAG_FULLSCREEN);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN);
        }
        if (!__STATUSBAR__) {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(ASSET_HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView = new WebView(this);
        setContentView(webView);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equals(uri.getScheme());
            }
        });

        if (state != null) {
            webView.restoreState(state);
        } else {
            webView.loadUrl(readStartUrl());
        }
        if (__OPENING_SOUND__) playOpeningSound();
    }

    private void playOpeningSound() {
        try (AssetFileDescriptor descriptor = getAssets().openFd("opening.mp3")) {
            openingPlayer = new MediaPlayer();
            openingPlayer.setDataSource(descriptor.getFileDescriptor(),
                    descriptor.getStartOffset(), descriptor.getLength());
            openingPlayer.setOnCompletionListener(player -> player.release());
            openingPlayer.prepare();
            openingPlayer.start();
        } catch (IOException | IllegalArgumentException | SecurityException error) {
            Log.w("WebApp", "Could not play opening sound", error);
        }
    }

    private String readStartUrl() {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                getAssets().open("start-url.txt"), StandardCharsets.UTF_8))) {
            String url = reader.readLine();
            if (url != null && url.startsWith("https://")) return url;
        } catch (IOException error) {
            Log.w("WebApp", "Could not read start URL; loading bundled page", error);
        }
        return "https://" + ASSET_HOST + "/assets/index.html";
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        webView.saveState(state);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
}
