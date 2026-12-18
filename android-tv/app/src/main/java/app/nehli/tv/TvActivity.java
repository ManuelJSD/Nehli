package app.nehli.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class TvActivity extends Activity {
    private static final String SERVER = "server";
    private FrameLayout content;
    private WebView web;
    private Uri server;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private String remoteScript;
    private AlertDialog connectionDialog;
    private boolean remoteKeyPending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        content = new FrameLayout(this);
        web = new WebView(this);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        content.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(content);

        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " NehliTV/0.1.4");
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() && !sameOrigin(server, request.getUrl());
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (sameOrigin(server, Uri.parse(url))) view.evaluateJavascript(remoteScript, null);
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                exitFullscreen();
                content.removeView(view);
                view.destroy();
                web = null;
                if (connectionDialog != null) connectionDialog.dismiss();
                new AlertDialog.Builder(TvActivity.this)
                    .setTitle("Nehli dejó de responder")
                    .setMessage("Puedes volver a abrir la app desde aquí.")
                    .setPositiveButton("Volver a abrir", (dialog, button) -> recreate())
                    .setNegativeButton("Salir", (dialog, button) -> finish())
                    .setOnCancelListener(dialog -> finish()).show();
                return true;
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && sameOrigin(server, request.getUrl())) {
                    configure("No se pudo conectar con Nehli. Revisa la dirección y la red del televisor.");
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreen != null) { callback.onCustomViewHidden(); return; }
                fullscreen = view;
                fullscreenCallback = callback;
                web.setVisibility(View.GONE);
                content.addView(view, new FrameLayout.LayoutParams(-1, -1));
                view.requestFocus();
            }

            @Override public void onHideCustomView() { exitFullscreen(); }
        });

        try (InputStream input = getAssets().open("remote.js");
             ByteArrayOutputStream script = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int size; (size = input.read(buffer)) != -1;) script.write(buffer, 0, size);
            remoteScript = new String(script.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException error) {
            throw new IllegalStateException("Falta el recurso de navegación con mando.", error);
        }

        String saved = getPreferences(MODE_PRIVATE).getString(SERVER, "");
        if (saved.isEmpty()) configure("Introduce la dirección de Nehli en tu red.");
        else connect(Uri.parse(saved));
    }

    private void connect(Uri address) {
        server = address;
        web.loadUrl(address.toString());
        web.requestFocus();
    }

    private void configure(String message) {
        if (connectionDialog != null && connectionDialog.isShowing()) return;
        EditText address = new EditText(this);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setSingleLine();
        address.setHint("http://servidor.local/nehli/");
        if (server != null) address.setText(server.toString());
        connectionDialog = new AlertDialog.Builder(this)
            .setTitle("Servidor Nehli").setMessage(message).setView(address)
            .setNegativeButton("Salir", (dialog, button) -> finish())
            .setPositiveButton("Conectar", null).create();
        connectionDialog.setOnCancelListener(dialog -> { if (server == null) finish(); });
        connectionDialog.setOnShowListener(dialog -> {
            address.requestFocus();
            connectionDialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
                Uri target = parseAddress(address.getText().toString().trim());
                if (target == null) {
                    address.setError("Escribe una dirección HTTP o HTTPS de Nehli.");
                    return;
                }
                getPreferences(MODE_PRIVATE).edit().putString(SERVER, target.toString()).apply();
                connectionDialog.dismiss();
                connect(target);
            });
        });
        connectionDialog.show();
    }

    private static Uri parseAddress(String input) {
        if (input.isEmpty()) return null;
        try {
            java.net.URI address = new java.net.URI(input.contains("://") ? input : "http://" + input);
            String scheme = address.getScheme();
            if ((!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https")) ||
                address.getHost() == null || address.getRawUserInfo() != null ||
                address.getRawQuery() != null || address.getRawFragment() != null ||
                address.getPort() > 65535) return null;
            String value = address.toASCIIString();
            return Uri.parse(value.endsWith("/") ? value : value + "/");
        } catch (java.net.URISyntaxException error) { return null; }
    }

    private static int port(Uri url) {
        return url.getPort() != -1 ? url.getPort() : "https".equalsIgnoreCase(url.getScheme()) ? 443 : 80;
    }

    private static boolean sameOrigin(Uri origin, Uri other) {
        return origin != null && origin.getHost() != null &&
            origin.getHost().equalsIgnoreCase(other.getHost()) &&
            origin.getScheme().equalsIgnoreCase(other.getScheme()) && port(origin) == port(other);
    }

    private void exitFullscreen() {
        if (fullscreen == null) return;
        content.removeView(fullscreen);
        fullscreen = null;
        web.setVisibility(View.VISIBLE);
        web.requestFocus();
        fullscreenCallback.onCustomViewHidden();
        fullscreenCallback = null;
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (web == null || fullscreen != null || !web.hasFocus() ||
            (connectionDialog != null && connectionDialog.isShowing()) ||
            event.isAltPressed() || event.isCtrlPressed()) {
            return super.dispatchKeyEvent(event);
        }

        final String key;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_LEFT: key = "ArrowLeft"; break;
            case KeyEvent.KEYCODE_DPAD_RIGHT: key = "ArrowRight"; break;
            case KeyEvent.KEYCODE_DPAD_UP: key = "ArrowUp"; break;
            case KeyEvent.KEYCODE_DPAD_DOWN: key = "ArrowDown"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: key = "PlayPause"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY: key = "Play"; break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: key = "Pause"; break;
            case KeyEvent.KEYCODE_MEDIA_REWIND: key = "Rewind"; break;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: key = "FastForward"; break;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER: key = "Enter"; break;
            default: return super.dispatchKeyEvent(event);
        }

        if (event.getAction() == KeyEvent.ACTION_DOWN && !remoteKeyPending &&
            (!"Enter".equals(key) || event.getRepeatCount() == 0)) {
            remoteKeyPending = true;
            WebView target = web;
            KeyEvent fallback = new KeyEvent(event);
            target.evaluateJavascript("typeof window.nehliTvMoveFocus === 'function' && window.nehliTvMoveFocus('" + key + "')", handled -> {
                remoteKeyPending = false;
                if (web == target && web.hasFocus() && !"true".equals(handled)) {
                    target.dispatchKeyEvent(fallback);
                    target.dispatchKeyEvent(KeyEvent.changeAction(fallback, KeyEvent.ACTION_UP));
                }
            });
        }
        return true;
    }

    @Override public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (web != null && (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS)) {
            exitFullscreen();
            configure("Cambia la dirección del servidor Nehli.");
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    @Override public void onBackPressed() {
        if (web == null) finish();
        else if (fullscreen != null) exitFullscreen();
        else web.evaluateJavascript("typeof window.nehliTvMoveFocus === 'function' && window.nehliTvMoveFocus('Back')", handled -> {
            if (!"true".equals(handled) && web != null) goBack();
        });
    }

    private void goBack() {
        if (web.canGoBack()) {
            android.webkit.WebBackForwardList history = web.copyBackForwardList();
            Uri previous = Uri.parse(history.getItemAtIndex(history.getCurrentIndex() - 1).getUrl());
            if (sameOrigin(server, previous)) web.goBack();
            else configure("Cambia la dirección del servidor Nehli.");
        } else configure("Cambia la dirección del servidor Nehli o selecciona Salir.");
    }

    @Override protected void onPause() {
        if (web != null) {
            web.evaluateJavascript("document.querySelectorAll('video,audio').forEach(media => media.pause())", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onDestroy() {
        exitFullscreen();
        if (web != null) {
            content.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
