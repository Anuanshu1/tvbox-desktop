package com.tvbox.desktop;

import android.content.ContentResolver;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

public class LocalServer {
    static {
        try {
            System.setProperty("http.keepAlive", "false");
            System.setProperty("http.maxConnections", "0");
        } catch (Throwable ignored) {}
    }

    private static final String DEFAULT_UA = "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
    private static final int MAX_SEG_CACHE_BYTES = 48 * 1024 * 1024;
    private static final int MAX_SINGLE_SEG_BYTES = 8 * 1024 * 1024;
    private static final int PREFETCH_LOOKAHEAD_VOD = 8;
    private static final int PREFETCH_LOOKAHEAD_LIVE = 2;

    static class CachedRoute {
        final String route; // "sys", "direct", or DoH IPv4
        final long expiresAt;
        CachedRoute(String route, long expiresAt) { this.route = route; this.expiresAt = expiresAt; }
    }

    static class CachedDoh {
        final List<String> ips;
        final long expiresAt;
        CachedDoh(List<String> ips, long expiresAt) { this.ips = ips; this.expiresAt = expiresAt; }
    }

    static class StreamStats {
        volatile String route = "auto";
        volatile String host = "";
        volatile long recentBps = 0;
        volatile long avgLatencyMs = 0;
        volatile int cacheHits = 0;
        volatile int cacheMisses = 0;
        volatile int errors = 0;
        volatile String lastError = "";
        final List<Long> bpsSamples = new ArrayList<>();
        final List<Long> latSamples = new ArrayList<>();

        synchronized void recordSample(String r, String h, long bytes, long ms) {
            if (r != null && !r.isEmpty()) this.route = r;
            if (h != null && !h.isEmpty()) this.host = h;
            if (bytes >= 8192 && ms > 0) {
                long bps = Math.round(bytes * 1000.0 / Math.max(20L, ms));
                bpsSamples.add(bps);
                if (bpsSamples.size() > 8) bpsSamples.remove(0);
                long sum = 0;
                for (Long v : bpsSamples) sum += v;
                this.recentBps = sum / bpsSamples.size();
            }
            if (ms > 0) {
                latSamples.add(ms);
                if (latSamples.size() > 8) latSamples.remove(0);
                long sum = 0;
                for (Long v : latSamples) sum += v;
                this.avgLatencyMs = sum / latSamples.size();
            }
        }

        synchronized void recordError(String msg) {
            this.errors++;
            if (msg != null) this.lastError = msg;
        }
    }

    private final ConcurrentHashMap<String, CachedRoute> bestRouteCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CachedDoh> dohCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, StreamStats> streamStats = new ConcurrentHashMap<>();

    private final Context context;
    private final AssetManager assets;
    private final File dataDir;
    private final ExecutorService httpPool = Executors.newCachedThreadPool();
    private final ExecutorService prefetchPool = Executors.newFixedThreadPool(3);
    private final Object storeLock = new Object();
    private ServerSocket serverSocket;
    private ServerSocket remoteSocket;
    private int remotePort = 0;
    private volatile boolean remoteRunning = false;
    private volatile RemoteCommandListener remoteListener = null;
    private volatile boolean running = false;
    private int port = 0;

    public interface RemoteCommandListener {
        void onCommand(String jsonPayload);
    }

    public void setRemoteCommandListener(RemoteCommandListener listener) {
        this.remoteListener = listener;
    }

