package com.tvbox.desktop;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.UiModeManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final int FILE_PICK_REQ = 1001;
    private static final int DIR_PICK_REQ = 1002;

    private LocalServer localServer;
    private int serverPort = 0;
    private WebView webView;
    private FrameLayout rootLayout;
    private View customView = null;
    private WebChromeClient.CustomViewCallback customViewCallback = null;
    private ValueCallback<Uri[]> filePathCallback = null;
    private volatile String pendingDirReqId = null;
    private volatile boolean isLandscapeFs = false;
    private volatile boolean tvMode = false;
    private volatile boolean textInputMode = false;
    private volatile boolean darkTheme = true;
    private volatile boolean bgAudioMode = false;
    private volatile String bgAudioTitle = "TVBox 后台听剧";
    private PowerManager.WakeLock bgWakeLock = null;
    private MediaSession mediaSession = null;
    private BroadcastReceiver mediaActionReceiver = null;
    private volatile int insetTopDp = 0;
    private volatile int insetBottomDp = 0;
    private long lastBackMs = 0L;

    private boolean isTvDevice() {
        try {
            UiModeManager um = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
            if (um != null && um.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) {
                return true;
            }
        } catch (Throwable ignored) {}
        try {
            PackageManager pm = getPackageManager();
            if (pm != null && (pm.hasSystemFeature("android.software.leanback")
                    || pm.hasSystemFeature("android.hardware.type.television")
                    || pm.hasSystemFeature("amazon.hardware.fire_tv"))) {
                return true;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        tvMode = isTvDevice();

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#0B0C0F"));
        rootLayout.setFitsSystemWindows(false);
        setContentView(rootLayout);
        rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            int topPx = insets.getSystemWindowInsetTop();
            int botPx = insets.getSystemWindowInsetBottom();
            insetTopDp = Math.round(topPx / density);
            insetBottomDp = Math.round(botPx / density);
            pushSafeAreaToWeb();
            return insets;
        });
        applySystemBarColors();

        if (tvMode) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            hideSystemBars(true);
        }

        localServer = new LocalServer(this);
        localServer.setRemoteCommandListener(jsonPayload -> runOnUiThread(() -> {
            if (webView == null || isDestroyed() || isFinishing()) return;
            String safe = JSONObject.quote(jsonPayload != null ? jsonPayload : "{}")
                    .replace("\u2028", "\\u2028")
                    .replace("\u2029", "\\u2029");
            webView.evaluateJavascript("window.__tvboxRemotePush && window.__tvboxRemotePush(" + safe + ");", null);
        }));
        try {
            serverPort = localServer.start();
        } catch (Exception e) {
            Toast.makeText(this, "本地服务启动失败: " + e.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0B0C0F"));
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        if (tvMode) {
            webView.requestFocus();
        }

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setAllowFileAccessFromFileURLs(false);
        ws.setAllowUniversalAccessFromFileURLs(false);
        ws.setGeolocationEnabled(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        ws.setUseWideViewPort(false);
        ws.setLoadWithOverviewMode(false);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setTextZoom(100);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new HostBridge(), "AndroidHost");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null) {
                    String scheme = uri.getScheme();
                    String host = uri.getHost();
                    if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                            && ("127.0.0.1".equals(host) || "localhost".equals(host))) {
                        return false;
                    }
                    if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, uri));
                        } catch (Exception ignored) {}
                    }
                    return true;
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (tvMode && view != null) {
                    view.evaluateJavascript("document.body && document.body.classList.add('tv-mode','tv-focus-active');", null);
                }
                pushSafeAreaToWeb();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                customView.setBackgroundColor(Color.BLACK);
                webView.setVisibility(View.GONE);
                rootLayout.addView(customView, new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                ));
                applyFullscreenState(true);
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                applyFullscreenState(false);
                rootLayout.removeView(customView);
                customView = null;
                webView.setVisibility(View.VISIBLE);
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
            }

            @Override
            public boolean onShowFileChooser(WebView wv, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, FILE_PICK_REQ);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        webView.loadUrl("http://127.0.0.1:" + serverPort + "/index.html");
    }

    private void pushSafeAreaToWeb() {
        if (webView == null || isDestroyed() || isFinishing()) return;
        int top = (isLandscapeFs || tvMode) ? 0 : insetTopDp;
        int bot = (isLandscapeFs || tvMode) ? 0 : insetBottomDp;
        String js = "if(document.documentElement&&document.documentElement.style){"
                + "document.documentElement.style.setProperty('--sat','" + top + "px');"
                + "document.documentElement.style.setProperty('--sab','" + bot + "px');}";
        webView.post(() -> {
            if (webView != null && !isDestroyed() && !isFinishing()) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private void applySystemBarColors() {
        int bg = darkTheme ? Color.parseColor("#0B0C0F") : Color.parseColor("#F5F5F7");
        int navCol = darkTheme ? Color.parseColor("#CC0E0F12") : Color.parseColor("#E6F5F5F7");
        if (rootLayout != null && !isLandscapeFs) {
            rootLayout.setBackgroundColor(bg);
        }
        if (webView != null) {
            webView.setBackgroundColor(bg);
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                getWindow().setStatusBarColor(isLandscapeFs ? Color.BLACK : Color.TRANSPARENT);
                getWindow().setNavigationBarColor(isLandscapeFs ? Color.BLACK : (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? Color.TRANSPARENT : navCol));
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                getWindow().setNavigationBarContrastEnforced(false);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                getWindow().setAttributes(lp);
            }
        } catch (Throwable ignored) {}
        if (!isLandscapeFs && !tvMode) {
            hideSystemBars(false);
        }
        pushSafeAreaToWeb();
    }

    private void applyFullscreenState(boolean fullscreen) {
        isLandscapeFs = fullscreen;
        rootLayout.setFitsSystemWindows(false);
        rootLayout.setBackgroundColor(fullscreen ? Color.BLACK : (darkTheme ? Color.parseColor("#0B0C0F") : Color.parseColor("#F5F5F7")));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        if (fullscreen || tvMode) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        hideSystemBars(fullscreen || tvMode);
        applySystemBarColors();
    }

    private void hideSystemBars(boolean hide) {
        View decor = getWindow().getDecorView();
        if (hide) {
            decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        } else {
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (!darkTheme && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            }
            if (!darkTheme && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_PICK_REQ && filePathCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                String dataStr = data.getDataString();
                if (dataStr != null) {
                    result = new Uri[]{Uri.parse(dataStr)};
                }
            }
            filePathCallback.onReceiveValue(result);
            filePathCallback = null;
        }
        if (requestCode == DIR_PICK_REQ) {
            final String reqId = pendingDirReqId;
            pendingDirReqId = null;
            if (reqId == null) return;
            if (resultCode == RESULT_OK && data != null && data.getData() != null && localServer != null) {
                final Uri treeUri = data.getData();
                try {
                    getContentResolver().takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Exception ignored) {}
                new Thread(() -> {
                    String payload;
                    try {
                        payload = localServer.registerAndScanTreeUri(treeUri);
                    } catch (Exception e) {
                        payload = "{\"error\":" + JSONObject.quote(e.getMessage() != null ? e.getMessage() : "扫描失败") + "}";
                    }
                    final String out = payload;
                    runOnUiThread(() -> {
                        if (webView == null || isDestroyed() || isFinishing()) return;
                        String safeId = JSONObject.quote(reqId);
                        String safeOut = JSONObject.quote(out).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
                        webView.evaluateJavascript("window.__tvboxDirPickDone && window.__tvboxDirPickDone(" + safeId + "," + safeOut + ");", null);
                    });
                }).start();
            } else {
                runOnUiThread(() -> {
                    if (webView == null || isDestroyed() || isFinishing()) return;
                    webView.evaluateJavascript("window.__tvboxDirPickDone && window.__tvboxDirPickDone(" + JSONObject.quote(reqId) + ",\"null\");", null);
                });
            }
        }
    }

    private String mapRemoteKeyAction(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER: return "ok";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK: return "playpause";
            case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE: return "pause";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "ff";
            case KeyEvent.KEYCODE_MEDIA_REWIND: return "rw";
            case KeyEvent.KEYCODE_MEDIA_NEXT: return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return "prev";
            case KeyEvent.KEYCODE_MENU: return "menu";
            default: return null;
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int keyCode = event.getKeyCode();
        // Always let system volume, power, and home keys pass through to TCL TV OS
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_VOLUME_MUTE
                || keyCode == KeyEvent.KEYCODE_HOME
                || keyCode == KeyEvent.KEYCODE_POWER
                || keyCode == KeyEvent.KEYCODE_TV) {
            return super.dispatchKeyEvent(event);
        }
        // Let virtual keyboard / IME work normally while user is actively typing in an input
        if (textInputMode && keyCode != KeyEvent.KEYCODE_BACK
                && keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                && keyCode != KeyEvent.KEYCODE_MEDIA_FAST_FORWARD
                && keyCode != KeyEvent.KEYCODE_MEDIA_REWIND) {
            return super.dispatchKeyEvent(event);
        }
        String action = mapRemoteKeyAction(keyCode);
        if (action != null && webView != null && customView == null) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                webView.evaluateJavascript(
                        "window.__tvboxRemoteKey && window.__tvboxRemoteKey(" + JSONObject.quote(action) + ");",
                        null
                );
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (textInputMode) {
            textInputMode = false;
            if (webView != null) {
                webView.evaluateJavascript("window.__tvboxExitTextEdit && window.__tvboxExitTextEdit()", null);
            }
            return;
        }
        if (customView != null) {
            if (webView != null) {
                webView.evaluateJavascript("document.exitFullscreen && document.exitFullscreen()", null);
            }
            return;
        }
        if (isLandscapeFs) {
            if (webView != null) {
                webView.evaluateJavascript("window.__tvboxExitFs && window.__tvboxExitFs()", null);
            }
            applyFullscreenState(false);
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackMs < 2000) {
            finish();
        } else {
            lastBackMs = now;
            Toast.makeText(this, "再按一次退出 TVBox", Toast.LENGTH_SHORT).show();
        }
    }

    private static final String BG_AUDIO_CH = "tvbox_bg_audio";
    private static final int BG_AUDIO_NOTIF_ID = 19901;

    private void sendMediaActionToWeb(String action) {
        runOnUiThread(() -> {
            if (webView == null || isDestroyed() || isFinishing()) return;
            String safe = JSONObject.quote("{\"type\":\"media\",\"action\":" + JSONObject.quote(action) + "}");
            webView.evaluateJavascript("window.__tvboxRemotePush && window.__tvboxRemotePush(" + safe + ");", null);
        });
    }

    private void applyBackgroundAudio(boolean enabled, String title) {
        bgAudioMode = enabled;
        if (title != null && !title.isEmpty()) bgAudioTitle = title;
        try {
            if (enabled) {
                if (bgWakeLock == null) {
                    PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                    if (pm != null) {
                        bgWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TVBox:BgAudio");
                        bgWakeLock.setReferenceCounted(false);
                    }
                }
                if (bgWakeLock != null && !bgWakeLock.isHeld()) {
                    bgWakeLock.acquire(4 * 60 * 60 * 1000L);
                }
                if (mediaSession == null) {
                    mediaSession = new MediaSession(this, "TVBoxMediaSession");
                    mediaSession.setCallback(new MediaSession.Callback() {
                        @Override public void onPlay() { sendMediaActionToWeb("playpause"); }
                        @Override public void onPause() { sendMediaActionToWeb("playpause"); }
                        @Override public void onSkipToNext() { sendMediaActionToWeb("next"); }
                        @Override public void onSkipToPrevious() { sendMediaActionToWeb("prev"); }
                    });
                    mediaSession.setPlaybackState(new PlaybackState.Builder()
                            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS)
                            .setState(PlaybackState.STATE_PLAYING, 0L, 1.0f)
                            .build());
                    mediaSession.setActive(true);
                }
                if (mediaActionReceiver == null) {
                    mediaActionReceiver = new BroadcastReceiver() {
                        @Override
                        public void onReceive(Context c, Intent i) {
                            String act = i != null ? i.getStringExtra("act") : null;
                            if (act != null) sendMediaActionToWeb(act);
                        }
                    };
                    IntentFilter inf = new IntentFilter("com.tvbox.desktop.BG_MEDIA_ACT");
                    if (Build.VERSION.SDK_INT >= 33) {
                        registerReceiver(mediaActionReceiver, inf, Context.RECEIVER_NOT_EXPORTED);
                    } else {
                        registerReceiver(mediaActionReceiver, inf);
                    }
                }
                showBgAudioNotification();
            } else {
                releaseBackgroundAudio();
            }
        } catch (Throwable ignored) {}
    }

    private void showBgAudioNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(BG_AUDIO_CH, "后台听剧播放", NotificationManager.IMPORTANCE_LOW);
                ch.setSound(null, null);
                nm.createNotificationChannel(ch);
            }
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            Intent openIntent = new Intent(this, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent openPi = PendingIntent.getActivity(this, 10, openIntent, piFlags);

            Intent prevI = new Intent("com.tvbox.desktop.BG_MEDIA_ACT").setPackage(getPackageName()).putExtra("act", "prev");
            Intent ppI = new Intent("com.tvbox.desktop.BG_MEDIA_ACT").setPackage(getPackageName()).putExtra("act", "playpause");
            Intent nextI = new Intent("com.tvbox.desktop.BG_MEDIA_ACT").setPackage(getPackageName()).putExtra("act", "next");

            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, BG_AUDIO_CH)
                    : new Notification.Builder(this);
            b.setSmallIcon(android.R.drawable.ic_media_play)
                    .setContentTitle(bgAudioTitle)
                    .setContentText("熄屏后台听剧已开启 · 点此返回")
                    .setContentIntent(openPi)
                    .setOngoing(true)
                    .addAction(android.R.drawable.ic_media_previous, "上集", PendingIntent.getBroadcast(this, 11, prevI, piFlags))
                    .addAction(android.R.drawable.ic_media_pause, "暂停/播", PendingIntent.getBroadcast(this, 12, ppI, piFlags))
                    .addAction(android.R.drawable.ic_media_next, "下集", PendingIntent.getBroadcast(this, 13, nextI, piFlags));
            if (mediaSession != null) {
                b.setStyle(new Notification.MediaStyle().setMediaSession(mediaSession.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
            }
            nm.notify(BG_AUDIO_NOTIF_ID, b.build());
        } catch (Throwable ignored) {}
    }

    private void releaseBackgroundAudio() {
        bgAudioMode = false;
        try {
            if (bgWakeLock != null && bgWakeLock.isHeld()) bgWakeLock.release();
        } catch (Throwable ignored) {}
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
                mediaSession.release();
                mediaSession = null;
            }
        } catch (Throwable ignored) {}
        try {
            if (mediaActionReceiver != null) {
                unregisterReceiver(mediaActionReceiver);
                mediaActionReceiver = null;
            }
        } catch (Throwable ignored) {}
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(BG_AUDIO_NOTIF_ID);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null && !bgAudioMode) {
            webView.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        releaseBackgroundAudio();
        if (webView != null) {
            if (rootLayout != null) rootLayout.removeView(webView);
            webView.destroy();
            webView = null;
        }
        if (localServer != null) {
            localServer.stop();
            localServer = null;
        }
        super.onDestroy();
    }

    class HostBridge {
        @JavascriptInterface
        public void openExternal(String url) {
            runOnUiThread(() -> {
                try {
                    Uri u = Uri.parse(url != null ? url.trim() : "");
                    String sch = u.getScheme();
                    if (!"http".equalsIgnoreCase(sch) && !"https".equalsIgnoreCase(sch)) {
                        Toast.makeText(MainActivity.this, "仅支持打开 http/https 链接", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    Intent i = new Intent(Intent.ACTION_VIEW, u);
                    startActivity(i);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "无法打开链接", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void openVideoPlayer(String url, String title) {
            runOnUiThread(() -> {
                try {
                    Uri u = Uri.parse(url != null ? url.trim() : "");
                    String sch = u.getScheme();
                    if (!"http".equalsIgnoreCase(sch) && !"https".equalsIgnoreCase(sch) && !"content".equalsIgnoreCase(sch)) {
                        Toast.makeText(MainActivity.this, "不支持的播放协议", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(u, "video/*");
                    if (title != null && !title.isEmpty()) {
                        i.putExtra("title", title);
                    }
                    startActivity(Intent.createChooser(i, "选择视频播放器"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "未找到可用的外部播放器", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setFullscreen(final boolean fullscreen) {
            runOnUiThread(() -> applyFullscreenState(fullscreen));
        }

        @JavascriptInterface
        public void setThemeMode(final boolean dark) {
            runOnUiThread(() -> {
                darkTheme = dark;
                applySystemBarColors();
            });
        }

        @JavascriptInterface
        public void fetchNativeAsync(final String reqId, final String bodyJson) {
            final LocalServer srv = localServer;
            if (srv == null) return;
            srv.executeNativeFetchAsync(bodyJson, jsonResult -> runOnUiThread(() -> {
                if (webView == null || isDestroyed() || isFinishing()) return;
                String safeId = JSONObject.quote(reqId != null ? reqId : "");
                String safeRes = JSONObject.quote(jsonResult != null ? jsonResult : "{}")
                        .replace("\u2028", "\\u2028")
                        .replace("\u2029", "\\u2029");
                webView.evaluateJavascript(
                        "window.__tvboxNativeFetchDone && window.__tvboxNativeFetchDone(" + safeId + "," + safeRes + ");",
                        null
                );
            }));
        }
        @JavascriptInterface
        public String startRemotePush() {
            try {
                return localServer != null ? localServer.startRemoteServer() : "";
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void stopRemotePush() {
            if (localServer != null) localServer.stopRemoteServer();
        }

        @JavascriptInterface
        public boolean isTv() {
            return tvMode;
        }

        @JavascriptInterface
        public void setTextInputMode(boolean editing) {
            textInputMode = editing;
        }

        @JavascriptInterface
        public void setScreenBrightness(final float level) {
            runOnUiThread(() -> {
                try {
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = level < 0f
                            ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                            : Math.max(0.03f, Math.min(1.0f, level));
                    getWindow().setAttributes(lp);
                } catch (Throwable ignored) {}
            });
        }

        @JavascriptInterface
        public float getScreenBrightness() {
            try {
                float b = getWindow().getAttributes().screenBrightness;
                return b > 0f ? b : 0.65f;
            } catch (Throwable ignored) {
                return 0.65f;
            }
        }

        @JavascriptInterface
        public void setBackgroundAudio(final boolean enabled, final String title) {
            runOnUiThread(() -> applyBackgroundAudio(enabled, title));
        }

        @JavascriptInterface
        public void pickLocalFolderAsync(final String reqId) {
            runOnUiThread(() -> {
                pendingDirReqId = reqId;
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                    startActivityForResult(i, DIR_PICK_REQ);
                } catch (Exception e) {
                    pendingDirReqId = null;
                    if (webView != null) {
                        webView.evaluateJavascript("window.__tvboxDirPickDone && window.__tvboxDirPickDone(" + JSONObject.quote(reqId) + "," + JSONObject.quote("{\"error\":\"当前电视系统未内置文件夹选择器，可用外部文件管理器或网络订阅源观看\"}") + ");", null);
                    }
                }
            });
        }
    }
}
