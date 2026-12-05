package br.com.yanfeitosa.taleseed;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

public final class StudioActivity extends Activity {
    private static final String HOST = "taleseed.local";
    private static final String KEY_ALIAS = "taleseed-gemini";
    private static final int EXPORT = 28;
    private static final Map<String,String> ASSETS;
    static {
        Map<String,String> items = new java.util.HashMap<>();
        items.put("/index.html","text/html"); items.put("/studio.css","text/css");
        items.put("/studio.js","text/javascript"); items.put("/mobile-engine.js","text/javascript");
        items.put("/contract.js","text/javascript");
        ASSETS = java.util.Collections.unmodifiableMap(items);
    }
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebView web;
    private String exportText;
    private boolean initial;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) exportText = state.getString("export");
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(248,246,240));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new StudioBridge(), "TaleSeedAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) { return true; }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (initial || !("https://" + HOST + "/index.html").equals(url)) view.stopLoading();
                initial = true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri url = req.getUrl();
                String path = url.getPath();
                if ("https".equals(url.getScheme()) && HOST.equals(url.getHost()) && path != null && ASSETS.containsKey(path)) {
                    try { return new WebResourceResponse(ASSETS.get(path), "UTF-8", getAssets().open(path.substring(1))); }
                    catch (Exception ignored) { }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked", java.util.Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override public void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("export", exportText);
    }
    @Override protected void onDestroy() {
        worker.shutdownNow();
        web.removeJavascriptInterface("TaleSeedAndroid");
        web.destroy();
        super.onDestroy();
    }
    private SecretKey secureKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return (SecretKey) ks.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private synchronized String readKey() throws Exception {
        String stored = getSharedPreferences("settings", MODE_PRIVATE).getString("gemini", "");
        if (stored.isEmpty()) return "";
        String[] fields = stored.split("\\.", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secureKey(), new GCMParameterSpec(128, Base64.decode(fields[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(fields[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }
    private synchronized boolean writeKey(String key) throws Exception {
        var prefs = getSharedPreferences("settings", MODE_PRIVATE).edit();
        if (key.isEmpty()) return prefs.remove("gemini").commit();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secureKey());
        String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
        String encrypted = Base64.encodeToString(cipher.doFinal(key.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        return prefs.putString("gemini", iv + "." + encrypted).commit();
    }

    private static final class ProviderReply {
        final String body, error;
        ProviderReply(String body, String error) { this.body = body; this.error = error; }
    }
    private ProviderReply ask(String model, String body) {
        HttpsURLConnection connection = null;
        try {
            String key = readKey();
            if (key.isEmpty()) return new ProviderReply("", "Adicione tua chave Gemini em Configuração da IA.");
            connection = (HttpsURLConnection) new URL("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(90000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("x-goog-api-key", key);
            try (OutputStream out = connection.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
            int status = connection.getResponseCode();
            if (status == 400 || status == 401 || status == 403) return new ProviderReply("", "O Gemini rejeitou o pedido. Confere a chave e o acesso ao modelo.");
            if (status == 404) return new ProviderReply("", "Modelo indisponível para esta chave. Confere o nome em Configuração da IA.");
            if (status == 429) return new ProviderReply("", "Cota do Gemini atingida. Tenta novamente mais tarde.");
            if (status != 200) return new ProviderReply("", "O Gemini não concluiu a geração (HTTP " + status + ").");
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) != -1;) {
                    if (out.size() + n > 2_000_000) return new ProviderReply("", "Resposta do Gemini acima do limite.");
                    out.write(buffer, 0, n);
                }
                return new ProviderReply(new String(out.toByteArray(), StandardCharsets.UTF_8), "");
            }
        } catch (Exception ignored) {
            return new ProviderReply("", "Não consegui falar com o Gemini. Confere a conexão e tenta de novo.");
        } finally { if (connection != null) connection.disconnect(); }
    }

    final class StudioBridge {
        @JavascriptInterface public boolean setKey(String value) {
            if (value == null || (!value.isEmpty() && !value.matches("[A-Za-z0-9_-]{20,180}"))) return false;
            try { return writeKey(value); } catch (Exception ignored) { return false; }
        }
        @JavascriptInterface public boolean hasKey() {
            try { return !readKey().isEmpty(); } catch (Exception ignored) { return false; }
        }
        @JavascriptInterface public boolean complete(int id, String model, String body) {
            if (model == null || !model.matches("gemini-[A-Za-z0-9.-]{1,80}") ||
                body == null || body.length() > 800000 || worker.isShutdown()) return false;
            worker.submit(() -> {
                ProviderReply answer = ask(model, body);
                runOnUiThread(() -> {
                    if (!isDestroyed()) web.evaluateJavascript("globalThis.taleseedResult(" + id + "," +
                        JSONObject.quote(answer.body) + "," + JSONObject.quote(answer.error) + ")",null);
                });
            });
            return true;
        }
        @JavascriptInterface public boolean export(String content) {
            if (content == null || content.length() > 1_000_000) return false;
            runOnUiThread(() -> {
                exportText = content;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("text/markdown")
                    .putExtra(Intent.EXTRA_TITLE, "TaleSeed-manuscrito.md");
                try { startActivityForResult(intent, EXPORT); }
                catch (Exception e) {
                    exportText = null;
                    Toast.makeText(StudioActivity.this, "Nenhum seletor de arquivos disponível.", Toast.LENGTH_LONG).show();
                }
            });
            return true;
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != EXPORT) return;
        String content = exportText;
        exportText = null;
        if (result != RESULT_OK || data == null || data.getData() == null || content == null) return;
        try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "w")) {
            if (out == null) throw new IllegalStateException();
            out.write(content.getBytes(StandardCharsets.UTF_8));
            Toast.makeText(this, "Manuscrito salvo.", Toast.LENGTH_SHORT).show();
        } catch (Exception ignored) {
            Toast.makeText(this, "Não consegui salvar o manuscrito.", Toast.LENGTH_LONG).show();
        }
    }
}