    private String getLanIpv4() {
        try {
            java.util.Enumeration<java.net.NetworkInterface> nics = java.net.NetworkInterface.getNetworkInterfaces();
            while (nics.hasMoreElements()) {
                java.net.NetworkInterface nic = nics.nextElement();
                if (!nic.isUp() || nic.isLoopback()) continue;
                java.util.Enumeration<InetAddress> addrs = nic.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof java.net.Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                        return addr.getHostAddress();
                    }
                }
            }
        } catch (Throwable ignored) {}
        return "127.0.0.1";
    }

    private volatile String remoteToken = "";
    private final Object partyLock = new Object();
    private String partyCode = "";
    private JSONObject partyState = null;
    private final List<JSONObject> partyMessages = new ArrayList<>();

    public String createPartyRoomJson() throws IOException {
        String baseUrl = startRemoteServer();
        synchronized (partyLock) {
            if (partyCode == null || partyCode.isEmpty()) {
                byte[] b = new byte[3];
                new java.security.SecureRandom().nextBytes(b);
                StringBuilder sb = new StringBuilder();
                for (byte x : b) sb.append(String.format(Locale.ROOT, "%02X", x & 0xff));
                partyCode = sb.toString();
            }
            if (partyState == null) partyState = new JSONObject();
            String joinUrl = baseUrl + "&party=" + partyCode;
            try {
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("code", partyCode);
                res.put("joinUrl", joinUrl);
                res.put("token", remoteToken);
                return res.toString();
            } catch (Throwable e) {
                return "{\"ok\":false}";
            }
        }
    }

    public String updatePartyStateJson(byte[] reqBody) {
        synchronized (partyLock) {
            try {
                JSONObject patch = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                if (partyState == null) partyState = new JSONObject();
                Iterator<String> keys = patch.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    partyState.put(k, patch.get(k));
                }
                partyState.put("updatedAt", System.currentTimeMillis());
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("code", partyCode);
                JSONArray msgs = new JSONArray();
                for (JSONObject m : partyMessages) msgs.put(m);
                res.put("messages", msgs);
                return res.toString();
            } catch (Throwable e) {
                return "{\"ok\":false}";
            }
        }
    }

    public void leavePartyRoom() {
        synchronized (partyLock) {
            partyCode = "";
            partyState = null;
            partyMessages.clear();
        }
    }

    private void addPartyChat(String sender, String text) {
        if (text == null || text.trim().isEmpty()) return;
        synchronized (partyLock) {
            try {
                JSONObject m = new JSONObject();
                m.put("id", System.currentTimeMillis() + "-" + partyMessages.size());
                m.put("sender", sender != null && !sender.isEmpty() ? sender.substring(0, Math.min(20, sender.length())) : "伙伴");
                String t = text.trim();
                m.put("text", t.substring(0, Math.min(120, t.length())));
                m.put("ts", System.currentTimeMillis());
                partyMessages.add(m);
                while (partyMessages.size() > 40) partyMessages.remove(0);
            } catch (Throwable ignored) {}
        }
    }

    public synchronized String startRemoteServer() throws IOException {
        if (remoteRunning && remoteSocket != null && !remoteSocket.isClosed()) {
            return "http://" + getLanIpv4() + ":" + remotePort + "/?token=" + remoteToken;
        }
        byte[] rnd = new byte[6];
        new java.security.SecureRandom().nextBytes(rnd);
        StringBuilder tokSb = new StringBuilder();
        for (byte b : rnd) tokSb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        remoteToken = tokSb.toString();
        remoteSocket = new ServerSocket(0, 16, InetAddress.getByName("0.0.0.0"));
        remotePort = remoteSocket.getLocalPort();
        remoteRunning = true;
        final ServerSocket rs = remoteSocket;
        httpPool.execute(() -> {
            while (remoteRunning && !rs.isClosed()) {
                try {
                    Socket sock = rs.accept();
                    sock.setSoTimeout(15000);
                    httpPool.execute(() -> handleRemoteSocket(sock));
                } catch (IOException ignored) {
                    if (!remoteRunning) break;
                }
            }
        });
        return "http://" + getLanIpv4() + ":" + remotePort + "/?token=" + remoteToken;
    }

    public synchronized void stopRemoteServer() {
        remoteRunning = false;
        remoteToken = "";
        try {
            if (remoteSocket != null) remoteSocket.close();
        } catch (IOException ignored) {}
        remoteSocket = null;
        remotePort = 0;
    }

    private void handleRemoteSocket(Socket sock) {
        try (Socket s = sock) {
            InputStream in = new BufferedInputStream(s.getInputStream(), 8192);
            OutputStream out = s.getOutputStream();
            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];
            int qIdx = rawTarget.indexOf('?');
            String path = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
            Map<String, String> rQuery = parseQuery(qIdx >= 0 ? rawTarget.substring(qIdx + 1) : "");
            int contentLength = 0;
            String headerToken = "";
            String hLine;
            while ((hLine = readLine(in)) != null && !hLine.isEmpty()) {
                int colon = hLine.indexOf(':');
                if (colon > 0) {
                    String hk = hLine.substring(0, colon).trim();
                    String hv = hLine.substring(colon + 1).trim();
                    if ("content-length".equalsIgnoreCase(hk)) {
                        try { contentLength = Integer.parseInt(hv); } catch (NumberFormatException ignored) {}
                    } else if ("x-tvbox-token".equalsIgnoreCase(hk)) {
                        headerToken = hv;
                    }
                }
            }
            String reqTok = !headerToken.isEmpty() ? headerToken : (rQuery.get("token") != null ? rQuery.get("token") : "");
            if (remoteToken.isEmpty() || !remoteToken.equals(reqTok)) {
                sendText(out, 401, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"未授权访问，请扫描二维码访问\"}");
                return;
            }
            if ("GET".equals(method) && "/_party/state".equals(path)) {
                String code = rQuery.get("code") != null ? rQuery.get("code").trim().toUpperCase(Locale.ROOT) : "";
                synchronized (partyLock) {
                    if (partyCode == null || partyCode.isEmpty() || (!code.isEmpty() && !partyCode.equals(code))) {
                        sendText(out, 404, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"房间不存在\"}");
                        return;
                    }
                    try {
                        JSONObject res = new JSONObject();
                        res.put("ok", true);
                        res.put("code", partyCode);
                        res.put("state", partyState != null ? partyState : new JSONObject());
                        JSONArray msgs = new JSONArray();
                        for (JSONObject m : partyMessages) msgs.put(m);
                        res.put("messages", msgs);
                        sendText(out, 200, "application/json; charset=utf-8", res.toString());
                    } catch (Throwable e) {
                        sendText(out, 500, "application/json; charset=utf-8", "{\"ok\":false}");
                    }
                }
                return;
            }
            if ("POST".equals(method) && "/_party/chat".equals(path)) {
                if (contentLength <= 0 || contentLength > 4096) {
                    sendText(out, 400, "application/json; charset=utf-8", "{\"ok\":false}");
                    return;
                }
                byte[] body = readExact(in, contentLength);
                JSONObject obj = new JSONObject(new String(body, StandardCharsets.UTF_8));
                addPartyChat(obj.optString("sender", "伙伴"), obj.optString("text", ""));
                sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                return;
            }
            if ("POST".equals(method) && path.startsWith("/remote/push")) {
                if (contentLength <= 0 || contentLength > 16384) {
                    sendText(out, 400, "application/json; charset=utf-8", "{\"ok\":false}");
                    return;
                }
                byte[] body = readExact(in, contentLength);
                String payload = new String(body, StandardCharsets.UTF_8);
                JSONObject obj = new JSONObject(payload);
                String cmdType = obj.optString("type", "");
                if (!"search".equals(cmdType) && !"source".equals(cmdType) && !"play".equals(cmdType) && !"media".equals(cmdType)) {
                    sendText(out, 400, "application/json; charset=utf-8", "{\"ok\":false}");
                    return;
                }
                if ("source".equals(cmdType)) {
                    String su = obj.optString("url", "");
                    if (!su.startsWith("http://") && !su.startsWith("https://")) {
                        sendText(out, 400, "application/json; charset=utf-8", "{\"ok\":false}");
                        return;
                    }
                }
                RemoteCommandListener l = this.remoteListener;
                if (l != null) l.onCommand(payload);
                sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                return;
            }
            String tokJs = JSONObject.quote(remoteToken);
            String html = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1\"/><title>TVBox 虚拟遥控器</title><style>*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#0b0c0f;color:#f4f4f5;padding:16px}.card{max-width:440px;margin:0 auto 12px;background:#14161a;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:16px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 10px;color:#9ca3af;font-size:12px}input{width:100%;height:42px;padding:0 12px;border:1px solid rgba(255,255,255,.12);border-radius:10px;background:#0d0e11;color:#f4f4f5;font-size:14px;margin-bottom:8px;outline:none}button{width:100%;height:40px;border:none;border-radius:10px;background:#f4f4f5;color:#0b0c0f;font-size:14px;font-weight:600;cursor:pointer}.row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px}.btn-dark{background:#1e2128;color:#f4f4f5;border:1px solid rgba(255,255,255,.1)}.btn-gold{background:rgba(226,184,121,.16);color:#e2b879;border:1px solid rgba(226,184,121,.45)}.msg{margin-top:8px;font-size:12px;color:#e2b879;min-height:16px}</style></head><body><div class=\"card\"><h1>电视虚拟遥控器</h1><p>实时控制当前 TVBox 播放与选集</p><div class=\"row\"><button class=\"btn-dark\" onclick=\"mc('rw')\">⏪ -10s</button><button class=\"btn-gold\" onclick=\"mc('playpause')\">⏯ 暂停/播</button><button class=\"btn-dark\" onclick=\"mc('ff')\">+10s ⏩</button></div><div class=\"row\"><button class=\"btn-dark\" onclick=\"mc('prev')\">⏮ 上一集</button><button class=\"btn-dark\" onclick=\"mc('fs')\">⛶ 全屏</button><button class=\"btn-dark\" onclick=\"mc('next')\">下一集 ⏭</button></div><div class=\"row\"><button class=\"btn-dark\" onclick=\"mc('voldown')\">🔉 音量-</button><button class=\"btn-dark\" onclick=\"mc('skip')\">⚡ 跳过+15s</button><button class=\"btn-dark\" onclick=\"mc('volup')\">🔊 音量+</button></div><div id=\"m0\" class=\"msg\"></div></div><div class=\"card\"><h1>语音 / 文字搜片</h1><p>输入影片名，立即在电视搜索</p><input id=\"wd\" placeholder=\"例如：流浪地球\" onkeydown=\"if(event.key==='Enter')ss()\"/><button onclick=\"ss()\">立即搜索</button><div id=\"m1\" class=\"msg\"></div></div><div class=\"card\"><h1>推送在线视频源</h1><p>粘贴 JSON 订阅地址</p><input id=\"sn\" placeholder=\"名称（可选）\"/><input id=\"su\" placeholder=\"https://.../sources.json\"/><button class=\"btn-dark\" onclick=\"sr()\">推送并同步</button><div id=\"m2\" class=\"msg\"></div></div><script>async function p(d){const r=await fetch('/remote/push',{method:'POST',headers:{'Content-Type':'application/json','X-TVBox-Token':" + tokJs + "},body:JSON.stringify(d)});if(!r.ok)throw new Error('HTTP '+r.status)}async function mc(action){try{await p({type:'media',action});document.getElementById('m0').textContent='已发送：'+action}catch(e){document.getElementById('m0').textContent=e.message}}async function ss(){const wd=document.getElementById('wd').value.trim();if(!wd)return;try{await p({type:'search',wd});document.getElementById('m1').textContent='已推送搜索：'+wd}catch(e){document.getElementById('m1').textContent=e.message}}async function sr(){const url=document.getElementById('su').value.trim(),name=document.getElementById('sn').value.trim();if(!/^https?:\\/\\//i.test(url))return;try{await p({type:'source',url,name});document.getElementById('m2').textContent='已推送订阅源'}catch(e){document.getElementById('m2').textContent=e.message}}</script></body></html>";
            sendText(out, 200, "text/html; charset=utf-8", html);
        } catch (Throwable ignored) {}
    }

    private final LruCache<String, SegData> segCache = new LruCache<String, SegData>(MAX_SEG_CACHE_BYTES) {
        @Override
        protected int sizeOf(String key, SegData value) {
            return Math.max(1, value.data.length);
        }
    };
    private final ConcurrentHashMap<String, CompletableFuture<SegData>> inflightSegs = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, StreamPlan> streamPlans = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> inflightSid = new ConcurrentHashMap<>();

    static class SegData {
        final int statusCode;
        final String contentType;
        final String contentRange;
        final String acceptRanges;
        final byte[] data;

        SegData(int statusCode, String contentType, String contentRange, String acceptRanges, byte[] data) {
            this.statusCode = statusCode;
            this.contentType = contentType;
            this.contentRange = contentRange;
            this.acceptRanges = acceptRanges;
            this.data = data;
        }
    }

    static class PlanItem {
        final String url;
        final String range;
        PlanItem(String url, String range) {
            this.url = url;
            this.range = range;
        }
    }

    static class StreamPlan {
        final String sid;
        final boolean isLive;
        final String referer;
        final List<PlanItem> items;
        final Map<String, Integer> idxMap;
        volatile boolean stopped = false;

        StreamPlan(String sid, boolean isLive, String referer, List<PlanItem> items, Map<String, Integer> idxMap) {
            this.sid = sid;
            this.isLive = isLive;
            this.referer = referer;
            this.items = items;
            this.idxMap = idxMap;
        }
    }

    private final AndroidMediaTools mediaTools;

    public LocalServer(Context ctx) {
        this.context = ctx.getApplicationContext();
        this.assets = this.context.getAssets();
        this.dataDir = new File(this.context.getFilesDir(), "data");
        if (!this.dataDir.exists()) {
            this.dataDir.mkdirs();
        }
        this.mediaTools = new AndroidMediaTools(this.context);
    }

    public int start() throws IOException {
        serverSocket = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;
        httpPool.execute(() -> {
            while (running && !serverSocket.isClosed()) {
                try {
                    Socket sock = serverSocket.accept();
                    sock.setTcpNoDelay(true);
                    sock.setSoTimeout(30000);
                    httpPool.execute(() -> handleSocket(sock));
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        });
        return port;
    }

    public void stop() {
        running = false;
        stopRemoteServer();
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {}
        mediaTools.shutdown();
        httpPool.shutdownNow();
        prefetchPool.shutdownNow();
    }

    private void handleSocket(Socket sock) {
        try (Socket s = sock) {
            InputStream in = new BufferedInputStream(s.getInputStream(), 16384);
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            Map<String, String> reqHeaders = new HashMap<>();
            String hLine;
            int contentLength = 0;
            while ((hLine = readLine(in)) != null && !hLine.isEmpty()) {
                int colon = hLine.indexOf(':');
                if (colon > 0) {
                    String k = hLine.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    String v = hLine.substring(colon + 1).trim();
                    reqHeaders.put(k, v);
                    if ("content-length".equals(k)) {
                        try { contentLength = Integer.parseInt(v); } catch (NumberFormatException ignored) {}
                    }
                }
            }

            byte[] reqBody = new byte[0];
            if (contentLength > 0 && contentLength < 16 * 1024 * 1024) {
                reqBody = readExact(in, contentLength);
            }

            int qIdx = rawTarget.indexOf('?');
            String path = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
            String queryStr = qIdx >= 0 ? rawTarget.substring(qIdx + 1) : "";
            Map<String, String> query = parseQuery(queryStr);

            String origin = reqHeaders.get("origin");
            if (origin != null && !origin.isEmpty()
                    && !origin.startsWith("http://127.0.0.1:")
                    && !origin.startsWith("http://localhost:")) {
                sendText(out, 403, "text/plain", "Forbidden Origin");
                return;
            }
            if ("OPTIONS".equals(method)) {
                sendCorsNoContent(out);
                return;
            }

            if ("/_native/fetch".equals(path) && "POST".equals(method)) {
                handleNativeFetch(reqBody, out);
                return;
            }
            if ("/_native/store-all".equals(path) && "GET".equals(method)) {
                handleStoreAll(out);
                return;
            }
            if ("/_native/store".equals(path)) {
                handleStore(method, query.get("name"), reqBody, out);
                return;
            }
            if ("/accel/plan".equals(path) && "POST".equals(method)) {
                handleAccelPlan(reqBody, out);
                return;
            }
            if ("/accel/stop".equals(path) && "POST".equals(method)) {
                handleAccelStop(query.get("sid"), out);
                return;
            }
            if ("/accel/seg".equals(path) && "GET".equals(method)) {
                handleAccelSeg(query, reqHeaders.get("range"), out);
                return;
            }
            if ("/accel/stats".equals(path) && "GET".equals(method)) {
                handleAccelStats(query.get("sid"), out);
                return;
            }
            if ("/accel/fetch".equals(path) && "GET".equals(method)) {
                handleAccelFetch(query, out);
                return;
            }
            if ("/local/folders".equals(path) && "GET".equals(method)) {
                handleLocalListFolders(out);
                return;
            }
            if ("/local/scan".equals(path) && "POST".equals(method)) {
                handleLocalScan(query.get("target"), reqBody, out);
                return;
            }
            if ("/local/remove".equals(path) && "POST".equals(method)) {
                handleLocalRemove(query.get("id"), out);
                return;
            }
            if ("/local/file".equals(path) && ("GET".equals(method) || "HEAD".equals(method))) {
                handleLocalFile(query.get("uri"), query.get("name"), reqHeaders.get("range"), "HEAD".equals(method), out);
                return;
            }
            if ("/api/download/list".equals(path) && "GET".equals(method)) {
                sendText(out, 200, "application/json; charset=utf-8", mediaTools.listJson(port));
                return;
            }
            if ("/api/download/start".equals(path) && "POST".equals(method)) {
                try {
                    JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                    sendText(out, 200, "application/json; charset=utf-8", mediaTools.startDownload(body));
                } catch (Throwable e) {
                    sendText(out, 400, "application/json; charset=utf-8", "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
                return;
            }
            if ("/api/download/cancel".equals(path) && "POST".equals(method)) {
                mediaTools.cancelDownload(query.get("id"));
                sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                return;
            }
            if ("/api/download/remove".equals(path) && "POST".equals(method)) {
                mediaTools.removeDownload(query.get("id"), "1".equals(query.get("deleteFile")));
                sendText(out, 200, "application/json; charset=utf-8", mediaTools.listJson(port));
                return;
            }
            if ("/api/download/stats".equals(path) && "GET".equals(method)) {
                sendText(out, 200, "application/json; charset=utf-8", mediaTools.statsJson());
                return;
            }
            if ("/api/download/clear-cache".equals(path) && "POST".equals(method)) {
                sendText(out, 200, "application/json; charset=utf-8", mediaTools.clearTempCacheJson());
                return;
            }
            if ("/api/download/export".equals(path) && "POST".equals(method)) {
                try {
                    sendText(out, 200, "application/json; charset=utf-8", mediaTools.exportToMoviesJson(query.get("id")));
                } catch (Throwable e) {
                    sendText(out, 400, "application/json; charset=utf-8", "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
                return;
            }
            if ("/api/party/create".equals(path) && "POST".equals(method)) {
                sendText(out, 200, "application/json; charset=utf-8", createPartyRoomJson());
                return;
            }
            if ("/api/party/update".equals(path) && "POST".equals(method)) {
                sendText(out, 200, "application/json; charset=utf-8", updatePartyStateJson(reqBody));
                return;
            }
            if ("/api/party/chat".equals(path) && "POST".equals(method)) {
                try {
                    JSONObject obj = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                    addPartyChat(obj.optString("sender", "房主"), obj.optString("text", ""));
                    sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                } catch (Throwable e) {
                    sendText(out, 400, "application/json; charset=utf-8", "{\"ok\":false}");
                }
                return;
            }
            if ("/api/party/leave".equals(path) && "POST".equals(method)) {
                leavePartyRoom();
                sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                return;
            }
            if ("/media/webdav".equals(path) && ("GET".equals(method) || "HEAD".equals(method))) {
                handleMediaWebdavStream(query.get("libId"), query.get("url"), reqHeaders.get("range"), "HEAD".equals(method), out);
                return;
            }
            if ("/api/download/file".equals(path) && ("GET".equals(method) || "HEAD".equals(method))) {
                File f = mediaTools.findFileById(query.get("id"));
                if (f == null) {
                    sendText(out, 404, "text/plain", "Not Found");
                } else {
                    mediaTools.serveDownloadedFile(f, reqHeaders.get("range"), "HEAD".equals(method), out);
                }
                return;
            }
            if ("/api/cast/discover".equals(path) && "GET".equals(method)) {
                sendText(out, 200, "application/json; charset=utf-8", mediaTools.discoverDlnaJson());
                return;
            }
            if ("/api/cast/dlna".equals(path) && "POST".equals(method)) {
                try {
                    JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                    mediaTools.castToDlna(body.optString("controlUrl"), body.optString("mediaUrl"), body.optString("title", "TVBox"));
                    sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                } catch (Throwable e) {
                    sendText(out, 500, "application/json; charset=utf-8", "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
                return;
            }

            handleStaticAsset(path, out);
        } catch (Throwable ignored) {
        }
    }

    private void handleMediaWebdavStream(String libId, String targetUrl, String rangeHdr, boolean headOnly, OutputStream out) throws IOException {
        if (libId == null || libId.isEmpty() || targetUrl == null || targetUrl.isEmpty()) {
            sendText(out, 403, "text/plain", "Forbidden");
            return;
        }
        String user = "";
        String pass = "";
        String libUrl = "";
        synchronized (storeLock) {
            File f = new File(dataDir, "media_libs.json");
            if (f.exists()) {
                try {
                    JSONArray arr = new JSONArray(readFileText(f));
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o != null && libId.equals(o.optString("id"))) {
                            libUrl = o.optString("url", "");
                            user = o.optString("username", "");
                            pass = o.optString("password", "");
                            break;
                        }
                    }
                } catch (Throwable ignored) {}
            }
        }
        if (libUrl.isEmpty()) {
            sendText(out, 403, "text/plain", "Forbidden");
            return;
        }
        URL lu = new URL(libUrl);
        URL tu = new URL(targetUrl);
        if (!lu.getProtocol().equalsIgnoreCase(tu.getProtocol()) || !lu.getHost().equalsIgnoreCase(tu.getHost()) || lu.getPort() != tu.getPort()) {
            sendText(out, 403, "text/plain", "Origin mismatch");
            return;
        }
        HttpURLConnection conn = (HttpURLConnection) tu.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestMethod(headOnly ? "HEAD" : "GET");
        if (!user.isEmpty()) {
            String auth = Base64.encodeToString((user + ":" + pass).getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
            conn.setRequestProperty("Authorization", "Basic " + auth);
        }
        if (rangeHdr != null && !rangeHdr.isEmpty()) conn.setRequestProperty("Range", rangeHdr);
        try {
            int code = conn.getResponseCode();
            String ct = conn.getContentType();
            if (ct == null || ct.isEmpty()) ct = guessVideoMimeType(targetUrl);
            String cr = conn.getHeaderField("Content-Range");
            long cl = conn.getContentLengthLong();
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(code).append(" OK\r\n");
            hdr.append("Content-Type: ").append(ct).append("\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            if (cr != null && !cr.isEmpty()) hdr.append("Content-Range: ").append(cr).append("\r\n");
            if (cl >= 0) hdr.append("Content-Length: ").append(cl).append("\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            if (!headOnly && code >= 200 && code < 300) {
                try (InputStream is = conn.getInputStream()) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = is.read(buf)) > 0) out.write(buf, 0, n);
                }
            }
            out.flush();
        } finally {
            conn.disconnect();
        }
    }

    private void handleStaticAsset(String path, OutputStream out) throws IOException {
        String clean = path;
        if (clean == null || clean.isEmpty() || "/".equals(clean)) {
            clean = "/index.html";
        }
        if (clean.contains("..")) {
            sendText(out, 403, "text/plain", "Forbidden");
            return;
        }
        String assetPath = "web" + (clean.startsWith("/") ? clean : "/" + clean);
        try (InputStream is = assets.open(assetPath)) {
            byte[] bytes = readAll(is);
            sendBytes(out, 200, guessMime(assetPath), null, bytes);
        } catch (IOException e) {
            if (!clean.contains(".")) {
                try (InputStream is = assets.open("web/index.html")) {
                    byte[] bytes = readAll(is);
                    sendBytes(out, 200, "text/html; charset=utf-8", null, bytes);
                    return;
                } catch (IOException ignored) {}
            }
            sendText(out, 404, "text/plain", "Not Found");
        }
    }

    private void handleStoreAll(OutputStream out) throws IOException {
        JSONObject root = new JSONObject();
        synchronized (storeLock) {
            File[] files = dataDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (!f.isFile() || !f.getName().endsWith(".json")) continue;
                    String name = f.getName().substring(0, f.getName().length() - 5);
                    try {
                        String txt = readFileText(f);
                        if (!txt.isEmpty()) {
                            root.put(name, new org.json.JSONTokener(txt).nextValue());
                        }
                    } catch (Throwable ignored) {}
                }
            }
        }
        sendText(out, 200, "application/json; charset=utf-8", root.toString());
    }

    private void handleStore(String method, String name, byte[] body, OutputStream out) throws IOException {
        if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\") || name.contains("..")) {
            sendText(out, 400, "text/plain", "Invalid store name");
            return;
        }
        File target = new File(dataDir, name + ".json");
        if ("GET".equals(method)) {
            String txt;
            synchronized (storeLock) {
                if (!target.exists()) {
                    sendText(out, 404, "text/plain", "");
                    return;
                }
                txt = readFileText(target);
            }
            sendText(out, 200, "application/json; charset=utf-8", txt);
            return;
        }
        if ("POST".equals(method)) {
            synchronized (storeLock) {
                File tmp = new File(dataDir, name + ".json.tmp");
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(body);
                }
                if (target.exists()) target.delete();
                tmp.renameTo(target);
            }
            sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
            return;
        }
        sendText(out, 405, "text/plain", "Method Not Allowed");
    }

    public interface FetchCallback {
        void onResult(String jsonResult);
    }

    public void executeNativeFetchAsync(final String bodyJson, final FetchCallback cb) {
        httpPool.execute(() -> {
            String out = processNativeFetchJson(bodyJson != null ? bodyJson.getBytes(StandardCharsets.UTF_8) : new byte[0]);
            if (cb != null) cb.onResult(out);
        });
    }

    private String processNativeFetchJson(byte[] body) {
        JSONObject respJson = new JSONObject();
        try {
            JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
            String urlStr = req.optString("url", "");
            String method = req.optString("method", "GET").toUpperCase(Locale.ROOT);
            int timeoutMs = req.optInt("timeoutMs", 20000);
            JSONObject hdrs = req.optJSONObject("headers");
            String bodyStr = req.isNull("body") ? null : req.optString("body", null);
            if ("PROPFIND".equals(method)) {
                HttpResult pr = executeRawPropfind(urlStr, hdrs, timeoutMs);
                respJson.put("ok", pr.status >= 200 && pr.status < 300);
                respJson.put("status", pr.status);
                respJson.put("statusText", pr.statusText != null ? pr.statusText : "");
                respJson.put("finalUrl", pr.finalUrl != null ? pr.finalUrl : urlStr);
                respJson.put("headers", new JSONObject(pr.headers));
                respJson.put("bodyBase64", Base64.encodeToString(pr.body, Base64.NO_WRAP));
                return respJson.toString();
            }

            Map<String, String> headerMap = new HashMap<>();
            if (hdrs != null) {
                Iterator<String> keys = hdrs.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    headerMap.put(k, hdrs.optString(k, ""));
                }
            }

            HttpResult res = executeHttp(urlStr, method, headerMap, bodyStr != null ? bodyStr.getBytes(StandardCharsets.UTF_8) : null, timeoutMs);
            respJson.put("ok", res.status >= 200 && res.status < 300);
            respJson.put("status", res.status);
            respJson.put("statusText", res.statusText != null ? res.statusText : "");
            respJson.put("finalUrl", res.finalUrl != null ? res.finalUrl : urlStr);
            respJson.put("headers", new JSONObject(res.headers));
            respJson.put("bodyBase64", Base64.encodeToString(res.body, Base64.NO_WRAP));
        } catch (Throwable e) {
            try {
                respJson.put("error", e.getMessage() != null ? e.getMessage() : e.toString());
            } catch (Throwable ignored) {}
        }
        return respJson.toString();
    }

    private HttpResult executeRawPropfind(String urlStr, JSONObject hdrs, int timeoutMs) throws IOException {
        URL u = new URL(urlStr);
        String proto = u.getProtocol().toLowerCase(Locale.ROOT);
        if (!"http".equals(proto) && !"https".equals(proto)) throw new IOException("仅支持 http/https");
        String host = u.getHost();
        if (host == null || host.isEmpty() || host.startsWith("169.254.")) throw new IOException("非法主机地址");
        int portNum = u.getPort() > 0 ? u.getPort() : ("https".equals(proto) ? 443 : 80);
        String reqPath = u.getFile();
        if (reqPath == null || reqPath.isEmpty()) reqPath = "/";
        Socket sock;
        if ("https".equals(proto)) {
            sock = SSLSocketFactory.getDefault().createSocket();
        } else {
            sock = new Socket();
        }
        try (Socket s = sock) {
            s.connect(new java.net.InetSocketAddress(host, portNum), Math.max(3000, Math.min(timeoutMs, 12000)));
            s.setSoTimeout(Math.max(4000, Math.min(timeoutMs, 15000)));
            if (s instanceof SSLSocket) {
                try {
                    SSLParameters sp = ((SSLSocket) s).getSSLParameters();
                    sp.setServerNames(Collections.singletonList(new SNIHostName(host)));
                    ((SSLSocket) s).setSSLParameters(sp);
                } catch (Throwable ignored) {}
                ((SSLSocket) s).startHandshake();
            }
            StringBuilder sb = new StringBuilder();
            sb.append("PROPFIND ").append(reqPath).append(" HTTP/1.1\r\n");
            sb.append("Host: ").append(u.getAuthority()).append("\r\n");
            sb.append("Depth: 1\r\n");
            sb.append("User-Agent: ").append(DEFAULT_UA).append("\r\n");
            sb.append("Accept-Encoding: identity\r\n");
            sb.append("Connection: close\r\n");
            if (hdrs != null) {
                Iterator<String> keys = hdrs.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String kl = k.toLowerCase(Locale.ROOT);
                    if ("host".equals(kl) || "connection".equals(kl) || "accept-encoding".equals(kl) || "depth".equals(kl)) continue;
                    String v = hdrs.optString(k, "").replace("\r", "").replace("\n", "");
                    sb.append(k).append(": ").append(v).append("\r\n");
                }
            }
            sb.append("Content-Length: 0\r\n\r\n");
            OutputStream os = s.getOutputStream();
            os.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            os.flush();

            InputStream in = new BufferedInputStream(s.getInputStream(), 16384);
            String statusLine = readLine(in);
            int code = 0;
            String stText = "";
            if (statusLine != null) {
                String[] sp2 = statusLine.split(" ", 3);
                if (sp2.length >= 2) {
                    try { code = Integer.parseInt(sp2[1].trim()); } catch (NumberFormatException ignored) {}
                }
                if (sp2.length >= 3) stText = sp2[2].trim();
            }
            Map<String, String> respHdrs = new HashMap<>();
            String hl;
            while ((hl = readLine(in)) != null && !hl.isEmpty()) {
                int c = hl.indexOf(':');
                if (c > 0) respHdrs.put(hl.substring(0, c).trim().toLowerCase(Locale.ROOT), hl.substring(c + 1).trim());
            }
            byte[] rawBody;
            String te = respHdrs.getOrDefault("transfer-encoding", "").toLowerCase(Locale.ROOT);
            if (te.contains("chunked")) {
                ByteArrayOutputStream chunkOut = new ByteArrayOutputStream();
                while (true) {
                    String szLine = readLine(in);
                    if (szLine == null) break;
                    int semi = szLine.indexOf(';');
                    if (semi >= 0) szLine = szLine.substring(0, semi);
                    int sz;
                    try { sz = Integer.parseInt(szLine.trim(), 16); } catch (NumberFormatException e) { break; }
                    if (sz <= 0) break;
                    byte[] part = readExact(in, sz);
                    chunkOut.write(part);
                    readLine(in); // trailing CRLF
                }
                rawBody = chunkOut.toByteArray();
            } else {
                rawBody = readAll(in);
            }
            return new HttpResult(code, stText, urlStr, respHdrs, rawBody);
        }
    }

    private void handleNativeFetch(byte[] body, OutputStream out) throws IOException {
        sendText(out, 200, "application/json; charset=utf-8", processNativeFetchJson(body));
    }

    private void handleAccelPlan(byte[] body, OutputStream out) throws IOException {
        try {
            JSONObject json = new JSONObject(new String(body, StandardCharsets.UTF_8));
            String sid = json.optString("sid", "");
            boolean isLive = json.optBoolean("isLive", false);
            String referer = json.optString("referer", "");
            JSONArray rawItems = json.optJSONArray("items");
            if (!sid.isEmpty() && rawItems != null && rawItems.length() > 0) {
                List<PlanItem> items = new ArrayList<>(rawItems.length());
                Map<String, Integer> idxMap = new HashMap<>();
                for (int i = 0; i < rawItems.length(); i++) {
                    JSONObject obj = rawItems.optJSONObject(i);
                    if (obj == null) continue;
                    String u = obj.optString("url", obj.optString("u", ""));
                    if (!u.startsWith("http://") && !u.startsWith("https://")) continue;
                    String r = obj.optString("r", "");
                    String key = makeSegKey(u, r);
                    if (!idxMap.containsKey(key)) idxMap.put(key, items.size());
                    items.add(new PlanItem(u, r));
                }
                boolean hadPlan = streamPlans.containsKey(sid);
                StreamPlan plan = new StreamPlan(sid, isLive, referer, items, idxMap);
                streamPlans.put(sid, plan);
                if (!hadPlan && !isLive && !items.isEmpty()) {
                    schedulePrefetch(plan, 0);
                }
            }
        } catch (Throwable ignored) {}
        sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
    }

    private void handleAccelStop(String sid, OutputStream out) throws IOException {
        if (sid != null && !sid.isEmpty()) {
            StreamPlan p = streamPlans.remove(sid);
            if (p != null) p.stopped = true;
            streamStats.remove(sid);
            for (Map.Entry<String, String> e : inflightSid.entrySet()) {
                if (sid.equals(e.getValue())) {
                    CompletableFuture<SegData> f = inflightSegs.remove(e.getKey());
                    if (f != null) f.cancel(true);
                    inflightSid.remove(e.getKey());
                }
            }
        }
        if (streamStats.size() > 32) {
            Iterator<String> it = streamStats.keySet().iterator();
            while (it.hasNext() && streamStats.size() > 16) {
                String k = it.next();
                if (!streamPlans.containsKey(k)) it.remove();
            }
        }
        sendText(out, 200, "application/json; charset=utf-8", "{\"ok\":true}");
    }

    private void handleAccelSeg(Map<String, String> query, String rangeHeader, OutputStream out) throws IOException {
        String u = query.get("u");
        String sid = query.getOrDefault("sid", "");
        String ref = query.getOrDefault("ref", "");
        if (u == null || (!u.startsWith("http://") && !u.startsWith("https://"))) {
            sendText(out, 400, "text/plain", "Bad URL");
            return;
        }
        String range = rangeHeader != null ? rangeHeader : "";
        String key = makeSegKey(u, range);

        StreamPlan plan = sid.isEmpty() ? null : streamPlans.get(sid);
        if (plan != null && !plan.stopped) {
            Integer idx = plan.idxMap.get(key);
            if (idx != null) {
                schedulePrefetch(plan, idx + 1);
            }
        }

        SegData cached = segCache.get(key);
        if (cached != null) {
            if (!sid.isEmpty()) streamStats.computeIfAbsent(sid, k -> new StreamStats()).cacheHits++;
            sendSegData(out, cached);
            return;
        }
        if (!sid.isEmpty()) streamStats.computeIfAbsent(sid, k -> new StreamStats()).cacheMisses++;

        try {
            CompletableFuture<SegData> future = getOrStartSeg(sid, u, ref, range);
            SegData res = future.get();
            sendSegData(out, res);
        } catch (Throwable e) {
            if (!sid.isEmpty()) streamStats.computeIfAbsent(sid, k -> new StreamStats()).recordError(e.getMessage());
            sendText(out, 502, "text/plain", e.getMessage() != null ? e.getMessage() : "Segment Error");
        }
    }

    private void handleAccelStats(String sid, OutputStream out) throws IOException {
        JSONObject j = new JSONObject();
        try {
            StreamStats st = (sid != null && !sid.isEmpty()) ? streamStats.get(sid) : null;
            j.put("sid", sid != null ? sid : "");
            j.put("route", st != null ? st.route : "auto");
            j.put("host", st != null ? st.host : "");
            j.put("recentBps", st != null ? st.recentBps : 0);
            j.put("avgLatencyMs", st != null ? st.avgLatencyMs : 0);
            j.put("cacheHits", st != null ? st.cacheHits : 0);
            j.put("cacheMisses", st != null ? st.cacheMisses : 0);
            j.put("errors", st != null ? st.errors : 0);
            j.put("lastError", st != null ? st.lastError : "");
            j.put("proxyMode", "android");
            j.put("proxyEffective", "android");
            j.put("proxyReachable", false);
            j.put("proxyDetail", "Android 多路径智能网络（跟随系统/VPN + DoH 直连回退）");
        } catch (Throwable ignored) {}
        sendText(out, 200, "application/json; charset=utf-8", j.toString());
    }

    private void handleAccelFetch(Map<String, String> query, OutputStream out) throws IOException {
        String u = query.get("u");
        String sid = query.getOrDefault("sid", "");
        String ref = query.getOrDefault("ref", "");
        if (u == null || (!u.startsWith("http://") && !u.startsWith("https://"))) {
            sendText(out, 400, "text/plain", "Bad URL");
            return;
        }
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("User-Agent", DEFAULT_UA);
            headers.put("Accept", "*/*");
            if (!ref.isEmpty()) headers.put("Referer", ref);
            long t0 = System.currentTimeMillis();
            HttpResult r = executeHttp(u, "GET", headers, null, 15000);
            long ms = Math.max(1L, System.currentTimeMillis() - t0);
            if (!sid.isEmpty() && r.status >= 200 && r.status < 300) {
                streamStats.computeIfAbsent(sid, k -> new StreamStats()).recordSample(r.usedRoute, "", r.body.length, ms);
            }
            String ct = r.headers.getOrDefault("content-type", "application/octet-stream");
            sendBytes(out, r.status, ct, null, r.body);
        } catch (Throwable e) {
            if (!sid.isEmpty()) streamStats.computeIfAbsent(sid, k -> new StreamStats()).recordError(e.getMessage());
            sendText(out, 502, "text/plain", e.getMessage() != null ? e.getMessage() : "Fetch Error");
        }
    }

    private static boolean isVideoFileName(String name) {
        if (name == null) return false;
        String l = name.toLowerCase(Locale.ROOT);
        return l.endsWith(".mp4") || l.endsWith(".mkv") || l.endsWith(".webm") || l.endsWith(".mov")
                || l.endsWith(".m4v") || l.endsWith(".avi") || l.endsWith(".ts") || l.endsWith(".flv")
                || l.endsWith(".mpg") || l.endsWith(".mpeg") || l.endsWith(".3gp");
    }

    private static String guessVideoMimeType(String name) {
        String l = (name != null ? name : "").toLowerCase(Locale.ROOT);
        if (l.endsWith(".mp4") || l.endsWith(".m4v")) return "video/mp4";
        if (l.endsWith(".webm")) return "video/webm";
        if (l.endsWith(".mkv")) return "video/x-matroska";
        if (l.endsWith(".mov")) return "video/quicktime";
        if (l.endsWith(".avi")) return "video/x-msvideo";
        if (l.endsWith(".ts")) return "video/mp2t";
        if (l.endsWith(".flv")) return "video/x-flv";
        if (l.endsWith(".3gp")) return "video/3gpp";
        return "application/octet-stream";
    }

    private static String hashShort(String s) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-1");
            byte[] dig = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 6 && i < dig.length; i++) {
                sb.append(String.format(Locale.ROOT, "%02x", dig[i]));
            }
            return sb.toString();
        } catch (Throwable t) {
            return String.valueOf(Math.abs(s.hashCode()));
        }
    }

    private JSONArray readLocalFoldersStore() {
        File target = new File(dataDir, "local-folders.json");
        synchronized (storeLock) {
            if (!target.exists()) return new JSONArray();
            try {
                String txt = readFileText(target).trim();
                return txt.isEmpty() ? new JSONArray() : new JSONArray(txt);
            } catch (Throwable ignored) {
                return new JSONArray();
            }
        }
    }

    private void writeLocalFoldersStore(JSONArray arr) {
        File target = new File(dataDir, "local-folders.json");
        synchronized (storeLock) {
            try {
                File tmp = new File(dataDir, "local-folders.json.tmp");
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
                }
                if (target.exists()) target.delete();
                tmp.renameTo(target);
            } catch (Throwable ignored) {}
        }
    }

    private void walkDocumentTree(ContentResolver cr, Uri treeUri, String parentDocId, String prefix, int depth, List<JSONObject> out) {
        if (depth > 3 || out.size() >= 500) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] proj = new String[]{
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        List<String[]> dirs = new ArrayList<>();
        try (Cursor c = cr.query(childrenUri, proj, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext() && out.size() < 500) {
                String docId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long size = c.getLong(3);
                long mtime = c.getLong(4);
                if (name == null || name.startsWith(".")) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    dirs.add(new String[]{docId, name});
                } else if (isVideoFileName(name) || (mime != null && mime.startsWith("video/"))) {
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    JSONObject item = new JSONObject();
                    try {
                        String rel = prefix.isEmpty() ? name : (prefix + "/" + name);
                        String base = name.replaceFirst("\\.[^.]+$", "");
                        item.put("name", base);
                        item.put("fileName", name);
                        item.put("relPath", rel);
                        item.put("rawPath", docUri.toString());
                        item.put("size", size);
                        item.put("mtime", mtime);
                        item.put("url", "/local/file?uri=" + URLEncoder.encode(docUri.toString(), "UTF-8") + "&name=" + URLEncoder.encode(name, "UTF-8"));
                        out.add(item);
                    } catch (Throwable ignored) {}
                }
            }
        } catch (Throwable ignored) {}
        for (String[] d : dirs) {
            walkDocumentTree(cr, treeUri, d[0], prefix.isEmpty() ? d[1] : (prefix + "/" + d[1]), depth + 1, out);
        }
    }

    public String registerAndScanTreeUri(Uri treeUri) throws Exception {
        if (treeUri == null) throw new Exception("无效目录");
        String treeId = DocumentsContract.getTreeDocumentId(treeUri);
        String folderName = treeId;
        int colon = folderName.lastIndexOf(':');
        if (colon >= 0) folderName = folderName.substring(colon + 1);
        int slash = folderName.lastIndexOf('/');
        if (slash >= 0 && slash < folderName.length() - 1) folderName = folderName.substring(slash + 1);
        if (folderName.isEmpty()) folderName = "本地文件夹";

        ContentResolver cr = context.getContentResolver();
        List<JSONObject> found = new ArrayList<>();
        walkDocumentTree(cr, treeUri, treeId, "", 0, found);
        found.sort((a, b) -> a.optString("relPath").compareToIgnoreCase(b.optString("relPath")));

        String uriStr = treeUri.toString();
        String id = hashShort(uriStr);
        JSONArray list = readLocalFoldersStore();
        JSONArray next = new JSONArray();
        JSONObject meta = new JSONObject();
        meta.put("id", id);
        meta.put("name", folderName);
        meta.put("path", uriStr);
        meta.put("fileCount", found.size());
        meta.put("addedAt", System.currentTimeMillis());
        next.put(meta);
        for (int i = 0; i < list.length(); i++) {
            JSONObject old = list.optJSONObject(i);
            if (old == null || id.equals(old.optString("id"))) continue;
            next.put(old);
        }
        writeLocalFoldersStore(next);

        JSONObject result = new JSONObject();
        result.put("id", id);
        result.put("name", folderName);
        result.put("path", uriStr);
        JSONArray filesArr = new JSONArray();
        for (int i = 0; i < found.size(); i++) {
            JSONObject f = found.get(i);
            f.put("index", i);
            filesArr.put(f);
        }
        result.put("files", filesArr);
        return result.toString();
    }

    private void handleLocalListFolders(OutputStream out) throws IOException {
        JSONArray arr = readLocalFoldersStore();
        sendText(out, 200, "application/json; charset=utf-8", arr.toString());
    }

    private void handleLocalScan(String targetParam, byte[] body, OutputStream out) throws IOException {
        try {
            String target = targetParam != null ? targetParam : "";
            if (target.isEmpty() && body.length > 0) {
                JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
                target = req.optString("target", "");
            }
            String uriStr = target;
            JSONArray list = readLocalFoldersStore();
            for (int i = 0; i < list.length(); i++) {
                JSONObject o = list.optJSONObject(i);
                if (o != null && target.equals(o.optString("id"))) {
                    uriStr = o.optString("path", target);
                    break;
                }
            }
            String json = registerAndScanTreeUri(Uri.parse(uriStr));
            sendText(out, 200, "application/json; charset=utf-8", json);
        } catch (Throwable e) {
            sendText(out, 400, "text/plain", e.getMessage() != null ? e.getMessage() : "Scan Error");
        }
    }

    private void handleLocalRemove(String id, OutputStream out) throws IOException {
        JSONArray list = readLocalFoldersStore();
        JSONArray next = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null && (id == null || !id.equals(o.optString("id")))) next.put(o);
        }
        writeLocalFoldersStore(next);
        sendText(out, 200, "application/json; charset=utf-8", next.toString());
    }

    private void handleLocalFile(String uriStr, String nameParam, String rangeHeader, boolean isHead, OutputStream out) throws IOException {
        if (uriStr == null || !uriStr.startsWith("content://")) {
            sendText(out, 403, "text/plain", "Forbidden");
            return;
        }
        ContentResolver cr = context.getContentResolver();
        try (AssetFileDescriptor afd = cr.openAssetFileDescriptor(Uri.parse(uriStr), "r")) {
            if (afd == null) {
                sendText(out, 404, "text/plain", "Not Found");
                return;
            }
            long total = afd.getLength();
            if (total < 0) total = afd.getDeclaredLength();
            long start = 0;
            long end = total > 0 ? total - 1 : -1;
            int statusCode = 200;
            if (rangeHeader != null && total > 0) {
                String rh = rangeHeader.trim().toLowerCase(Locale.ROOT);
                if (rh.startsWith("bytes=")) {
                    String spec = rh.substring(6).trim();
                    int dash = spec.indexOf('-');
                    if (dash >= 0) {
                        String s1 = spec.substring(0, dash).trim();
                        String s2 = spec.substring(dash + 1).trim();
                        if (!s1.isEmpty()) start = Long.parseLong(s1);
                        if (!s2.isEmpty()) end = Long.parseLong(s2);
                        else end = total - 1;
                        if (start < 0) start = 0;
                        if (end >= total) end = total - 1;
                        if (start <= end) statusCode = 206;
                    }
                }
            }
            String mime = cr.getType(Uri.parse(uriStr));
            if (mime == null || mime.isEmpty() || "application/octet-stream".equals(mime)) {
                mime = guessVideoMimeType(nameParam != null && !nameParam.isEmpty() ? nameParam : uriStr);
            }
            long contentLen = (total > 0 && end >= start) ? (end - start + 1) : -1;
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(statusCode).append(" ").append(reasonPhrase(statusCode)).append("\r\n");
            hdr.append("Content-Type: ").append(mime).append("\r\n");
            if (contentLen >= 0) hdr.append("Content-Length: ").append(contentLen).append("\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            if (statusCode == 206 && total > 0) {
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(total).append("\r\n");
            }
            hdr.append("Access-Control-Allow-Origin: http://127.0.0.1:").append(port).append("\r\n");
            hdr.append("Cache-Control: no-store\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            if (!isHead) {
                try (InputStream is = afd.createInputStream()) {
                    if (start > 0) {
                        long skipped = 0;
                        byte[] skipBuf = new byte[16384];
                        while (skipped < start) {
                            long n = is.skip(start - skipped);
                            if (n > 0) skipped += n;
                            else {
                                int r = is.read(skipBuf, 0, (int) Math.min(skipBuf.length, start - skipped));
                                if (r < 0) break;
                                skipped += r;
                            }
                        }
                    }
                    byte[] buf = new byte[65536];
                    long remaining = contentLen >= 0 ? contentLen : Long.MAX_VALUE;
                    while (remaining > 0) {
                        int toRead = (int) Math.min(buf.length, remaining);
                        int n = is.read(buf, 0, toRead);
                        if (n < 0) break;
                        out.write(buf, 0, n);
                        if (contentLen >= 0) remaining -= n;
                    }
                }
            }
            out.flush();
        } catch (Throwable e) {
            sendText(out, 500, "text/plain", e.getMessage() != null ? e.getMessage() : "Local Read Error");
        }
    }

    private void schedulePrefetch(StreamPlan plan, int startIdx) {
        if (plan.stopped || startIdx < 0 || startIdx >= plan.items.size()) return;
        int lookahead = plan.isLive ? PREFETCH_LOOKAHEAD_LIVE : PREFETCH_LOOKAHEAD_VOD;
        int maxIdx = Math.min(plan.items.size() - 1, startIdx + lookahead - 1);
        for (int i = startIdx; i <= maxIdx; i++) {
            if (plan.stopped) break;
            PlanItem item = plan.items.get(i);
            String key = makeSegKey(item.url, item.range);
            if (segCache.get(key) != null || inflightSegs.containsKey(key)) continue;
            getOrStartSeg(plan.sid, item.url, plan.referer, item.range);
        }
    }

    private CompletableFuture<SegData> getOrStartSeg(String sid, String urlStr, String referer, String range) {
        String key = makeSegKey(urlStr, range);
        CompletableFuture<SegData> existing = inflightSegs.get(key);
        if (existing != null) return existing;

        CompletableFuture<SegData> created = new CompletableFuture<>();
        CompletableFuture<SegData> prev = inflightSegs.putIfAbsent(key, created);
        if (prev != null) return prev;
        if (sid != null && !sid.isEmpty()) inflightSid.put(key, sid);

        prefetchPool.execute(() -> {
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("User-Agent", DEFAULT_UA);
                headers.put("Accept", "*/*");
                if (referer != null && !referer.isEmpty()) headers.put("Referer", referer);
                if (range != null && !range.isEmpty()) headers.put("Range", range);

                long t0 = System.currentTimeMillis();
                HttpResult r = executeHttp(urlStr, "GET", headers, null, 25000);
                long ms = Math.max(1L, System.currentTimeMillis() - t0);
                if (sid != null && !sid.isEmpty() && r.status >= 200 && r.status < 300) {
                    streamStats.computeIfAbsent(sid, k -> new StreamStats()).recordSample(r.usedRoute, "", r.body.length, ms);
                }
                String ct = r.headers.getOrDefault("content-type", "video/mp2t");
                String cr = r.headers.get("content-range");
                String ar = r.headers.get("accept-ranges");
                SegData seg = new SegData(r.status, ct, cr, ar, r.body);
                if (r.status >= 200 && r.status < 300 && r.body.length > 0 && r.body.length <= MAX_SINGLE_SEG_BYTES && !ct.toLowerCase(Locale.ROOT).contains("text/html")) {
                    segCache.put(key, seg);
                }
                created.complete(seg);
            } catch (Throwable e) {
                created.completeExceptionally(e);
            } finally {
                inflightSegs.remove(key, created);
                inflightSid.remove(key);
            }
        });
        return created;
    }

    static class HttpResult {
        final int status;
        final String statusText;
        final String finalUrl;
        final Map<String, String> headers;
        final byte[] body;
        final String usedRoute;

        HttpResult(int status, String statusText, String finalUrl, Map<String, String> headers, byte[] body) {
            this(status, statusText, finalUrl, headers, body, "");
        }

        HttpResult(int status, String statusText, String finalUrl, Map<String, String> headers, byte[] body, String usedRoute) {
            this.status = status;
            this.statusText = statusText;
            this.finalUrl = finalUrl;
            this.headers = headers;
            this.body = body;
            this.usedRoute = usedRoute;
        }
    }

    private static boolean isGfwPoisonedIpv4(String ip) {
        if (ip == null || !ip.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
        return ip.startsWith("127.") || ip.startsWith("0.")
                || ip.startsWith("108.160.") || ip.startsWith("202.160.")
                || ip.startsWith("157.240.") || ip.startsWith("199.59.") || ip.startsWith("173.252.")
                || ip.startsWith("173.208.") || ip.startsWith("185.45.6.") || ip.startsWith("31.13.")
                || ip.startsWith("69.171.") || ip.startsWith("104.244.") || ip.startsWith("162.125.")
                || ip.startsWith("199.16.") || ip.startsWith("59.24.3.") || ip.startsWith("243.185.")
                || ip.startsWith("93.46.8.") || ip.startsWith("37.61.54.") || ip.startsWith("159.106.121.")
                || ip.startsWith("46.82.174.") || ip.startsWith("78.16.49.") || ip.startsWith("8.7.198.");
    }

    private static boolean isBogusIpv4(String ip) {
        if (ip == null || !ip.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return true;
        return ip.startsWith("198.18.") || ip.startsWith("198.19.") || isGfwPoisonedIpv4(ip);
    }

    private static boolean hasActiveSystemProxy(URL u) {
        try {
            String ph = System.getProperty("http.proxyHost");
            if (ph != null && !ph.trim().isEmpty()) return true;
            String sh = System.getProperty("https.proxyHost");
            if (sh != null && !sh.trim().isEmpty()) return true;
            List<Proxy> proxies = ProxySelector.getDefault().select(u.toURI());
            if (proxies != null) {
                for (Proxy p : proxies) {
                    if (p != null && p.type() != Proxy.Type.DIRECT) return true;
                }
            }
        } catch (Throwable ignored) {}
        return false;
    }

    private static boolean isSystemDnsPoisoned(String host) {
        try {
            InetAddress[] addrs = InetAddress.getAllByName(host);
            if (addrs == null || addrs.length == 0) return false;
            boolean hasClean = false;
            boolean hasPoison = false;
            for (InetAddress a : addrs) {
                if (a instanceof Inet4Address) {
                    String ha = a.getHostAddress();
                    if (isGfwPoisonedIpv4(ha)) hasPoison = true;
                    else hasClean = true;
                } else {
                    // Valid IPv6 on 5G dual-stack networks must never be flagged as poisoned IPv4
                    hasClean = true;
                }
            }
            return hasPoison && !hasClean;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static boolean isRawIpOrLocal(String host) {
        if (host == null || host.isEmpty()) return true;
        if ("localhost".equalsIgnoreCase(host)) return true;
        if (host.indexOf(':') >= 0) return true;
        return host.matches("\\d{1,3}(\\.\\d{1,3}){3}");
    }

    private List<String> resolveDohIps(String host) {
        if (isRawIpOrLocal(host)) return Collections.emptyList();
        long now = System.currentTimeMillis();
        CachedDoh cached = dohCache.get(host);
        if (cached != null && cached.expiresAt > now) {
            return cached.ips;
        }
        Set<String> found = new LinkedHashSet<>();
        String enc;
        try {
            enc = URLEncoder.encode(host, "UTF-8");
        } catch (Exception e) {
            return Collections.emptyList();
        }
        String[] endpoints = {
            "https://1.12.12.12/dns-query?name=" + enc + "&type=A",
            "https://120.53.53.53/dns-query?name=" + enc + "&type=A",
            "https://1.0.0.1/dns-query?name=" + enc + "&type=A",
            "https://1.1.1.1/dns-query?name=" + enc + "&type=A",
            "https://223.5.5.5/resolve?name=" + enc + "&type=1"
        };
        for (String ep : endpoints) {
            for (boolean direct : new boolean[]{true, false}) {
                HttpURLConnection c = null;
                try {
                    URL du = new URL(ep);
                    c = (HttpURLConnection) (direct ? du.openConnection(Proxy.NO_PROXY) : du.openConnection());
                    c.setConnectTimeout(1800);
                    c.setReadTimeout(2400);
                    c.setRequestProperty("Accept", "application/dns-json");
                    c.setRequestProperty("Connection", "close");
                    if (c.getResponseCode() == 200) {
                        byte[] data = readAll(c.getInputStream());
                        JSONObject j = new JSONObject(new String(data, StandardCharsets.UTF_8));
                        JSONArray ans = j.optJSONArray("Answer");
                        if (ans != null) {
                            for (int i = 0; i < ans.length(); i++) {
                                JSONObject a = ans.optJSONObject(i);
                                if (a != null && a.optInt("type", 0) == 1) {
                                    String ip = a.optString("data", "").trim();
                                    if (!isBogusIpv4(ip)) found.add(ip);
                                }
                            }
                        }
                        if (!found.isEmpty()) break;
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (c != null) try { c.disconnect(); } catch (Throwable ignored) {}
                }
            }
            if (!found.isEmpty()) break;
        }
        List<String> list = new ArrayList<>(found);
        if (!list.isEmpty()) {
            dohCache.put(host, new CachedDoh(list, now + 5 * 60 * 1000L));
        }
        return list;
    }

    static class SniSSLSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate = (SSLSocketFactory) SSLSocketFactory.getDefault();
        private final String sniHost;

        SniSSLSocketFactory(String sniHost) {
            this.sniHost = sniHost;
        }

        private Socket applySni(Socket s) {
            if (s instanceof SSLSocket && sniHost != null && !sniHost.isEmpty()) {
                try {
                    SSLParameters params = ((SSLSocket) s).getSSLParameters();
                    params.setServerNames(Collections.singletonList(new SNIHostName(sniHost)));
                    ((SSLSocket) s).setSSLParameters(params);
                } catch (Throwable ignored) {}
            }
            return s;
        }

        @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
        @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }
        @Override public Socket createSocket() throws IOException { return applySni(delegate.createSocket()); }
        @Override public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
            return applySni(delegate.createSocket(s, sniHost != null ? sniHost : host, port, autoClose));
        }
        @Override public Socket createSocket(String host, int port) throws IOException {
            return applySni(delegate.createSocket(host, port));
        }
        @Override public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
            return applySni(delegate.createSocket(host, port, localHost, localPort));
        }
        @Override public Socket createSocket(InetAddress host, int port) throws IOException {
            return applySni(delegate.createSocket(host, port));
        }
        @Override public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
            return applySni(delegate.createSocket(address, port, localAddress, localPort));
        }
    }

    private HttpResult executeOnce(String urlStr, String method, Map<String, String> headers, byte[] body, int connectTimeoutMs, int readTimeoutMs, boolean forceNoProxy, String forcedIp, boolean disableGzip) throws IOException {
        String currentUrl = urlStr;
        String currentMethod = method;
        byte[] currentBody = body;

        for (int hops = 0; hops < 6; hops++) {
            URL u = new URL(currentUrl);
            String origHost = u.getHost();
            String ipToUse = (hops == 0 && forcedIp != null && !forcedIp.isEmpty()) ? forcedIp : null;
            if (ipToUse == null && hops > 0 && origHost != null && !isRawIpOrLocal(origHost) && !hasActiveSystemProxy(u) && isSystemDnsPoisoned(origHost)) {
                List<String> redirIps = resolveDohIps(origHost);
                if (!redirIps.isEmpty()) ipToUse = redirIps.get(0);
            }
            HttpURLConnection conn;
            if (ipToUse != null) {
                int p = u.getPort() > 0 ? u.getPort() : ("https".equalsIgnoreCase(u.getProtocol()) ? 443 : 80);
                URL connectUrl = new URL(u.getProtocol(), ipToUse, p, u.getFile());
                conn = (HttpURLConnection) (forceNoProxy ? connectUrl.openConnection(Proxy.NO_PROXY) : connectUrl.openConnection());
                conn.setRequestProperty("Host", u.getAuthority());
                if (conn instanceof HttpsURLConnection) {
                    HttpsURLConnection hc = (HttpsURLConnection) conn;
                    hc.setSSLSocketFactory(new SniSSLSocketFactory(origHost));
                    hc.setHostnameVerifier((hn, session) -> HttpsURLConnection.getDefaultHostnameVerifier().verify(origHost, session));
                }
            } else {
                conn = (HttpURLConnection) (forceNoProxy ? u.openConnection(Proxy.NO_PROXY) : u.openConnection());
            }

            conn.setInstanceFollowRedirects(false);
            try {
                conn.setConnectTimeout(Math.max(1500, connectTimeoutMs));
                conn.setReadTimeout(Math.max(2000, readTimeoutMs));
                conn.setRequestMethod(currentMethod);
                conn.setRequestProperty("Accept-Encoding", disableGzip ? "identity" : "gzip");
                conn.setRequestProperty("Connection", "close");
                if (!headers.containsKey("User-Agent") && !headers.containsKey("user-agent")) {
                    conn.setRequestProperty("User-Agent", DEFAULT_UA);
                }
                for (Map.Entry<String, String> e : headers.entrySet()) {
                    if (e.getKey() != null && e.getValue() != null) {
                        conn.setRequestProperty(e.getKey(), e.getValue());
                    }
                }
                if (currentBody != null && ("POST".equals(currentMethod) || "PUT".equals(currentMethod))) {
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(currentBody);
                    }
                }

                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) {
                        return new HttpResult(code, "", currentUrl, new HashMap<>(), new byte[0]);
                    }
                    currentUrl = new URL(u, loc).toString();
                    if (code == 303 || ((code == 301 || code == 302) && "POST".equals(currentMethod))) {
                        currentMethod = "GET";
                        currentBody = null;
                    }
                    continue;
                }

                Map<String, String> flatHeaders = new HashMap<>();
                Map<String, List<String>> rawMap = conn.getHeaderFields();
                if (rawMap != null) {
                    for (Map.Entry<String, List<String>> e : rawMap.entrySet()) {
                        if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) {
                            flatHeaders.put(e.getKey().toLowerCase(Locale.ROOT), String.join(", ", e.getValue()));
                        }
                    }
                }

                InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                byte[] respBytes = new byte[0];
                if (stream != null) {
                    String ce = flatHeaders.getOrDefault("content-encoding", "").toLowerCase(Locale.ROOT);
                    if (ce.contains("gzip")) {
                        try (InputStream gz = new GZIPInputStream(stream)) {
                            respBytes = readAll(gz);
                        }
                    } else {
                        try (InputStream raw = stream) {
                            respBytes = readAll(raw);
                        }
                    }
                }
                String statusMsg = conn.getResponseMessage();
                return new HttpResult(code, statusMsg, currentUrl, flatHeaders, respBytes);
            } finally {
                try { conn.disconnect(); } catch (Throwable ignored) {}
            }
        }
        throw new IOException("Too many redirects");
    }

    private HttpResult executeHttp(String urlStr, String method, Map<String, String> headers, byte[] body, int timeoutMs) throws IOException {
        URL u = new URL(urlStr);
        String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
        if (isRawIpOrLocal(host)) {
            return executeOnce(urlStr, method, headers, body, Math.min(8000, timeoutMs), timeoutMs, false, null, false);
        }

        long now = System.currentTimeMillis();
        long budget = Math.max(12000L, timeoutMs);
        long deadline = now + budget;

        boolean hasProxy = hasActiveSystemProxy(u);
        boolean poisonedSys = !hasProxy && isSystemDnsPoisoned(host);

        // Build candidate route order, putting recent host winner first and bypassing poisoned DNS immediately
        List<String> routes = new ArrayList<>();
        CachedRoute winner = bestRouteCache.get(host);
        if (winner != null && winner.expiresAt > now) {
            if (!(poisonedSys && ("sys".equals(winner.route) || "direct".equals(winner.route)))) {
                routes.add(winner.route);
            }
        }
        if (!poisonedSys) {
            if (!routes.contains("sys")) routes.add("sys");
            if (hasProxy && !routes.contains("direct")) routes.add("direct");
        }

        IOException lastErr = null;
        HttpResult bestBadHttp = null;

        for (String route : routes) {
            long rem = deadline - System.currentTimeMillis();
            if (rem < 1500) break;
            int connMs = (int) Math.min(3200L, Math.max(1800L, rem / 3));
            int readMs = (int) Math.min(9000L, rem);
            boolean noProxy = "direct".equals(route);
            String forcedIp = (!"sys".equals(route) && !"direct".equals(route)) ? route : null;
            int maxTries = ("sys".equals(route) || "direct".equals(route)) ? 2 : 1;
            for (int t = 0; t < maxTries; t++) {
                try {
                    HttpResult res = executeOnce(urlStr, method, headers, body, connMs, readMs, noProxy || forcedIp != null, forcedIp, t > 0);
                    if (res.status >= 200 && res.status < 400) {
                        bestRouteCache.put(host, new CachedRoute(route, System.currentTimeMillis() + 10 * 60 * 1000L));
                        String rTag = ("sys".equals(route) || "direct".equals(route)) ? route : "doh";
                        return new HttpResult(res.status, res.statusText, res.finalUrl, res.headers, res.body, rTag);
                    }
                    if (res.status == 429 || (res.status != 403 && res.status != 407 && res.status < 500)) {
                        return res;
                    }
                    bestBadHttp = res;
                    break;
                } catch (IOException e) {
                    lastErr = e;
                    String msg = e.getMessage() != null ? e.getMessage().toLowerCase(Locale.ROOT) : "";
                    boolean transientStream = msg.contains("unexpected end of stream") || msg.contains("eof") || msg.contains("reset");
                    if (!transientStream) break;
                }
            }
        }

        // Resolve clean DoH IPv4 addresses and connect directly with TLS SNI
        if (deadline - System.currentTimeMillis() > 1500L) {
            List<String> ips = resolveDohIps(host);
            int tried = 0;
            for (String ip : ips) {
                if (tried >= 2) break;
                long rem = deadline - System.currentTimeMillis();
                if (rem < 1500L) break;
                tried++;
                int connMs = (int) Math.min(3200L, Math.max(1800L, rem / 2));
                int readMs = (int) Math.min(8000L, rem);
                try {
                    HttpResult res = executeOnce(urlStr, method, headers, body, connMs, readMs, true, ip, false);
                    if (res.status >= 200 && res.status < 400) {
                        bestRouteCache.put(host, new CachedRoute(ip, System.currentTimeMillis() + 10 * 60 * 1000L));
                        return new HttpResult(res.status, res.statusText, res.finalUrl, res.headers, res.body, "doh");
                    }
                    if (res.status == 429 || (res.status != 403 && res.status != 407 && res.status < 500)) {
                        return res;
                    }
                    bestBadHttp = res;
                } catch (IOException e) {
                    lastErr = e;
                }
            }
        }

        if (bestBadHttp != null) return bestBadHttp;
        if (lastErr != null) throw lastErr;
        throw new IOException("请求超时（多路径尝试均未连通）");
    }

    private void sendSegData(OutputStream out, SegData seg) throws IOException {
        Map<String, String> extra = new HashMap<>();
        if (seg.contentRange != null) extra.put("Content-Range", seg.contentRange);
        if (seg.acceptRanges != null) extra.put("Accept-Ranges", seg.acceptRanges);
        sendBytes(out, seg.statusCode > 0 ? seg.statusCode : 200, seg.contentType, extra, seg.data);
    }

    private void sendCorsNoContent(OutputStream out) throws IOException {
        String hdr = "HTTP/1.1 204 No Content\r\n" +
                "Access-Control-Allow-Origin: http://127.0.0.1:" + port + "\r\n" +
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: *\r\n" +
                "Access-Control-Expose-Headers: *\r\n" +
                "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private void sendText(OutputStream out, int code, String mime, String text) throws IOException {
        sendBytes(out, code, mime, null, text.getBytes(StandardCharsets.UTF_8));
    }

    private static String reasonPhrase(int code) {
        switch (code) {
            case 200: return "OK";
            case 204: return "No Content";
            case 206: return "Partial Content";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            default: return "OK";
        }
    }

    private void sendBytes(OutputStream out, int code, String mime, Map<String, String> extra, byte[] data) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(" ").append(reasonPhrase(code)).append("\r\n");
        sb.append("Content-Type: ").append(mime).append("\r\n");
        sb.append("Content-Length: ").append(data.length).append("\r\n");
        sb.append("Access-Control-Allow-Origin: http://127.0.0.1:").append(port).append("\r\n");
        sb.append("Access-Control-Expose-Headers: *\r\n");
        sb.append("Cache-Control: no-store\r\n");
        if (extra != null) {
            for (Map.Entry<String, String> e : extra.entrySet()) {
                sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            }
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
        out.write(data);
        out.flush();
    }

    private static String makeSegKey(String u, String range) {
        return (range == null || range.isEmpty()) ? u : (u + "|" + range);
    }

    private static String guessMime(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static Map<String, String> parseQuery(String q) {
        Map<String, String> map = new HashMap<>();
        if (q == null || q.isEmpty()) return map;
        for (String pair : q.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } catch (Exception ignored) {}
            }
        }
        return map;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(128);
        int b;
        boolean any = false;
        while ((b = in.read()) != -1) {
            any = true;
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
        }
        if (!any) return null;
        return buf.toString("UTF-8");
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] out = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(out, off, len - off);
            if (n < 0) break;
            off += n;
        }
        if (off == len) return out;
        byte[] trimmed = new byte[off];
        System.arraycopy(out, 0, trimmed, 0, off);
        return trimmed;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(16384);
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) != -1) {
            bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    private static String readFileText(File f) throws IOException {
        try (FileInputStream fis = new FileInputStream(f)) {
            return new String(readAll(fis), StandardCharsets.UTF_8);
        }
    }
}
