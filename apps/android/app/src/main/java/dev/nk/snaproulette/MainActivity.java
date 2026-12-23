package dev.nk.snaproulette;

import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * La app es la web del juego con una cosa más: puede leer la galería. La web se
 * lo pide a las rutas de `/__app`, que no llegan a internet porque se contestan
 * aquí, y solo a páginas del propio servidor.
 */
public final class MainActivity extends Activity {
    private static final Uri SERVER = Uri.parse(BuildConfig.SERVER);
    private static final String BRIDGE = "__app";
    private static final int PICK_FILES = 2;

    private FrameLayout root;
    private LinearLayout notice;
    private TextView noticeText;
    private Button retry;
    private WebView web;
    private Gallery gallery;
    private PhotoAccess access;
    private ValueCallback<Uri[]> picking;
    private boolean failed;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        gallery = new Gallery(getApplicationContext().getContentResolver());
        access = new PhotoAccess(this);
        // En la mesa se mira más que se toca: que no se apague la pantalla.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        buildNotice();
        setContentView(root);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            root.setOnApplyWindowInsetsListener(MainActivity::insideBars);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher()
                    .registerOnBackInvokedCallback(
                            OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> moveTaskToBack(true));
        }
        openWeb(addressFrom(getIntent()));
    }

    /** Atrás aparta la app sin cerrarla: un toque sin querer no saca a nadie de la partida. */
    @Override
    @SuppressWarnings("deprecation") // Desde Android 13 lo hace el aviso de onCreate.
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    /** Desde Android 15 la ventana ocupa también las barras y el teclado. */
    @TargetApi(Build.VERSION_CODES.VANILLA_ICE_CREAM)
    private static WindowInsets insideBars(View view, WindowInsets insets) {
        Insets bars =
                insets.getInsets(
                        WindowInsets.Type.systemBars()
                                | WindowInsets.Type.displayCutout()
                                | WindowInsets.Type.ime());
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
        return WindowInsets.CONSUMED;
    }

    private void buildNotice() {
        int gap = Math.round(20 * getResources().getDisplayMetrics().density);
        noticeText = new TextView(this);
        noticeText.setTextSize(19);
        noticeText.setTextColor(getColor(R.color.on_table));
        noticeText.setGravity(Gravity.CENTER);
        retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setAllCaps(false);
        retry.setTextSize(18);
        retry.setTextColor(getColor(R.color.on_action));
        retry.setBackgroundColor(getColor(R.color.action));
        retry.setPadding(gap, gap / 2, gap, gap / 2);
        retry.setOnClickListener(view -> openWeb(SERVER.toString()));
        notice = new LinearLayout(this);
        notice.setOrientation(LinearLayout.VERTICAL);
        notice.setGravity(Gravity.CENTER);
        notice.setPadding(gap * 2, gap, gap * 2, gap);
        notice.setBackgroundColor(getColor(R.color.table));
        notice.setClickable(true); // que no se toque la web a través del aviso
        notice.addView(noticeText);
        LinearLayout.LayoutParams below =
                new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
        below.topMargin = gap;
        notice.addView(retry, below);
        root.addView(notice);
    }

    /** Tapa la web en vez de esconderla: escondida, Android no la pinta ni avisa de que está. */
    private void showNotice(int text, boolean canRetry) {
        noticeText.setText(text);
        retry.setVisibility(canRetry ? View.VISIBLE : View.GONE);
        notice.setVisibility(View.VISIBLE);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void openWeb(String address) {
        if (web == null) {
            web = new WebView(this);
            web.setBackgroundColor(getColor(R.color.table));
            web.setOverScrollMode(View.OVER_SCROLL_NEVER);
            WebSettings settings = web.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setTextZoom(100);
            settings.setUserAgentString(
                    settings.getUserAgentString() + " SnapRouletteApp/" + BuildConfig.VERSION_NAME);
            web.setWebViewClient(new Page());
            web.setWebChromeClient(new Chrome());
            WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
            root.addView(web, 0);
        }
        failed = false;
        showNotice(R.string.opening, false);
        web.loadUrl(address);
    }

    /** El enlace de invitación con el que se ha abierto, o la portada. */
    private static String addressFrom(Intent intent) {
        Uri link = intent.getData();
        if (link == null || !isOurs(link)) return SERVER.toString();
        String room = link.getQueryParameter("room");
        if (room == null) return SERVER.toString();
        return SERVER.buildUpon().path("/").appendQueryParameter("room", room).toString();
    }

    private static boolean isOurs(Uri uri) {
        return SERVER.getScheme().equals(uri.getScheme())
                && SERVER.getAuthority().equals(uri.getAuthority());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Volver a la app desde su icono no debe sacar a nadie de la partida.
        if (intent.getData() != null) openWeb(addressFrom(intent));
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        access.onResult(code);
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != PICK_FILES || picking == null) return;
        picking.onReceiveValue(pickedFrom(result, data));
        picking = null;
    }

    private static Uri[] pickedFrom(int result, Intent data) {
        if (result != RESULT_OK || data == null) return null;
        if (data.getClipData() == null) {
            return data.getData() == null ? null : new Uri[] {data.getData()};
        }
        Uri[] uris = new Uri[data.getClipData().getItemCount()];
        for (int i = 0; i < uris.length; i++) uris[i] = data.getClipData().getItemAt(i).getUri();
        return uris;
    }

    @Override
    protected void onDestroy() {
        access.settle(PhotoAccess.DENIED);
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    // Lo que la web puede pedir

    private WebResourceResponse answer(Uri request) {
        List<String> path = request.getPathSegments();
        String what = path.size() > 1 ? path.get(1) : "";
        switch (what) {
            case "galeria":
                return respond("application/json", () -> listGallery(request));
            case "archivo":
                return path.size() == 4 ? file(path.get(2), path.get(3)) : status(404);
            case "ajustes":
                openSettings();
                return status(204);
            case "compartir":
                share(request.getQueryParameter("texto"));
                return status(204);
            default:
                return status(404);
        }
    }

    private InputStream listGallery(Uri request) {
        String mode = request.getQueryParameter("modo");
        String granted = access.current();
        if ("1".equals(request.getQueryParameter("pedir"))) {
            try {
                granted = access.ask().get();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (ExecutionException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
        boolean canRead = PhotoAccess.ALL.equals(granted) || PhotoAccess.SOME.equals(granted);
        try {
            JSONArray files =
                    canRead
                            ? gallery.list(!"videos".equals(mode), !"photos".equals(mode))
                            : new JSONArray();
            String json = new JSONObject().put("access", granted).put("files", files).toString();
            return new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private WebResourceResponse file(String kind, String number) {
        boolean video = "video".equals(kind);
        long id;
        try {
            id = Long.parseLong(number);
        } catch (NumberFormatException notANumber) {
            return status(404);
        }
        return respond(gallery.typeOf(video, id), () -> gallery.open(video, id));
    }

    private static WebResourceResponse respond(String type, LazyStream.Source source) {
        return new WebResourceResponse(
                type, null, 200, "OK", Map.of("Cache-Control", "no-store"), new LazyStream(source));
    }

    private static WebResourceResponse status(int code) {
        InputStream empty = new ByteArrayInputStream(new byte[0]);
        String reason = code == 204 ? "No Content" : "Not Found";
        return new WebResourceResponse("text/plain", "utf-8", code, reason, Map.of(), empty);
    }

    private void openSettings() {
        Uri self = Uri.fromParts("package", getPackageName(), null);
        runOnUiThread(
                () -> open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self)));
    }

    private void share(String text) {
        if (text == null) return;
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, text);
        runOnUiThread(() -> open(Intent.createChooser(send, null)));
    }

    private void open(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException nobody) {
            // El móvil no tiene con qué abrirlo: mejor nada que cerrar la partida.
        }
    }

    private final class Page extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            List<String> path = uri.getPathSegments();
            boolean forApp = isOurs(uri) && !path.isEmpty() && BRIDGE.equals(path.get(0));
            return forApp ? answer(uri) : null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (isOurs(request.getUrl())) return false;
            open(new Intent(Intent.ACTION_VIEW, request.getUrl()));
            return true;
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            if (!failed) notice.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) fail();
        }

        @Override
        public void onReceivedHttpError(
                WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) fail();
        }

        private void fail() {
            failed = true;
            showNotice(R.string.offline, true);
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android ha cerrado la página, casi siempre para recuperar memoria: se abre
            // otra. Si ni siquiera llegó a verse, se pregunta, para no entrar en bucle.
            boolean seen = notice.getVisibility() != View.VISIBLE;
            root.removeView(view);
            view.destroy();
            web = null;
            if (seen) openWeb(SERVER.toString());
            else fail();
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public Bitmap getDefaultVideoPoster() {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
        }

        @Override
        public boolean onShowFileChooser(
                WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = callback;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            pick.putExtra(Intent.EXTRA_MIME_TYPES, params.getAcceptTypes());
            try {
                startActivityForResult(pick, PICK_FILES);
            } catch (ActivityNotFoundException nobody) {
                picking = null;
                return false;
            }
            return true;
        }
    }
}
