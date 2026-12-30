package com.gonji.finance;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.widget.FrameLayout;
import android.webkit.JsResult;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.net.http.SslError;
import android.widget.Toast;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import org.json.JSONObject;
import java.io.OutputStream;
import java.util.Collections;

public class MainActivity extends Activity {
    private static final String START_URL = "https://kdcacademy.github.io/gonji-couple-finance/";
    private static final String SITE_ORIGIN = "https://kdcacademy.github.io";
    private static final int PICK_FILE = 101;
    private static final int SAVE_FILE = 102;
    private static final int MAX_BACKUP_BYTES = 10 * 1024 * 1024;
    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private byte[] pendingDownload;

    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(root);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // User-selected files from the Android document picker.
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl();
                if (isTrustedPage(uri)) return false;
                if ("https".equalsIgnoreCase(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException ignored) { toast("이 링크를 열 앱이 없습니다."); }
                }
                return true;
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                toast("보안 연결을 확인할 수 없습니다.");
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/png", "image/jpeg", "image/webp", "application/json"});
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivityForResult(intent, PICK_FILE); }
                catch (ActivityNotFoundException e) { fileCallback=null; callback.onReceiveValue(null); toast("파일 선택기를 열 수 없습니다."); }
                return true;
            }
            @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                if (!isTrustedPage(Uri.parse(url))) { result.cancel(); return true; }
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setPositiveButton("확인", (d,w)->result.confirm()).setOnCancelListener(d->result.cancel()).show();
                return true;
            }
            @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                if (!isTrustedPage(Uri.parse(url))) { result.cancel(); return true; }
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setPositiveButton("확인", (d,w)->result.confirm()).setNegativeButton("취소", (d,w)->result.cancel()).setOnCancelListener(d->result.cancel()).show();
                return true;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "GonjiNativeDownload", Collections.singleton(SITE_ORIGIN),
                (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                    if (!isMainFrame || !SITE_ORIGIN.equals(sourceOrigin.toString()) || !isTrustedPage(Uri.parse(view.getUrl()))) return;
                    try {
                        JSONObject request = new JSONObject(message.getData());
                        String name = request.getString("name"), type = request.getString("type"), encoded = request.getString("base64");
                        if (!(type.equals("application/json") || type.equals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")) || encoded.length() > (MAX_BACKUP_BYTES * 4L / 3L + 16)) throw new IllegalArgumentException();
                        byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                        if (bytes.length == 0 || bytes.length > MAX_BACKUP_BYTES || pendingDownload != null) throw new IllegalArgumentException();
                        pendingDownload = bytes;
                        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType(type);
                        intent.putExtra(Intent.EXTRA_TITLE, name.replaceAll("[\\\\/:*?\"<>|]", "_"));
                        try { startActivityForResult(intent, SAVE_FILE); }
                        catch (ActivityNotFoundException e) { pendingDownload=null; toast("저장 위치 선택기를 열 수 없습니다."); }
                    } catch (Exception e) { toast("파일을 저장할 수 없습니다. 다시 시도해 주세요."); }
                });
        }
        web.setDownloadListener((url, userAgent, disposition, mimeType, contentLength) -> toast("Android 시스템 WebView를 최신 버전으로 업데이트해 주세요."));
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(START_URL);
    }

    private static boolean isTrustedPage(Uri uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme()) || !"kdcacademy.github.io".equalsIgnoreCase(uri.getHost()) || (uri.getPort()!=-1 && uri.getPort()!=443)) return false;
        String path = uri.getPath();
        return path != null && (path.equals("/gonji-couple-finance") || path.startsWith("/gonji-couple-finance/"));
    }
    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_FILE && fileCallback != null) {
            Uri[] result = resultCode == RESULT_OK ? WebChromeClient.FileChooserParams.parseResult(resultCode, data) : null;
            if (result != null) for (Uri uri : result) if (uri == null || !"content".equals(uri.getScheme())) { result=null; break; }
            fileCallback.onReceiveValue(result); fileCallback=null;
        } else if (requestCode == SAVE_FILE) {
            byte[] bytes=pendingDownload; pendingDownload=null;
            Uri uri=data == null ? null : data.getData();
            if (resultCode == RESULT_OK && bytes != null && uri != null && "content".equals(uri.getScheme())) {
                try (OutputStream out=getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new Exception();
                    out.write(bytes); toast("파일을 저장했습니다.");
                } catch (Exception e) { toast("파일 저장에 실패했습니다."); }
            }
        }
    }
    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }
    @Override protected void onSaveInstanceState(Bundle outState) { super.onSaveInstanceState(outState); web.saveState(outState); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onDestroy() { if(fileCallback!=null) fileCallback.onReceiveValue(null); super.onDestroy(); }
}
