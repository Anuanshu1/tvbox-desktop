package com.tvbox.desktop;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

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
import java.io.RandomAccessFile;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public class AndroidMediaTools {
    private static final String UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36";
    private static final Pattern AD_URL_RE = Pattern.compile(
            "(?:^|[/_.-])(ad|ads|adv|advert|promo|sponsor|guanggao|gg|commercial|preroll|midroll)(?:[/_\\.\\d-]|$)",
            Pattern.CASE_INSENSITIVE
    );

    private final Context context;
    private final File metaFile;
    private final File outDir;
    private final List<JSONObject> records = Collections.synchronizedList(new ArrayList<>());
    private final ConcurrentHashMap<String, AtomicBoolean> cancelFlags = new ConcurrentHashMap<>();
    private final ExecutorService dlPool = Executors.newFixedThreadPool(2);

    public AndroidMediaTools(Context ctx) {
        this.context = ctx.getApplicationContext();
        File ext = this.context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        File base = ext != null ? new File(ext, "TVBox") : new File(this.context.getFilesDir(), "downloads");
        if (!base.exists()) base.mkdirs();
        this.outDir = base;
        this.metaFile = new File(this.context.getFilesDir(), "downloads_meta.json");
        loadMeta();
        cleanOrphanTmpDirs();
    }

    private void cleanOrphanTmpDirs() {
        try {
            Set<String> keep = new java.util.HashSet<>();
            synchronized (records) {
                for (JSONObject r : records) {
                    if (!"done".equals(r.optString("status"))) keep.add(".tmp_" + r.optString("id"));
                }
            }
            File[] list = outDir.listFiles();
            if (list != null) {
                for (File f : list) {
                    if (f.isDirectory() && f.getName().startsWith(".tmp_") && !keep.contains(f.getName())) {
                        deleteTree(f);
                    }
                }
            }
        } catch (Throwable ignored) {}
    }

    private static final String DL_CHANNEL_ID = "tvbox_downloads";
    private volatile long lastNotifMs = 0L;

    private void postDownloadNotif(String id, String title, int pct, String subText, boolean finished) {
        try {
            long now = System.currentTimeMillis();
            if (!finished && now - lastNotifMs < 900L) return;
            lastNotifMs = now;
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(DL_CHANNEL_ID, "离线下载进度", NotificationManager.IMPORTANCE_LOW);
                ch.setSound(null, null);
                nm.createNotificationChannel(ch);
            }
            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, DL_CHANNEL_ID)
                    : new Notification.Builder(context);
            b.setSmallIcon(android.R.drawable.stat_sys_download)
                    .setContentTitle(title != null && !title.isEmpty() ? title : "TVBox 离线下载")
                    .setContentText(subText != null ? subText : (pct + "%"))
                    .setOnlyAlertOnce(true)
                    .setOngoing(!finished);
            if (!finished) {
                b.setProgress(100, Math.max(0, Math.min(100, pct)), false);
            } else {
                b.setSmallIcon(android.R.drawable.stat_sys_download_done);
                b.setProgress(0, 0, false);
                b.setAutoCancel(true);
            }
            int nid = 20000 + Math.abs((id != null ? id : "dl").hashCode() % 10000);
            nm.notify(nid, b.build());
        } catch (Throwable ignored) {}
    }

    private void cancelDownloadNotif(String id) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                int nid = 20000 + Math.abs((id != null ? id : "dl").hashCode() % 10000);
                nm.cancel(nid);
            }
        } catch (Throwable ignored) {}
    }

    private static long treeSize(File f) {
        if (f == null || !f.exists()) return 0L;
        if (f.isFile()) return f.length();
        long sum = 0L;
        File[] list = f.listFiles();
        if (list != null) {
            for (File c : list) sum += treeSize(c);
        }
        return sum;
    }

    public String statsJson() {
        long doneBytes = 0L;
        long tempBytes = 0L;
        int doneCount = 0;
        synchronized (records) {
            for (JSONObject o : records) {
                if ("done".equals(o.optString("status"))) {
                    File fp = new File(o.optString("filePath", ""));
                    if (fp.exists() && fp.isFile()) {
                        doneCount++;
                        doneBytes += fp.length();
                    }
                }
            }
        }
        File[] list = getOutDir().listFiles();
        if (list != null) {
            for (File f : list) {
                if (f.isDirectory() && f.getName().startsWith(".tmp_")) tempBytes += treeSize(f);
            }
        }
        try {
            JSONObject res = new JSONObject();
            res.put("dir", getOutDir().getAbsolutePath());
            res.put("doneCount", doneCount);
            res.put("doneBytes", doneBytes);
            res.put("tempBytes", tempBytes);
            res.put("totalBytes", doneBytes + tempBytes);
            return res.toString();
        } catch (Throwable e) {
            return "{}";
        }
    }

    public String clearTempCacheJson() {
        long freed = 0L;
        File[] list = getOutDir().listFiles();
        if (list != null) {
            for (File f : list) {
                if (f.isDirectory() && f.getName().startsWith(".tmp_")) {
                    String tid = f.getName().substring(5);
                    if (cancelFlags.containsKey(tid)) continue;
                    freed += treeSize(f);
                    deleteTree(f);
                }
            }
        }
        return "{\"ok\":true,\"freed\":" + freed + "}";
    }

    public String exportToMoviesJson(String id) throws IOException {
        File src = findFileById(id);
        if (src == null || !src.exists()) throw new IOException("未找到已完成的离线视频文件");
        String fileName = src.getName();
        String mime = fileName.toLowerCase(Locale.ROOT).endsWith(".ts") ? "video/mp2t" : "video/mp4";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver cr = context.getContentResolver();
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/TVBox");
            Uri uri = cr.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new IOException("系统相册/Movies 写入失败");
            try (InputStream is = new FileInputStream(src); OutputStream os = cr.openOutputStream(uri)) {
                if (os == null) throw new IOException("无法打开输出流");
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) > 0) os.write(buf, 0, n);
            }
            return "{\"ok\":true,\"path\":\"Movies/TVBox/" + fileName.replace("\"", "") + "\"}";
        } else {
            File pub = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), "TVBox");
            if (!pub.exists()) pub.mkdirs();
            File dst = new File(pub, fileName);
            try (InputStream is = new FileInputStream(src); OutputStream os = new FileOutputStream(dst)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) > 0) os.write(buf, 0, n);
            }
            return "{\"ok\":true,\"path\":" + JSONObject.quote(dst.getAbsolutePath()) + "}";
        }
    }

    public void shutdown() {
        for (AtomicBoolean flag : cancelFlags.values()) flag.set(true);
        cancelFlags.clear();
        dlPool.shutdownNow();
    }

    private static boolean isPrivateLanHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.matches("^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$")
                || h.matches("^192\\.168\\.\\d{1,3}\\.\\d{1,3}$")
                || h.matches("^172\\.(1[6-9]|2\\d|3[0-1])\\.\\d{1,3}\\.\\d{1,3}$");
    }

    private static void assertSafeRemoteUrl(String urlStr) throws IOException {
        URL u = new URL(urlStr);
        String sch = u.getProtocol();
        if (!"http".equalsIgnoreCase(sch) && !"https".equalsIgnoreCase(sch)) {
            throw new IOException("仅允许 http/https 协议");
        }
        String h = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
        if (h.isEmpty() || "localhost".equals(h) || "::1".equals(h) || "[::1]".equals(h)
                || h.startsWith("127.") || h.startsWith("169.254.") || "0.0.0.0".equals(h)) {
            throw new IOException("禁止访问本地回环或内网元数据地址");
        }
    }

    public File getOutDir() {
        if (!outDir.exists()) outDir.mkdirs();
        return outDir;
    }

    private synchronized void loadMeta() {
        records.clear();
        if (!metaFile.exists()) return;
        try {
            byte[] raw = readAllBytes(new FileInputStream(metaFile));
            JSONArray arr = new JSONArray(new String(raw, StandardCharsets.UTF_8));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String st = o.optString("status", "");
                if ("downloading".equals(st) || "pending".equals(st)) {
                    o.put("status", "paused");
                    o.put("speedText", "");
                }
                records.add(o);
            }
        } catch (Throwable ignored) {}
    }

    private synchronized void saveMeta() {
        try {
            JSONArray arr = new JSONArray();
            synchronized (records) {
                for (JSONObject o : records) arr.put(o);
            }
            File tmp = new File(metaFile.getParentFile(), "downloads_meta.json.tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (!tmp.renameTo(metaFile)) {
                if (metaFile.exists()) metaFile.delete();
                tmp.renameTo(metaFile);
            }
        } catch (Throwable ignored) {}
    }

    public String listJson(int localPort) {
        JSONArray out = new JSONArray();
        synchronized (records) {
            for (JSONObject o : records) {
                try {
                    JSONObject copy = new JSONObject(o.toString());
                    String fp = copy.optString("filePath", "");
                    if (!fp.isEmpty() && new File(fp).exists()) {
                        copy.put("playUrl", "http://127.0.0.1:" + localPort + "/api/download/file?id=" + copy.optString("id"));
                    }
                    out.put(copy);
                } catch (Throwable ignored) {}
            }
        }
        return out.toString();
    }

    public File findFileById(String id) {
        if (id == null || id.isEmpty()) return null;
        synchronized (records) {
            for (JSONObject o : records) {
                if (id.equals(o.optString("id"))) {
                    String fp = o.optString("filePath", "");
                    if (!fp.isEmpty()) {
                        File f = new File(fp);
                        if (f.exists() && f.isFile()) return f;
                    }
                }
            }
        }
        return null;
    }

    public String startDownload(JSONObject req) throws Exception {
        String url = req.optString("url", "").trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            throw new IllegalArgumentException("仅支持下载 http/https 视频地址");
        }
        String vodName = req.optString("vodName", "未知影片").trim();
        String epName = req.optString("epName", "正片").trim();
        String referer = req.optString("referer", "").trim();
        String pic = req.optString("pic", "").trim();
        String siteKey = req.optString("siteKey", "").trim();
        String vodId = req.optString("vodId", "").trim();
        String id = sha1Hex(url + "::" + vodName + "::" + epName).substring(0, 14);

        JSONObject item = null;
        synchronized (records) {
            for (JSONObject o : records) {
                if (id.equals(o.optString("id"))) {
                    if ("downloading".equals(o.optString("status"))) return o.toString();
                    item = o;
                    break;
                }
            }
            if (item == null) {
                item = new JSONObject();
                item.put("id", id);
                item.put("createdAt", System.currentTimeMillis());
                records.add(0, item);
            }
            item.put("vodName", vodName);
            item.put("epName", epName);
            item.put("pic", pic);
            item.put("siteKey", siteKey);
            item.put("vodId", vodId);
            item.put("url", url);
            item.put("referer", referer);
            item.put("status", "downloading");
            item.put("percent", 0);
            item.put("doneSegs", 0);
            item.put("totalSegs", 0);
            item.put("bytes", 0L);
            item.put("speedText", "准备中…");
            item.put("adsRemoved", 0);
            item.put("removedSec", 0);
            item.put("error", "");
            item.put("updatedAt", System.currentTimeMillis());
        }
        saveMeta();

        AtomicBoolean cancelled = new AtomicBoolean(false);
        cancelFlags.put(id, cancelled);
        final JSONObject taskItem = item;
        dlPool.execute(() -> runDownload(taskItem, cancelled));
        return item.toString();
    }

    public void cancelDownload(String id) {
        if (id == null) return;
        AtomicBoolean flag = cancelFlags.get(id);
        if (flag != null) flag.set(true);
        synchronized (records) {
            for (JSONObject o : records) {
                if (id.equals(o.optString("id")) && "downloading".equals(o.optString("status"))) {
                    try {
                        o.put("status", "paused");
                        o.put("speedText", "");
                        o.put("updatedAt", System.currentTimeMillis());
                    } catch (Throwable ignored) {}
                }
            }
        }
        saveMeta();
    }

    public void removeDownload(String id, boolean deleteFile) {
        cancelDownload(id);
        cancelDownloadNotif(id);
        synchronized (records) {
            for (int i = records.size() - 1; i >= 0; i--) {
                JSONObject o = records.get(i);
                if (id != null && id.equals(o.optString("id"))) {
                    if (deleteFile) {
                        String fp = o.optString("filePath", "");
                        if (!fp.isEmpty()) {
                            try { new File(fp).delete(); } catch (Throwable ignored) {}
                        }
                    }
                    records.remove(i);
                }
            }
        }
        try {
            if (id != null && !id.isEmpty()) deleteTree(new File(getOutDir(), ".tmp_" + id));
        } catch (Throwable ignored) {}
        saveMeta();
    }

    private void runDownload(JSONObject item, AtomicBoolean cancelled) {
        String id = item.optString("id");
        String url = item.optString("url");
        String referer = item.optString("referer", "");
        String baseName = safeName(item.optString("vodName", "video") + " - " + item.optString("epName", "ep")) + "_" + id.substring(0, Math.min(6, id.length()));
        long startMs = System.currentTimeMillis();
        try {
            boolean isM3u8 = url.toLowerCase(Locale.ROOT).contains(".m3u8");
            String m3u8Text = null;
            String m3u8Url = url;
            if (isM3u8) {
                FetchRes r = httpGetBytes(m3u8Url, referer, 20000);
                m3u8Url = r.finalUrl;
                String txt = new String(r.bytes, StandardCharsets.UTF_8);
                if (txt.contains("#EXTM3U")) {
                    m3u8Text = txt;
                } else {
                    isM3u8 = false;
                }
            }

            if (isM3u8 && m3u8Text != null) {
                int guard = 0;
                while (guard++ < 3 && m3u8Text.contains("#EXT-X-STREAM-INF")) {
                    String best = pickBestVariant(m3u8Text, m3u8Url);
                    if (best == null) break;
                    FetchRes r2 = httpGetBytes(best, referer, 20000);
                    m3u8Url = r2.finalUrl;
                    m3u8Text = new String(r2.bytes, StandardCharsets.UTF_8);
                }

                M3u8Plan plan = parseAndStripAds(m3u8Text, m3u8Url);
                if (plan.segments.isEmpty()) throw new IOException("M3U8 中未找到可下载分片");

                item.put("totalSegs", plan.segments.size());
                item.put("adsRemoved", plan.adsRemoved);
                item.put("removedSec", plan.removedSec);
                saveMeta();

                File tmpDir = new File(getOutDir(), ".tmp_" + id);
                if (!tmpDir.exists()) tmpDir.mkdirs();

                final Map<String, byte[]> keyCache = new ConcurrentHashMap<>();
                final AtomicInteger nextIdx = new AtomicInteger(0);
                final AtomicInteger doneCount = new AtomicInteger(0);
                final AtomicLong totalBytes = new AtomicLong(0L);
                final AtomicLong sessionBytes = new AtomicLong(0L);
                final int total = plan.segments.size();
                final File[] segFiles = new File[total];
                final boolean[] alreadyDone = new boolean[total];
                final String notifTitle = item.optString("vodName", "TVBox") + " " + item.optString("epName", "");

                // True Resume: reuse existing non-empty segments from previous run!
                for (int ri = 0; ri < total; ri++) {
                    File existingSf = new File(tmpDir, String.format(Locale.ROOT, "%06d.ts", ri));
                    if (existingSf.exists() && existingSf.isFile() && existingSf.length() > 0) {
                        segFiles[ri] = existingSf;
                        alreadyDone[ri] = true;
                        doneCount.incrementAndGet();
                        totalBytes.addAndGet(existingSf.length());
                    }
                }
                if (doneCount.get() > 0) {
                    int initPct = Math.min(98, (doneCount.get() * 98) / total);
                    item.put("doneSegs", doneCount.get());
                    item.put("bytes", totalBytes.get());
                    item.put("percent", initPct);
                    item.put("speedText", "断点续传 (" + doneCount.get() + "/" + total + ")…");
                    postDownloadNotif(id, notifTitle, initPct, "断点续传 " + initPct + "%", false);
                }

                byte[] initSeg = null;
                if (plan.segments.get(0).mapUrl != null) {
                    try { initSeg = httpGetBytes(plan.segments.get(0).mapUrl, referer, 15000).bytes; } catch (Throwable ignored) {}
                }

                ExecutorService workers = Executors.newFixedThreadPool(Math.min(4, total));
                List<Future<?>> futs = new ArrayList<>();
                final Exception[] firstErr = new Exception[1];
                for (int w = 0; w < Math.min(4, total); w++) {
                    futs.add(workers.submit(() -> {
                        while (!cancelled.get() && firstErr[0] == null) {
                            int idx = nextIdx.getAndIncrement();
                            if (idx >= total) return;
                            if (alreadyDone[idx]) continue;
                            SegInfo seg = plan.segments.get(idx);
                            byte[] data = null;
                            Exception lastE = null;
                            for (int att = 0; att < 3; att++) {
                                if (cancelled.get()) return;
                                try {
                                    data = httpGetBytes(seg.url, referer, 25000).bytes;
                                    if (data != null && data.length > 0) break;
                                } catch (Exception e) {
                                    lastE = e;
                                }
                            }
                            if (data == null || data.length == 0) {
                                firstErr[0] = lastE != null ? lastE : new IOException("分片下载失败 #" + (idx + 1));
                                return;
                            }
                            try {
                                if (seg.keyUri != null && !seg.keyUri.isEmpty()) {
                                    byte[] key = keyCache.get(seg.keyUri);
                                    if (key == null) {
                                        key = httpGetBytes(seg.keyUri, referer, 15000).bytes;
                                        keyCache.put(seg.keyUri, key);
                                    }
                                    byte[] iv = new byte[16];
                                    if (seg.ivHex != null && !seg.ivHex.isEmpty()) {
                                        iv = hexToBytes16(seg.ivHex);
                                    } else {
                                        int seqVal = seg.mediaSeq >= 0 ? seg.mediaSeq : idx;
                                        iv[12] = (byte) ((seqVal >>> 24) & 0xff);
                                        iv[13] = (byte) ((seqVal >>> 16) & 0xff);
                                        iv[14] = (byte) ((seqVal >>> 8) & 0xff);
                                        iv[15] = (byte) (seqVal & 0xff);
                                    }
                                    Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
                                    cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
                                    data = cipher.doFinal(data);
                                }
                                File sf = new File(tmpDir, String.format(Locale.ROOT, "%06d.ts", idx));
                                try (FileOutputStream fos = new FileOutputStream(sf)) {
                                    fos.write(data);
                                }
                                segFiles[idx] = sf;
                                int dc = doneCount.incrementAndGet();
                                long tb = totalBytes.addAndGet(data.length);
                                long sb = sessionBytes.addAndGet(data.length);
                                int pct = Math.min(98, (dc * 98) / total);
                                String spd = fmtSpeed(sb, startMs);
                                item.put("doneSegs", dc);
                                item.put("bytes", tb);
                                item.put("percent", pct);
                                item.put("speedText", spd);
                                item.put("updatedAt", System.currentTimeMillis());
                                postDownloadNotif(id, notifTitle, pct, pct + "% · " + spd, false);
                            } catch (Exception e) {
                                firstErr[0] = e;
                                return;
                            }
                        }
                    }));
                }
                for (Future<?> f : futs) {
                    try { f.get(); } catch (Throwable ignored) {}
                }
                workers.shutdownNow();

                if (cancelled.get()) {
                    cancelDownloadNotif(id);
                    // Keep tmpDir on pause for true resume!
                    return;
                }
                if (firstErr[0] != null) {
                    cancelDownloadNotif(id);
                    // Keep tmpDir on transient network error so retry resumes!
                    throw firstErr[0];
                }

                item.put("speedText", "正在合并视频…");
                item.put("percent", 99);
                File outFile = new File(getOutDir(), baseName + ".ts");
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    if (initSeg != null) fos.write(initSeg);
                    byte[] copyBuf = new byte[65536];
                    for (File sf : segFiles) {
                        if (sf == null || !sf.exists()) continue;
                        try (FileInputStream fis = new FileInputStream(sf)) {
                            int n;
                            while ((n = fis.read(copyBuf)) > 0) fos.write(copyBuf, 0, n);
                        }
                    }
                }
                deleteTree(tmpDir);
                item.put("filePath", outFile.getAbsolutePath());
                item.put("bytes", outFile.length());
                item.put("status", "done");
                item.put("percent", 100);
                item.put("speedText", "");
                item.put("updatedAt", System.currentTimeMillis());
                saveMeta();
                postDownloadNotif(id, notifTitle, 100, "下载完成，可离线观看", true);
            } else {
                // Direct video download
                String ext = ".mp4";
                String low = url.toLowerCase(Locale.ROOT);
                if (low.contains(".mkv")) ext = ".mkv";
                else if (low.contains(".webm")) ext = ".webm";
                else if (low.contains(".ts")) ext = ".ts";
                File outFile = new File(getOutDir(), baseName + ext);
                HttpURLConnection conn = openConn(url, referer, 30000);
                try {
                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 300) throw new IOException("HTTP " + code);
                    long totalLen = conn.getContentLengthLong();
                    long got = 0L;
                    byte[] buf = new byte[65536];
                    try (InputStream is = new BufferedInputStream(conn.getInputStream(), 65536);
                         FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        long lastTs = 0;
                        while ((n = is.read(buf)) > 0) {
                            if (cancelled.get()) {
                                fos.close();
                                outFile.delete();
                                return;
                            }
                            fos.write(buf, 0, n);
                            got += n;
                            long now = System.currentTimeMillis();
                            if (now - lastTs >= 250) {
                                lastTs = now;
                                item.put("bytes", got);
                                item.put("percent", totalLen > 0 ? Math.min(99, (int) ((got * 100L) / totalLen)) : 15);
                                item.put("speedText", fmtSpeed(got, startMs));
                                item.put("updatedAt", now);
                            }
                        }
                    }
                    item.put("filePath", outFile.getAbsolutePath());
                    item.put("bytes", outFile.length());
                    item.put("status", "done");
                    item.put("percent", 100);
                    item.put("speedText", "");
                    item.put("updatedAt", System.currentTimeMillis());
                    saveMeta();
                } finally {
                    conn.disconnect();
                }
            }
        } catch (Throwable err) {
            try {
                if (cancelled.get()) {
                    item.put("status", "paused");
                } else {
                    item.put("status", "error");
                    item.put("error", err.getMessage() != null ? err.getMessage() : String.valueOf(err));
                }
                item.put("speedText", "");
                item.put("updatedAt", System.currentTimeMillis());
                saveMeta();
            } catch (Throwable ignored) {}
        } finally {
            cancelFlags.remove(id);
        }
    }

    public void serveDownloadedFile(File file, String rangeHeader, boolean headOnly, OutputStream out) throws IOException {
        long len = file.length();
        String name = file.getName().toLowerCase(Locale.ROOT);
        String mime = name.endsWith(".ts") ? "video/mp2t" : name.endsWith(".mkv") ? "video/x-matroska" : name.endsWith(".webm") ? "video/webm" : "video/mp4";
        long start = 0;
        long end = len - 1;
        boolean partial = false;
        if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
            String spec = rangeHeader.substring(6).split(",")[0].trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String a = spec.substring(0, dash).trim();
                String b = spec.substring(dash + 1).trim();
                try {
                    if (!a.isEmpty()) start = Long.parseLong(a);
                    if (!b.isEmpty()) end = Math.min(len - 1, Long.parseLong(b));
                    if (start <= end && start < len) partial = true;
                } catch (NumberFormatException ignored) {}
            }
        }
        long sendLen = Math.max(0L, end - start + 1);
        StringBuilder sb = new StringBuilder();
        sb.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
        sb.append("Content-Type: ").append(mime).append("\r\n");
        sb.append("Accept-Ranges: bytes\r\n");
        sb.append("Content-Length: ").append(sendLen).append("\r\n");
        if (partial) sb.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(len).append("\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        if (headOnly || sendLen == 0) {
            out.flush();
            return;
        }
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            raf.seek(start);
            byte[] buf = new byte[65536];
            long rem = sendLen;
            while (rem > 0) {
                int r = raf.read(buf, 0, (int) Math.min(buf.length, rem));
                if (r <= 0) break;
                out.write(buf, 0, r);
                rem -= r;
            }
        }
        out.flush();
    }

    // ===================== DLNA / UPnP DISCOVERY & CAST =====================
    public String discoverDlnaJson() {
        Set<String> locs = new LinkedHashSet<>();
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setSoTimeout(900);
            byte[] req = (
                    "M-SEARCH * HTTP/1.1\r\n" +
                    "HOST: 239.255.255.250:1900\r\n" +
                    "MAN: \"ssdp:discover\"\r\n" +
                    "MX: 2\r\n" +
                    "ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n"
            ).getBytes(StandardCharsets.UTF_8);
            sock.send(new DatagramPacket(req, req.length, InetAddress.getByName("239.255.255.250"), 1900));
            long deadline = System.currentTimeMillis() + 2400;
            byte[] buf = new byte[4096];
            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    sock.receive(p);
                    String txt = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                    Matcher m = Pattern.compile("(?im)^LOCATION:\\s*(http[^\\r\\n]+)").matcher(txt);
                    if (m.find()) locs.add(m.group(1).trim());
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {
        } finally {
            if (sock != null) try { sock.close(); } catch (Throwable ignored) {}
        }

        JSONArray out = new JSONArray();
        for (String loc : locs) {
            try {
                FetchRes r = httpGetBytes(loc, "", 3000);
                String xml = new String(r.bytes, StandardCharsets.UTF_8);
                Matcher nameM = Pattern.compile("<friendlyName>([^<]+)</friendlyName>", Pattern.CASE_INSENSITIVE).matcher(xml);
                Matcher avM = Pattern.compile("<service>[\\s\\S]*?AVTransport:1[\\s\\S]*?</service>", Pattern.CASE_INSENSITIVE).matcher(xml);
                if (!avM.find()) continue;
                Matcher ctrlM = Pattern.compile("<controlURL>([^<]+)</controlURL>", Pattern.CASE_INSENSITIVE).matcher(avM.group(0));
                if (!ctrlM.find()) continue;
                URL uLoc = new URL(loc);
                String ctrlUrl = new URL(uLoc, ctrlM.group(1).trim()).toString();
                JSONObject dev = new JSONObject();
                dev.put("id", sha1Hex(loc).substring(0, 10));
                dev.put("name", nameM.find() ? nameM.group(1).trim() : uLoc.getHost());
                dev.put("host", uLoc.getHost());
                dev.put("controlUrl", ctrlUrl);
                out.put(dev);
            } catch (Throwable ignored) {}
        }
        return out.toString();
    }

    public void castToDlna(String controlUrl, String mediaUrl, String title) throws Exception {
        URL ctrlU = new URL(controlUrl);
        if (!"http".equalsIgnoreCase(ctrlU.getProtocol()) || !isPrivateLanHost(ctrlU.getHost())) {
            throw new SecurityException("出于安全限制，DLNA 投屏仅允许局域网设备");
        }
        String escTitle = escXml(title != null ? title : "TVBox");
        String escUrl = escXml(mediaUrl);
        String setBody = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
                + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
                + "<s:Body><u:SetAVTransportURI xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\">"
                + "<InstanceID>0</InstanceID><CurrentURI>" + escUrl + "</CurrentURI>"
                + "<CurrentURIMetaData>&lt;DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\"&gt;&lt;item id=\"0\" parentID=\"-1\" restricted=\"1\"&gt;&lt;dc:title&gt;" + escTitle + "&lt;/dc:title&gt;&lt;upnp:class&gt;object.item.videoItem&lt;/upnp:class&gt;&lt;/item&gt;&lt;/DIDL-Lite&gt;</CurrentURIMetaData>"
                + "</u:SetAVTransportURI></s:Body></s:Envelope>";
        soapPost(controlUrl, "\"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI\"", setBody);
        String playBody = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
                + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
                + "<s:Body><u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play></s:Body></s:Envelope>";
        try {
            soapPost(controlUrl, "\"urn:schemas-upnp-org:service:AVTransport:1#Play\"", playBody);
        } catch (Throwable ignored) {}
    }

    private void soapPost(String url, String action, String xml) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(6000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
        conn.setRequestProperty("SOAPAction", action);
        byte[] data = xml.getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(data);
        }
        int code = conn.getResponseCode();
        conn.disconnect();
        if (code < 200 || code >= 300) throw new IOException("DLNA SOAP HTTP " + code);
    }

    // ===================== HELPERS =====================
    static class SegInfo {
        String url;
        double dur;
        String keyUri;
        String ivHex;
        String mapUrl;
        int mediaSeq = -1;
    }

    static class M3u8Plan {
        List<SegInfo> segments = new ArrayList<>();
        int adsRemoved;
        int removedSec;
    }

    static class FetchRes {
        String finalUrl;
        byte[] bytes;
    }

    private static HttpURLConnection openConn(String urlStr, String referer, int timeoutMs) throws IOException {
        String cur = urlStr;
        for (int i = 0; i < 6; i++) {
            assertSafeRemoteUrl(cur);
            HttpURLConnection c = (HttpURLConnection) new URL(cur).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            c.setRequestProperty("User-Agent", UA);
            if (referer != null && !referer.isEmpty()) c.setRequestProperty("Referer", referer);
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("Empty redirect");
                cur = new URL(new URL(cur), loc).toString();
                continue;
            }
            return c;
        }
        throw new IOException("Too many redirects");
    }

    private static FetchRes httpGetBytes(String urlStr, String referer, int timeoutMs) throws IOException {
        HttpURLConnection c = openConn(urlStr, referer, timeoutMs);
        try {
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new IOException("HTTP " + code);
            FetchRes r = new FetchRes();
            r.finalUrl = c.getURL().toString();
            r.bytes = readAllBytes(c.getInputStream());
            return r;
        } finally {
            c.disconnect();
        }
    }

    private static String pickBestVariant(String text, String baseUrl) {
        String[] lines = text.split("\\r?\\n");
        String best = null;
        long bestScore = -1;
        for (int i = 0; i < lines.length; i++) {
            String ln = lines[i].trim();
            if (!ln.startsWith("#EXT-X-STREAM-INF:")) continue;
            long bw = 0;
            long h = 0;
            Matcher mBw = Pattern.compile("BANDWIDTH=(\\d+)", Pattern.CASE_INSENSITIVE).matcher(ln);
            if (mBw.find()) bw = Long.parseLong(mBw.group(1));
            Matcher mRes = Pattern.compile("RESOLUTION=(\\d+)x(\\d+)", Pattern.CASE_INSENSITIVE).matcher(ln);
            if (mRes.find()) h = Long.parseLong(mRes.group(2));
            for (int j = i + 1; j < lines.length; j++) {
                String nx = lines[j].trim();
                if (nx.isEmpty() || nx.startsWith("#")) continue;
                try {
                    long sc = h * 10000000L + bw;
                    if (sc > bestScore) {
                        bestScore = sc;
                        best = new URL(new URL(baseUrl), nx).toString();
                    }
                } catch (Throwable ignored) {}
                break;
            }
        }
        return best;
    }

    private static M3u8Plan parseAndStripAds(String text, String baseUrl) {
        List<List<SegInfo>> blocks = new ArrayList<>();
        blocks.add(new ArrayList<>());
        String curKeyUri = null;
        String curIvHex = null;
        String curMap = null;
        double pendingDur = 0;
        int mediaSeqBase = 0;
        int rawSegIdx = 0;
        String[] lines = text.split("\\r?\\n");
        for (String raw : lines) {
            String ln = raw.trim();
            if (ln.isEmpty()) continue;
            if (ln.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
                Matcher ms = Pattern.compile("#EXT-X-MEDIA-SEQUENCE:\\s*(\\d+)", Pattern.CASE_INSENSITIVE).matcher(ln);
                if (ms.find()) try { mediaSeqBase = Integer.parseInt(ms.group(1)); } catch (Throwable ignored) {}
                continue;
            }
            if (ln.startsWith("#EXT-X-DISCONTINUITY")) {
                if (!blocks.get(blocks.size() - 1).isEmpty()) blocks.add(new ArrayList<>());
                continue;
            }
            if (ln.startsWith("#EXT-X-KEY:")) {
                if (ln.toUpperCase(Locale.ROOT).contains("METHOD=NONE")) {
                    curKeyUri = null;
                    curIvHex = null;
                } else {
                    Matcher mu = Pattern.compile("URI=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(ln);
                    Matcher mi = Pattern.compile("IV=0x([0-9a-fA-F]+)", Pattern.CASE_INSENSITIVE).matcher(ln);
                    try { curKeyUri = mu.find() ? new URL(new URL(baseUrl), mu.group(1)).toString() : null; } catch (Throwable ignored) { curKeyUri = null; }
                    curIvHex = mi.find() ? mi.group(1) : null;
                }
                continue;
            }
            if (ln.startsWith("#EXT-X-MAP:")) {
                Matcher mu = Pattern.compile("URI=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(ln);
                try { if (mu.find()) curMap = new URL(new URL(baseUrl), mu.group(1)).toString(); } catch (Throwable ignored) {}
                continue;
            }
            if (ln.startsWith("#EXTINF:")) {
                Matcher md = Pattern.compile("#EXTINF:([\\d.]+)").matcher(ln);
                if (md.find()) try { pendingDur = Double.parseDouble(md.group(1)); } catch (Throwable ignored) {}
                continue;
            }
            if (ln.startsWith("#")) continue;
            try {
                SegInfo seg = new SegInfo();
                seg.url = new URL(new URL(baseUrl), ln).toString();
                seg.dur = pendingDur;
                seg.keyUri = curKeyUri;
                seg.ivHex = curIvHex;
                seg.mapUrl = curMap;
                seg.mediaSeq = mediaSeqBase + (rawSegIdx++);
                blocks.get(blocks.size() - 1).add(seg);
            } catch (Throwable ignored) {}
            pendingDur = 0;
        }

        List<List<SegInfo>> nonEmpty = new ArrayList<>();
        for (List<SegInfo> b : blocks) if (!b.isEmpty()) nonEmpty.add(b);
        M3u8Plan plan = new M3u8Plan();
        if (nonEmpty.size() <= 1) {
            if (nonEmpty.size() == 1) plan.segments.addAll(nonEmpty.get(0));
            return plan;
        }

        Map<String, Integer> prefCnt = new HashMap<>();
        int totalSegs = 0;
        for (List<SegInfo> b : nonEmpty) {
            for (SegInfo s : b) {
                totalSegs++;
                String p = hostPrefix(s.url);
                prefCnt.put(p, (prefCnt.containsKey(p) ? prefCnt.get(p) : 0) + 1);
            }
        }
        String mainPref = "";
        int maxC = 0;
        for (Map.Entry<String, Integer> e : prefCnt.entrySet()) {
            if (e.getValue() > maxC) {
                maxC = e.getValue();
                mainPref = e.getKey();
            }
        }

        for (int bi = 0; bi < nonEmpty.size(); bi++) {
            List<SegInfo> b = nonEmpty.get(bi);
            double dur = 0;
            boolean hasAdUrl = false;
            int foreign = 0;
            for (SegInfo s : b) {
                dur += s.dur;
                if (AD_URL_RE.matcher(s.url).find()) hasAdUrl = true;
                if (!mainPref.isEmpty() && !mainPref.equals(hostPrefix(s.url))) foreign++;
            }
            boolean isShort = b.size() <= 25 && dur > 0 && dur <= 65 && totalSegs > b.size() * 3;
            boolean isMid = bi > 0 && bi < nonEmpty.size() - 1;
            boolean drop = hasAdUrl || (isShort && (((double) foreign / b.size()) >= 0.6 || (isMid && dur <= 48)));
            if (drop) {
                plan.adsRemoved++;
                plan.removedSec += (int) Math.round(dur);
            } else {
                plan.segments.addAll(b);
            }
        }
        if (plan.segments.isEmpty()) {
            for (List<SegInfo> b : nonEmpty) plan.segments.addAll(b);
            plan.adsRemoved = 0;
            plan.removedSec = 0;
        }
        return plan;
    }

    private static String hostPrefix(String u) {
        try {
            URL pu = new URL(u);
            String p = pu.getPath();
            int sl = p.lastIndexOf('/');
            return pu.getHost() + (sl > 0 ? p.substring(0, sl) : "");
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static byte[] readAllBytes(InputStream is) throws IOException {
        try (InputStream in = is; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        }
    }

    private static byte[] hexToBytes16(String hex) {
        String h = hex.length() > 32 ? hex.substring(hex.length() - 32) : hex;
        while (h.length() < 32) h = "0" + h;
        byte[] out = new byte[16];
        for (int i = 0; i < 16; i++) {
            out[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String fmtSpeed(long bytes, long startMs) {
        double sec = Math.max(0.3, (System.currentTimeMillis() - startMs) / 1000.0);
        double bps = bytes / sec;
        if (bps >= 1048576.0) return String.format(Locale.ROOT, "%.1f MB/s", bps / 1048576.0);
        return Math.max(1, Math.round(bps / 1024.0)) + " KB/s";
    }

    private static String safeName(String s) {
        String r = s.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_").replaceAll("\\s+", " ").trim();
        if (r.length() > 72) r = r.substring(0, 72);
        return r.isEmpty() ? "video" : r;
    }

    private static String escXml(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] cs = f.listFiles();
            if (cs != null) for (File c : cs) deleteTree(c);
        }
        f.delete();
    }

    private static String sha1Hex(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] d = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
            return sb.toString();
        } catch (Throwable e) {
            return String.valueOf(Math.abs(s.hashCode()));
        }
    }
}
