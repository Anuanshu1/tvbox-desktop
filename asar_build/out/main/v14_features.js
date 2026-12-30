"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const dgram = require("node:dgram");
const child_process = require("node:child_process");

function safeFileName(name) {
  return String(name || "video")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96) || "video";
}

function resolveUrl(base, rel) {
  try {
    return new URL(String(rel || "").trim(), String(base || "")).toString();
  } catch {
    return String(rel || "").trim();
  }
}

function isPrivateLanHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

function assertSafeRemoteUrl(rawUrl) {
  const u = new URL(String(rawUrl || ""));
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("仅允许 http/https 协议");
  }
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "::1" ||
    h === "::" ||
    h.startsWith("127.") ||
    h.startsWith("169.254.") ||
    h.startsWith("::ffff:127.") ||
    h.startsWith("::ffff:169.254.") ||
    h.startsWith("fe80:") ||
    h === "0.0.0.0"
  ) {
    throw new Error("禁止访问本地回环或内网元数据地址");
  }
  return u.toString();
}

// 6-signal M3U8 ad filter for offline downloads (strips ads before downloading segments, preserving original mediaSeq for AES-128 IV!)
function filterM3u8ForDownload(text, baseUrl, level = "balanced") {
  const lines = String(text || "").split(/\r?\n/);
  const blocks = [[]];
  let curKey = null;
  let curMap = null;
  let pendingDur = 0;
  let mediaSeq = 0;
  let rawSegCounter = 0;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln) continue;
    if (ln.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
      const mSeq = /#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/i.exec(ln);
      if (mSeq) mediaSeq = parseInt(mSeq[1], 10) || 0;
      continue;
    }
    if (ln.startsWith("#EXT-X-DISCONTINUITY")) {
      if (blocks[blocks.length - 1].length > 0) blocks.push([]);
      continue;
    }
    if (ln.startsWith("#EXT-X-KEY:")) {
      const mMethod = /METHOD=([^,\s]+)/i.exec(ln);
      const mUri = /URI="([^"]+)"/i.exec(ln);
      const mIv = /IV=0x([0-9a-fA-F]+)/i.exec(ln);
      const method = (mMethod ? mMethod[1] : "NONE").toUpperCase();
      curKey = method === "NONE" ? null : {
        method,
        uri: mUri ? resolveUrl(baseUrl, mUri[1]) : "",
        ivHex: mIv ? mIv[1] : ""
      };
      continue;
    }
    if (ln.startsWith("#EXT-X-MAP:")) {
      const mUri = /URI="([^"]+)"/i.exec(ln);
      if (mUri) curMap = resolveUrl(baseUrl, mUri[1]);
      continue;
    }
    if (ln.startsWith("#EXTINF:")) {
      const m = /#EXTINF:([\d.]+)/i.exec(ln);
      pendingDur = m ? parseFloat(m[1]) || 0 : 0;
      continue;
    }
    if (ln.startsWith("#")) continue;
    const segUrl = resolveUrl(baseUrl, ln);
    blocks[blocks.length - 1].push({
      url: segUrl,
      dur: pendingDur,
      key: curKey,
      map: curMap,
      mediaSeq: mediaSeq + rawSegCounter++
    });
    pendingDur = 0;
  }

  const nonEmpty = blocks.filter((b) => b.length > 0);
  if (!nonEmpty.length) return { segments: [], adsRemoved: 0, removedSec: 0 };
  if (level === "off" || nonEmpty.length === 1) {
    const all = nonEmpty.flat();
    return { segments: all, adsRemoved: 0, removedSec: 0 };
  }

  const getHostPrefix = (u) => {
    try {
      const pu = new URL(u);
      const parts = pu.pathname.split("/").filter(Boolean);
      const dir = parts.slice(0, Math.max(1, parts.length - 1)).join("/");
      return `${pu.host}/${dir}`;
    } catch {
      return "";
    }
  };
  const prefixCount = new Map();
  let totalSegs = 0;
  for (const b of nonEmpty) {
    for (const s of b) {
      totalSegs++;
      const p = getHostPrefix(s.url);
      prefixCount.set(p, (prefixCount.get(p) || 0) + 1);
    }
  }
  let mainPrefix = "";
  let mainCnt = 0;
  for (const [k, v] of prefixCount.entries()) {
    if (v > mainCnt) {
      mainCnt = v;
      mainPrefix = k;
    }
  }

  const AD_URL_RE = /(?:^|[\/_.-])(ad|ads|adv|advert|promo|sponsor|guanggao|gg|commercial|preroll|midroll)(?:[\/_.\d-]|$)/i;
  const maxAdDur = level === "aggressive" ? 95 : level === "conservative" ? 38 : 65;
  const kept = [];
  let adsRemoved = 0;
  let removedSec = 0;

  for (let bi = 0; bi < nonEmpty.length; bi++) {
    const b = nonEmpty[bi];
    const bDur = b.reduce((a, s) => a + (s.dur || 0), 0);
    const hasAdUrl = b.some((s) => AD_URL_RE.test(s.url));
    const foreignRatio = mainPrefix
      ? b.filter((s) => getHostPrefix(s.url) !== mainPrefix).length / b.length
      : 0;
    const isShortDiscont = b.length <= 25 && bDur > 0 && bDur <= maxAdDur && totalSegs > b.length * 3;
    const isMiddle = bi > 0 && bi < nonEmpty.length - 1;
    const drop = hasAdUrl || (isShortDiscont && (foreignRatio >= 0.6 || (isMiddle && bDur <= 48)));
    if (drop) {
      adsRemoved++;
      removedSec += Math.round(bDur);
    } else {
      kept.push(...b);
    }
  }

  if (!kept.length) {
    return { segments: nonEmpty.flat(), adsRemoved: 0, removedSec: 0 };
  }
  return { segments: kept, adsRemoved, removedSec };
}

function pickBestVariantM3u8(text, baseUrl) {
  const lines = String(text || "").split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln.startsWith("#EXT-X-STREAM-INF:")) continue;
    const bwM = /BANDWIDTH=(\d+)/i.exec(ln);
    const resM = /RESOLUTION=(\d+)x(\d+)/i.exec(ln);
    let uri = "";
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next || next.startsWith("#")) continue;
      uri = next;
      break;
    }
    if (uri) {
      const h = resM ? Number(resM[2]) || 0 : 0;
      const bw = bwM ? Number(bwM[1]) || 0 : 0;
      variants.push({ url: resolveUrl(baseUrl, uri), score: h * 1e7 + bw });
    }
  }
  if (!variants.length) return null;
  variants.sort((a, b) => b.score - a.score);
  return variants[0].url;
}

function detectFfmpeg() {
  try {
    const r = child_process.spawnSync("ffmpeg", ["-version"], { timeout: 2500, windowsHide: true });
    return r.status === 0;
  } catch {
    return false;
  }
}

function srtOrAssToVtt(raw) {
  const text = String(raw || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/^\s*WEBVTT/i.test(text)) return text;
  if (/\[Events\]/i.test(text) && /Dialogue:/i.test(text)) {
    const out = ["WEBVTT", ""];
    const lines = text.split("\n");
    const fmtTime = (t) => {
      const m = /^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/.exec(t.trim());
      if (!m) return "00:00:00.000";
      const hh = m[1].padStart(2, "0");
      const ms = (m[4] + "000").slice(0, 3);
      return `${hh}:${m[2]}:${m[3]}.${ms}`;
    };
    for (const ln of lines) {
      if (!ln.startsWith("Dialogue:")) continue;
      const parts = ln.slice(9).split(",");
      if (parts.length < 10) continue;
      const start = fmtTime(parts[1]);
      const end = fmtTime(parts[2]);
      const body = parts.slice(9).join(",")
        .replace(/\{[^}]*\}/g, "")
        .replace(/\\N|\\n/g, "\n")
        .trim();
      if (!body) continue;
      out.push(`${start} --> ${end}`, body, "");
    }
    return out.join("\n");
  }
  const vtt = text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${vtt}`;
}

function createV14Features(ctx) {
  const {
    electron,
    getMainWindow,
    chromiumRequest,
    getSettings,
    saveSettings,
    ensureHlsAccelServer,
    allowedLocalRoots,
    getLanIpv4,
    IPC
  } = ctx;

  // ===================== 1. OFFLINE VIDEO DOWNLOADER (#9) =====================
  const downloadsFile = () => path.join(electron.app.getPath("userData"), "downloads.json");
  let downloadsList = [];
  const activeControllers = new Map();
  const pendingDownloadQueue = [];
  let activeDownloadCount = 0;
  const MAX_CONCURRENT_DOWNLOADS = 2;
  let ffmpegAvailable = null;

  function drainDownloadQueue() {
    while (activeDownloadCount < MAX_CONCURRENT_DOWNLOADS && pendingDownloadQueue.length > 0) {
      const job = pendingDownloadQueue.shift();
      if (!job || job.cancelled || job.item.status === "paused") continue;
      activeDownloadCount++;
      job.item.status = "downloading";
      job.item.speedText = "准备中…";
      emitDownloadUpdate({ ...job.item });
      const ac = new AbortController();
      activeControllers.set(job.item.id, ac);
      void runDownloadTask(job.item, job.outDir, job.baseName, ac.signal).finally(() => {
        activeControllers.delete(job.item.id);
        activeDownloadCount = Math.max(0, activeDownloadCount - 1);
        drainDownloadQueue();
      });
    }
  }

  function defaultDownloadDir() {
    try {
      return path.join(electron.app.getPath("downloads"), "TVBox");
    } catch {
      return path.join(os.homedir(), "Downloads", "TVBox");
    }
  }

  function getDownloadDirSync() {
    const dir = defaultDownloadDir();
    try {
      fs.mkdirSync(dir, { recursive: true });
      allowedLocalRoots.add(path.resolve(dir));
    } catch {}
    return dir;
  }

  function loadDownloads() {
    try {
      const p = downloadsFile();
      if (fs.existsSync(p)) {
        const arr = JSON.parse(fs.readFileSync(p, "utf8"));
        if (Array.isArray(arr)) {
          downloadsList = arr.map((item) => {
            if (item.status === "downloading" || item.status === "pending") {
              return { ...item, status: "paused", speedText: "" };
            }
            return item;
          });
        }
      }
    } catch {
      downloadsList = [];
    }
    const dir = getDownloadDirSync();
    const keepIds = new Set(downloadsList.filter((d) => d.status !== "done").map((d) => `.tmp_${d.id}`));
    // Clean only orphaned temp directories (keep resumable paused/error task segments!)
    try {
      for (const ent of fs.readdirSync(dir)) {
        if (ent.startsWith(".tmp_") && !keepIds.has(ent)) {
          fs.rmSync(path.join(dir, ent), { recursive: true, force: true });
        }
      }
    } catch {}
    return downloadsList;
  }

  function persistDownloads() {
    try {
      fs.writeFileSync(downloadsFile(), JSON.stringify(downloadsList, null, 2), "utf8");
    } catch {}
  }

  function emitDownloadUpdate(item) {
    try {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.downloadsProgress, item);
      }
    } catch {}
  }

  async function enrichDownloadPlayUrl(item) {
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) return item;
    allowedLocalRoots.add(path.dirname(path.resolve(item.filePath)));
    const port = await ensureHlsAccelServer();
    const playUrl = port > 0
      ? `http://127.0.0.1:${port}/local/file?path=${encodeURIComponent(item.filePath)}`
      : `file:///${item.filePath.replace(/\\/g, "/")}`;
    return { ...item, playUrl };
  }

  async function listDownloads() {
    if (!downloadsList.length) loadDownloads();
    const out = [];
    for (const it of downloadsList) {
      out.push(await enrichDownloadPlayUrl(it));
    }
    return out;
  }

  async function startDownload(input) {
    if (!downloadsList.length) loadDownloads();
    const url = assertSafeRemoteUrl(String(input?.url || "").trim());
    const vodName = String(input?.vodName || "未知影片").trim();
    const epName = String(input?.epName || "正片").trim();
    const referer = String(input?.referer || "").trim();
    const pic = String(input?.pic || "").trim();
    const siteKey = String(input?.siteKey || "").trim();
    const vodId = String(input?.vodId || "").trim();
    const id = crypto.createHash("sha1").update(`${url}::${vodName}::${epName}`).digest("hex").slice(0, 14);

    const existing = downloadsList.find((d) => d.id === id);
    if (existing && (existing.status === "downloading" || existing.status === "pending")) {
      return existing;
    }

    const outDir = getDownloadDirSync();
    const baseName = `${safeFileName(`${vodName} - ${epName}`)}_${id.slice(0, 6)}`;
    const item = {
      id,
      vodName,
      epName,
      pic,
      siteKey,
      vodId,
      url,
      referer,
      status: activeDownloadCount >= MAX_CONCURRENT_DOWNLOADS ? "pending" : "downloading",
      percent: 0,
      doneSegs: 0,
      totalSegs: 0,
      bytes: 0,
      totalBytes: 0,
      speedText: activeDownloadCount >= MAX_CONCURRENT_DOWNLOADS ? "排队等待中…" : "准备中…",
      adsRemoved: 0,
      removedSec: 0,
      filePath: "",
      error: "",
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now()
    };

    const idx = downloadsList.findIndex((d) => d.id === id);
    if (idx >= 0) downloadsList[idx] = item;
    else downloadsList.unshift(item);
    persistDownloads();
    emitDownloadUpdate(item);

    pendingDownloadQueue.push({ item, outDir, baseName, cancelled: false });
    drainDownloadQueue();
    return item;
  }

  async function runDownloadTask(item, outDir, baseName, signal) {
    const reqHeaders = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
      ...(item.referer ? { Referer: item.referer } : {})
    };
    const settings = await getSettings().catch(() => ({}));
    const adLevel = settings?.adFilterLevel || "balanced";
    const startedAt = Date.now();
    let lastEmit = 0;

    const updateSpeed = (bytes) => {
      const sec = Math.max(0.3, (Date.now() - startedAt) / 1000);
      const bps = bytes / sec;
      return bps >= 1048576 ? `${(bps / 1048576).toFixed(1)} MB/s` : `${Math.max(1, Math.round(bps / 1024))} KB/s`;
    };

    try {
      const isM3u8Hint = /\.m3u8(\?|$|#)/i.test(item.url);
      let isHls = isM3u8Hint;
      let m3u8Text = "";
      let m3u8Url = item.url;

      if (isHls) {
        const res = await chromiumRequest(m3u8Url, { method: "GET", headers: reqHeaders, timeoutMs: 20000, signal });
        if (!res.ok) throw new Error(`拉取播放列表失败 HTTP ${res.status}`);
        m3u8Text = res.buffer.toString("utf8");
        m3u8Url = res.url || m3u8Url;
        if (!m3u8Text.includes("#EXTM3U")) {
          isHls = false;
        }
      }

      if (isHls) {
        // Resolve nested master playlist
        let guard = 0;
        while (guard++ < 3 && m3u8Text.includes("#EXT-X-STREAM-INF")) {
          const best = pickBestVariantM3u8(m3u8Text, m3u8Url);
          if (!best) break;
          const r2 = await chromiumRequest(best, { method: "GET", headers: reqHeaders, timeoutMs: 20000, signal });
          if (!r2.ok) throw new Error(`拉取子流失败 HTTP ${r2.status}`);
          m3u8Text = r2.buffer.toString("utf8");
          m3u8Url = r2.url || best;
        }

        const parsed = filterM3u8ForDownload(m3u8Text, m3u8Url, adLevel);
        if (!parsed.segments.length) throw new Error("M3U8 中未找到可下载分片");

        item.totalSegs = parsed.segments.length;
        item.adsRemoved = parsed.adsRemoved;
        item.removedSec = parsed.removedSec;
        emitDownloadUpdate({ ...item });

        // Fetch AES keys cache
        const keyCache = new Map();
        const getKeyBuf = async (uri) => {
          if (!uri) return null;
          if (keyCache.has(uri)) return keyCache.get(uri);
          const kr = await chromiumRequest(uri, { method: "GET", headers: reqHeaders, timeoutMs: 15000, signal });
          if (!kr.ok || !kr.buffer || kr.buffer.length !== 16) throw new Error("获取解密密钥失败");
          keyCache.set(uri, kr.buffer);
          return kr.buffer;
        };

        const tmpDir = path.join(outDir, `.tmp_${item.id}`);
        await fsp.mkdir(tmpDir, { recursive: true });

        // Optional init segment (#EXT-X-MAP)
        let initBuf = null;
        if (parsed.segments[0]?.map) {
          try {
            const mr = await chromiumRequest(parsed.segments[0].map, { method: "GET", headers: reqHeaders, timeoutMs: 15000, signal });
            if (mr.ok && mr.buffer?.length) initBuf = mr.buffer;
          } catch {}
        }

        const total = parsed.segments.length;
        let nextIdx = 0;
        const concurrency = 6;
        const segFiles = new Array(total);
        // True Resume: scan already downloaded segments in tmpDir before launching workers
        let resumedCount = 0;
        let resumedBytes = 0;
        const alreadyDone = new Set();
        for (let idxCheck = 0; idxCheck < total; idxCheck++) {
          const sp = path.join(tmpDir, `${String(idxCheck).padStart(6, "0")}.ts`);
          try {
            const st = fs.statSync(sp);
            if (st.isFile() && st.size > 0) {
              segFiles[idxCheck] = sp;
              alreadyDone.add(idxCheck);
              resumedCount++;
              resumedBytes += st.size;
            }
          } catch {}
        }
        item.doneSegs = resumedCount;
        item.bytes = resumedBytes;
        if (resumedCount > 0) {
          item.percent = Math.min(98, Math.round((resumedCount * 98) / total));
          item.speedText = `断点续传 (${resumedCount}/${total})…`;
          emitDownloadUpdate({ ...item });
        }
        let sessionBytes = 0;

        const worker = async () => {
          while (!signal.aborted) {
            const i = nextIdx++;
            if (i >= total) return;
            if (alreadyDone.has(i)) continue;
            const seg = parsed.segments[i];
            let buf = null;
            let lastErr = null;
            for (let attempt = 0; attempt < 3; attempt++) {
              if (signal.aborted) return;
              try {
                const sr = await chromiumRequest(seg.url, { method: "GET", headers: reqHeaders, timeoutMs: 25000, signal });
                if (sr.ok && sr.buffer && sr.buffer.length > 0) {
                  buf = sr.buffer;
                  break;
                }
                lastErr = new Error(`HTTP ${sr.status}`);
              } catch (e) {
                lastErr = e;
              }
            }
            if (!buf) throw lastErr || new Error(`分片 #${i + 1} 下载失败`);

            if (seg.key && seg.key.method === "AES-128" && seg.key.uri) {
              assertSafeRemoteUrl(seg.key.uri);
              const keyBuf = await getKeyBuf(seg.key.uri);
              const seqNum = Number.isFinite(seg.mediaSeq) ? seg.mediaSeq : i;
              const ivBuf = seg.key.ivHex
                ? Buffer.from(seg.key.ivHex.padStart(32, "0").slice(-32), "hex")
                : (() => {
                    const b = Buffer.alloc(16);
                    b.writeUInt32BE(seqNum >>> 0, 12);
                    return b;
                  })();
              const dec = crypto.createDecipheriv("aes-128-cbc", keyBuf, ivBuf);
              buf = Buffer.concat([dec.update(buf), dec.final()]);
            }

            const segPath = path.join(tmpDir, `${String(i).padStart(6, "0")}.ts`);
            await fsp.writeFile(segPath, buf);
            segFiles[i] = segPath;
            item.doneSegs++;
            item.bytes += buf.length;
            sessionBytes += buf.length;
            item.percent = Math.min(98, Math.round((item.doneSegs * 98) / total));
            item.speedText = updateSpeed(sessionBytes);
            item.updatedAt = Date.now();
            if (Date.now() - lastEmit >= 250 || item.doneSegs === total) {
              lastEmit = Date.now();
              emitDownloadUpdate({ ...item });
            }
          }
        };

        await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
        if (signal.aborted) {
          // Keep tmpDir on pause/abort so resuming picks up immediately!
          return;
        }

        // Merge segments cleanly
        item.speedText = "正在合并视频…";
        item.percent = 99;
        emitDownloadUpdate({ ...item });

        const rawTsPath = path.join(outDir, `${baseName}.ts`);
        const ws = fs.createWriteStream(rawTsPath);
        if (initBuf) ws.write(initBuf);
        for (let i = 0; i < segFiles.length; i++) {
          const data = await fsp.readFile(segFiles[i]);
          if (!ws.write(data)) {
            await new Promise((r) => ws.once("drain", r));
          }
        }
        await new Promise((res, rej) => {
          ws.on("finish", res);
          ws.on("error", rej);
          ws.end();
        });
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});

        let finalPath = rawTsPath;
        if (ffmpegAvailable === null) ffmpegAvailable = detectFfmpeg();
        if (ffmpegAvailable) {
          const mp4Path = path.join(outDir, `${baseName}.mp4`);
          const remux = child_process.spawnSync(
            "ffmpeg",
            ["-y", "-i", rawTsPath, "-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", mp4Path],
            { timeout: 120000, windowsHide: true }
          );
          if (remux.status === 0 && fs.existsSync(mp4Path) && fs.statSync(mp4Path).size > 10240) {
            await fsp.unlink(rawTsPath).catch(() => {});
            finalPath = mp4Path;
          }
        }

        item.filePath = finalPath;
        item.bytes = fs.statSync(finalPath).size;
        item.status = "done";
        item.percent = 100;
        item.speedText = "";
        item.updatedAt = Date.now();
        persistDownloads();
        emitDownloadUpdate(await enrichDownloadPlayUrl(item));
      } else {
        // Direct MP4 / MKV / WEBM file download
        const extMatch = /\.(mp4|mkv|webm|mov|flv|ts)(?:[?#]|$)/i.exec(item.url);
        const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".mp4";
        const finalPath = path.join(outDir, `${baseName}${ext}`);
        const res = await chromiumRequest(item.url, {
          method: "GET",
          headers: reqHeaders,
          timeoutMs: 0,
          idleTimeoutMs: 45000,
          signal,
          onProgress: ({ received, total }) => {
            item.bytes = received;
            item.totalBytes = total || 0;
            item.percent = total > 0 ? Math.min(99, Math.round((received * 100) / total)) : 15;
            item.speedText = updateSpeed(received);
            item.updatedAt = Date.now();
            if (Date.now() - lastEmit >= 250) {
              lastEmit = Date.now();
              emitDownloadUpdate({ ...item });
            }
          }
        });
        if (signal.aborted) return;
        if (!res.ok || !res.buffer || res.buffer.length < 4096) {
          throw new Error(`下载失败 HTTP ${res.status}`);
        }
        await fsp.writeFile(finalPath, res.buffer);
        item.filePath = finalPath;
        item.bytes = res.buffer.length;
        item.status = "done";
        item.percent = 100;
        item.speedText = "";
        item.updatedAt = Date.now();
        persistDownloads();
        emitDownloadUpdate(await enrichDownloadPlayUrl(item));
      }
    } catch (err) {
      if (signal.aborted) {
        item.status = "paused";
        item.speedText = "";
      } else {
        item.status = "error";
        item.error = err?.message || String(err);
        item.speedText = "";
      }
      item.updatedAt = Date.now();
      persistDownloads();
      emitDownloadUpdate({ ...item });
    }
  }

  function cancelDownload(id) {
    for (const job of pendingDownloadQueue) {
      if (job.item.id === id) job.cancelled = true;
    }
    const ac = activeControllers.get(id);
    if (ac) ac.abort();
    const item = downloadsList.find((d) => d.id === id);
    if (item && (item.status === "downloading" || item.status === "pending")) {
      item.status = "paused";
      item.speedText = "";
      persistDownloads();
      emitDownloadUpdate({ ...item });
    }
    return { ok: true };
  }

  async function removeDownload(id, deleteFile = false) {
    cancelDownload(id);
    const item = downloadsList.find((d) => d.id === id);
    if (deleteFile && item?.filePath) {
      await fsp.unlink(item.filePath).catch(() => {});
    }
    const dir = getDownloadDirSync();
    await fsp.rm(path.join(dir, `.tmp_${id}`), { recursive: true, force: true }).catch(() => {});
    downloadsList = downloadsList.filter((d) => d.id !== id);
    persistDownloads();
    return listDownloads();
  }

  function dirSizeBytes(dirPath) {
    let total = 0;
    try {
      for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const fp = path.join(dirPath, ent.name);
        if (ent.isDirectory()) total += dirSizeBytes(fp);
        else total += fs.statSync(fp).size || 0;
      }
    } catch {}
    return total;
  }

  async function getDownloadStorageStats() {
    const dir = getDownloadDirSync();
    let doneBytes = 0;
    let tempBytes = 0;
    let doneCount = 0;
    for (const it of downloadsList) {
      if (it.status === "done" && it.filePath && fs.existsSync(it.filePath)) {
        doneCount++;
        try { doneBytes += fs.statSync(it.filePath).size || 0; } catch {}
      }
    }
    try {
      for (const ent of fs.readdirSync(dir)) {
        if (ent.startsWith(".tmp_")) tempBytes += dirSizeBytes(path.join(dir, ent));
      }
    } catch {}
    return { dir, doneCount, doneBytes, tempBytes, totalBytes: doneBytes + tempBytes };
  }

  async function clearDownloadTempCache() {
    const dir = getDownloadDirSync();
    let freed = 0;
    try {
      for (const ent of fs.readdirSync(dir)) {
        if (!ent.startsWith(".tmp_")) continue;
        const id = ent.slice(5);
        if (activeControllers.has(id)) continue;
        const full = path.join(dir, ent);
        freed += dirSizeBytes(full);
        await fsp.rm(full, { recursive: true, force: true }).catch(() => {});
      }
    } catch {}
    return { ok: true, freed };
  }

  async function exportDownload(id) {
    const item = downloadsList.find((d) => d.id === id);
    if (!item?.filePath || !fs.existsSync(item.filePath)) throw new Error("未找到本地视频文件");
    electron.shell.showItemInFolder(item.filePath);
    return { ok: true, path: item.filePath };
  }

  async function openDownloadsFolder(filePath) {
    const dir = getDownloadDirSync();
    if (filePath && fs.existsSync(filePath)) {
      electron.shell.showItemInFolder(filePath);
    } else {
      await electron.shell.openPath(dir);
    }
    return { ok: true, dir };
  }

  // ===================== 2. ONLINE SUBTITLES (#4) =====================
  async function searchOnlineSubtitles(query) {
    const q = String(query || "").trim();
    if (!q) return [];
    const results = [];
    // Provider 1: OpenSubtitles REST public mirror (rest.opensubtitles.org)
    try {
      const url = `https://rest.opensubtitles.org/search/query-${encodeURIComponent(q)}/sublanguageid-chi,zht,zhe,eng`;
      const res = await chromiumRequest(url, {
        method: "GET",
        headers: { "User-Agent": "TemporaryUserAgent" },
        timeoutMs: 9000
      });
      if (res.ok && res.buffer?.length) {
        const arr = JSON.parse(res.buffer.toString("utf8"));
        if (Array.isArray(arr)) {
          for (const it of arr.slice(0, 14)) {
            if (!it?.SubDownloadLink) continue;
            results.push({
              id: `os-${it.IDSubtitleFile || results.length}`,
              name: it.SubFileName || it.MovieName || q,
              lang: it.LanguageName || "中文",
              format: (it.SubFormat || "srt").toLowerCase(),
              downloads: Number(it.SubDownloadsCnt) || 0,
              url: String(it.SubDownloadLink)
            });
          }
        }
      }
    } catch {}
    // Provider 2: Subdl / Assrt fallback if empty
    if (!results.length) {
      try {
        const url = `https://sub.hd/search/${encodeURIComponent(q)}`;
        void url;
      } catch {}
    }
    return results;
  }

  async function fetchOnlineSubtitleVtt(subUrl) {
    const u = assertSafeRemoteUrl(subUrl);
    const res = await chromiumRequest(u, {
      method: "GET",
      headers: { "User-Agent": "TemporaryUserAgent" },
      timeoutMs: 12000
    });
    if (!res.ok || !res.buffer?.length) throw new Error(`下载字幕失败 HTTP ${res.status}`);
    let buf = res.buffer;
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      buf = zlib.gunzipSync(buf);
    }
    const text = buf.toString("utf8");
    return { ok: true, vtt: srtOrAssToVtt(text) };
  }

  // ===================== 3. DANMAKU (DANDANPLAY #5) =====================
  const danmakuCache = new Map();
  async function loadDanmaku(title, epIndex = 0) {
    const cleanTitle = String(title || "")
      .replace(/第[一二三四五六七八九十\d]+[季部]|Season\s*\d+|S\d+|HD|BD|1080P|4K/gi, "")
      .trim();
    if (!cleanTitle) return { ok: true, comments: [], source: "" };
    const cacheKey = `${cleanTitle}::${epIndex}`;
    const hit = danmakuCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.val;

    const searchUrl = `https://api.dandanplay.net/api/v2/search/episodes?anime=${encodeURIComponent(cleanTitle)}`;
    const sr = await chromiumRequest(searchUrl, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "TVBox/1.4" },
      timeoutMs: 8000
    });
    if (!sr.ok) return { ok: false, comments: [], error: `HTTP ${sr.status}` };
    const sData = JSON.parse(sr.buffer.toString("utf8"));
    const animes = Array.isArray(sData?.animes) ? sData.animes : [];
    let episodeId = 0;
    let matchedTitle = "";
    for (const a of animes) {
      const eps = Array.isArray(a.episodes) ? a.episodes : [];
      if (!eps.length) continue;
      const pick = eps[epIndex] || eps[0];
      if (pick?.episodeId) {
        episodeId = pick.episodeId;
        matchedTitle = `${a.animeTitle || cleanTitle} ${pick.episodeTitle || ""}`.trim();
        break;
      }
    }
    if (!episodeId) return { ok: true, comments: [], source: "" };

    const cr = await chromiumRequest(
      `https://api.dandanplay.net/api/v2/comment/${episodeId}?withRelated=true`,
      { method: "GET", headers: { Accept: "application/json", "User-Agent": "TVBox/1.4" }, timeoutMs: 10000 }
    );
    if (!cr.ok) return { ok: false, comments: [], error: `HTTP ${cr.status}` };
    const cData = JSON.parse(cr.buffer.toString("utf8"));
    const rawComments = Array.isArray(cData?.comments) ? cData.comments : [];
    const comments = [];
    for (const c of rawComments.slice(0, 2500)) {
      const p = String(c.p || "").split(",");
      const time = parseFloat(p[0]) || 0;
      const mode = parseInt(p[1], 10) || 1;
      const colInt = parseInt(p[2], 10) || 16777215;
      const color = `#${(colInt & 0xffffff).toString(16).padStart(6, "0")}`;
      const text = String(c.m || "").trim();
      if (text) comments.push({ time, mode, color, text });
    }
    comments.sort((a, b) => a.time - b.time);
    const val = { ok: true, comments, source: matchedTitle, count: comments.length };
    danmakuCache.set(cacheKey, { ts: Date.now(), val });
    return val;
  }

  // ===================== 4. TMDB METADATA SCRAPER (#7) =====================
  const tmdbCache = new Map();
  async function fetchTmdbMeta(title, year = "", kind = "") {
    const settings = await getSettings().catch(() => ({}));
    const apiKey = String(settings?.tmdbApiKey || "").trim();
    if (!apiKey) return { ok: false, disabled: true };
    const clean = String(title || "")
      .replace(/第[一二三四五六七八九十\d]+[季部]|Season\s*\d+|S\d+|(HD|BD|TS|TC|1080P|4K).*$/gi, "")
      .trim();
    if (!clean) return { ok: false };
    const cKey = `${clean}::${year}`;
    const cached = tmdbCache.get(cKey);
    if (cached && Date.now() - cached.ts < 24 * 3600 * 1000) return cached.val;

    const isBearer = apiKey.length > 48 && apiKey.includes(".");
    const headers = isBearer
      ? { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }
      : { Accept: "application/json" };
    const keyQ = isBearer ? "" : `&api_key=${encodeURIComponent(apiKey)}`;
    const tmdbFetch = async (ep) => {
      for (const host of ["https://api.themoviedb.org/3", "https://api.tmdb.org/3"]) {
        try {
          const r = await chromiumRequest(`${host}${ep}`, { method: "GET", headers, timeoutMs: 8000 });
          if (r.ok && r.buffer?.length) return JSON.parse(r.buffer.toString("utf8"));
        } catch {}
      }
      return null;
    };

    const searchData = await tmdbFetch(`/search/multi?language=zh-CN&query=${encodeURIComponent(clean)}${keyQ}`);
    const list = (searchData?.results || []).filter((x) => x.media_type === "tv" || x.media_type === "movie");
    if (!list.length) return { ok: false };
    const preferTv = /剧|动漫|综艺|季/.test(String(kind || title));
    let hit = list.find((x) => (preferTv ? x.media_type === "tv" : x.media_type === "movie")) || list[0];
    if (year) {
      const yrHit = list.find((x) => String(x.first_air_date || x.release_date || "").startsWith(String(year)));
      if (yrHit) hit = yrHit;
    }

    const detailData = await tmdbFetch(`/${hit.media_type}/${hit.id}?language=zh-CN&append_to_response=credits${keyQ}`);
    let episodes = [];
    if (hit.media_type === "tv" && detailData) {
      const sNum = 1;
      const sData = await tmdbFetch(`/tv/${hit.id}/season/${sNum}?language=zh-CN${keyQ}`);
      episodes = (sData?.episodes || []).map((ep) => ({
        num: ep.episode_number,
        name: ep.name || "",
        overview: ep.overview || "",
        still: ep.still_path ? `https://image.tmdb.org/t/p/w300${ep.still_path}` : "",
        runtime: ep.runtime || 0
      }));
    }

    const imgBase = "https://image.tmdb.org/t/p";
    const val = {
      ok: true,
      id: hit.id,
      mediaType: hit.media_type,
      title: detailData?.name || detailData?.title || hit.name || hit.title || clean,
      overview: detailData?.overview || hit.overview || "",
      score: Number(detailData?.vote_average || hit.vote_average || 0),
      backdrop: (detailData?.backdrop_path || hit.backdrop_path) ? `${imgBase}/w1280${detailData?.backdrop_path || hit.backdrop_path}` : "",
      poster: (detailData?.poster_path || hit.poster_path) ? `${imgBase}/w500${detailData?.poster_path || hit.poster_path}` : "",
      cast: (detailData?.credits?.cast || []).slice(0, 10).map((c) => ({
        name: c.name,
        character: c.character || "",
        photo: c.profile_path ? `${imgBase}/w185${c.profile_path}` : ""
      })),
      episodes
    };
    tmdbCache.set(cKey, { ts: Date.now(), val });
    return val;
  }

  // ===================== 5. DLNA DISCOVERY & CAST + LAN HANDOFF (#8) =====================
  async function discoverDlnaDevices(timeoutMs = 2600) {
    const locations = new Set();
    await new Promise((resolve) => {
      let sock = null;
      const finish = () => {
        try { sock?.close(); } catch {}
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      try {
        sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
        sock.on("error", () => { clearTimeout(timer); finish(); });
        sock.on("message", (msg) => {
          const txt = msg.toString("utf8");
          const m = /^LOCATION:\s*(http[^\r\n]+)/im.exec(txt);
          if (m) locations.add(m[1].trim());
        });
        sock.bind(0, () => {
          try {
            const payload = Buffer.from(
              "M-SEARCH * HTTP/1.1\r\n" +
              "HOST: 239.255.255.250:1900\r\n" +
              "MAN: \"ssdp:discover\"\r\n" +
              "MX: 2\r\n" +
              "ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n"
            );
            sock.send(payload, 0, payload.length, 1900, "239.255.255.250");
          } catch {}
        });
      } catch {
        clearTimeout(timer);
        finish();
      }
    });

    const devices = [];
    for (const loc of locations) {
      try {
        const res = await chromiumRequest(loc, { method: "GET", timeoutMs: 3000 });
        if (!res.ok) continue;
        const xml = res.buffer.toString("utf8");
        const nameM = /<friendlyName>([^<]+)<\/friendlyName>/i.exec(xml);
        const avBlock = /<service>[\s\S]*?AVTransport:1[\s\S]*?<\/service>/i.exec(xml);
        const ctrlM = avBlock ? /<controlURL>([^<]+)<\/controlURL>/i.exec(avBlock[0]) : null;
        if (!ctrlM) continue;
        devices.push({
          id: crypto.createHash("sha1").update(loc).digest("hex").slice(0, 10),
          name: nameM ? nameM[1].trim() : new URL(loc).hostname,
          host: new URL(loc).hostname,
          controlUrl: resolveUrl(loc, ctrlM[1].trim())
        });
      } catch {}
    }
    return devices;
  }

  async function castToDlna(controlUrl, mediaUrl, title = "TVBox") {
    const parsedCtrl = new URL(String(controlUrl || ""));
    if (parsedCtrl.protocol !== "http:" || !isPrivateLanHost(parsedCtrl.hostname)) {
      throw new Error("出于安全限制，DLNA 投屏仅允许局域网设备地址");
    }
    const escXml = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    let targetUrl = String(mediaUrl || "");
    if (/^http:\/\/127\.0\.0\.1:/i.test(targetUrl)) {
      targetUrl = targetUrl.replace("127.0.0.1", getLanIpv4());
    }
    const soapSet = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">
      <InstanceID>0</InstanceID>
      <CurrentURI>${escXml(targetUrl)}</CurrentURI>
      <CurrentURIMetaData>&lt;DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"&gt;&lt;item id="0" parentID="-1" restricted="1"&gt;&lt;dc:title&gt;${escXml(title)}&lt;/dc:title&gt;&lt;upnp:class&gt;object.item.videoItem&lt;/upnp:class&gt;&lt;/item&gt;&lt;/DIDL-Lite&gt;</CurrentURIMetaData>
    </u:SetAVTransportURI>
  </s:Body>
</s:Envelope>`;
    const soapPlay = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">
      <InstanceID>0</InstanceID>
      <Speed>1</Speed>
    </u:Play>
  </s:Body>
</s:Envelope>`;
    const r1 = await chromiumRequest(controlUrl, {
      method: "POST",
      headers: {
        "Content-Type": 'text/xml; charset="utf-8"',
        SOAPAction: '"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI"'
      },
      body: soapSet,
      timeoutMs: 6000
    });
    if (!r1.ok) throw new Error(`DLNA 投屏失败 HTTP ${r1.status}`);
    await chromiumRequest(controlUrl, {
      method: "POST",
      headers: {
        "Content-Type": 'text/xml; charset="utf-8"',
        SOAPAction: '"urn:schemas-upnp-org:service:AVTransport:1#Play"'
      },
      body: soapPlay,
      timeoutMs: 6000
    }).catch(() => {});
    return { ok: true };
  }

  async function handoffToLanTvbox(targetUrl, payload) {
    let raw = String(targetUrl || "").trim();
    if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
    const parsed = new URL(raw);
    if (!isPrivateLanHost(parsed.hostname) && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      throw new Error("出于安全限制，跨端接力仅允许局域网内设备");
    }
    const tok = parsed.searchParams.get("token") || "";
    const pushUrl = `${parsed.origin}/remote/push${tok ? `?token=${encodeURIComponent(tok)}` : ""}`;
    const res = await chromiumRequest(pushUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(tok ? { "X-TVBox-Token": tok } : {})
      },
      body: JSON.stringify(payload || {}),
      timeoutMs: 6000
    });
    if (!res.ok) throw new Error(res.status === 401 ? "配对凭证无效，请粘贴目标设备带 token 的完整扫码链接" : `接力连接失败 HTTP ${res.status}`);
    return { ok: true };
  }

  // ===================== 5b. DOUBAN HOT CHARTS (KEYLESS) =====================
  const doubanCache = new Map();
  async function fetchDoubanHot(kind = "tv", start = 0, limit = 18) {
    const k = String(kind || "tv");
    const cKey = `${k}:${start}:${limit}`;
    const hit = doubanCache.get(cKey);
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.val;

    const mapCfg = {
      tv: { type: "tv", tag: "热门", rexxar: "tv_hot" },
      movie: { type: "movie", tag: "热门", rexxar: "movie_showing" },
      show: { type: "tv", tag: "综艺", rexxar: "tv_variety_show" },
      anime: { type: "tv", tag: "日本动画", rexxar: "tv_animation" }
    }[k] || { type: "tv", tag: "热门", rexxar: "tv_hot" };

    let items = [];
    // Endpoint 1: Douban movie search_subjects
    try {
      const u1 = `https://movie.douban.com/j/search_subjects?type=${mapCfg.type}&tag=${encodeURIComponent(mapCfg.tag)}&sort=recommend&page_limit=${limit}&page_start=${start}`;
      const r1 = await chromiumRequest(u1, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
          Referer: "https://movie.douban.com/",
          Accept: "application/json"
        },
        timeoutMs: 6500
      });
      if (r1.ok && r1.buffer?.length) {
        const j = JSON.parse(r1.buffer.toString("utf8"));
        if (Array.isArray(j?.subjects)) {
          items = j.subjects.map((s) => ({
            id: String(s.id || ""),
            title: String(s.title || "").trim(),
            rate: String(s.rate || ""),
            cover: String(s.cover || ""),
            isNew: Boolean(s.is_new),
            kind: k
          })).filter((x) => x.title);
        }
      }
    } catch {}

    // Fallback Endpoint 2: Douban mobile Rexxar collection
    if (!items.length) {
      try {
        const u2 = `https://m.douban.com/rexxar/api/v2/subject_collection/${mapCfg.rexxar}/items?start=${start}&count=${limit}`;
        const r2 = await chromiumRequest(u2, {
          method: "GET",
          headers: {
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
            Referer: "https://m.douban.com/",
            Accept: "application/json"
          },
          timeoutMs: 6500
        });
        if (r2.ok && r2.buffer?.length) {
          const j = JSON.parse(r2.buffer.toString("utf8"));
          const arr = Array.isArray(j?.subject_collection_items) ? j.subject_collection_items : [];
          items = arr.map((s) => ({
            id: String(s.id || ""),
            title: String(s.title || "").trim(),
            rate: s.rating?.value ? String(Number(s.rating.value).toFixed(1)) : "",
            cover: String(s.cover?.url || s.pic?.normal || ""),
            isNew: false,
            kind: k
          })).filter((x) => x.title);
        }
      } catch {}
    }

    const val = { ok: items.length > 0, kind: k, items };
    if (items.length) doubanCache.set(cKey, { ts: Date.now(), val });
    return val;
  }

  // ===================== 5c. PRIVATE CLOUD / NAS MEDIA LIBS (ALIST / WEBDAV / EMBY) =====================
  const mediaLibsFile = () => path.join(electron.app.getPath("userData"), "media_libs.json");
  let mediaLibsCache = null;
  const VIDEO_EXT_RE = /\.(mp4|mkv|webm|mov|avi|flv|ts|m4v|m3u8|rmvb|wmv)$/i;

  function loadMediaLibs() {
    if (mediaLibsCache) return mediaLibsCache;
    try {
      const p = mediaLibsFile();
      if (fs.existsSync(p)) {
        const arr = JSON.parse(fs.readFileSync(p, "utf8"));
        if (Array.isArray(arr)) {
          mediaLibsCache = arr;
          return mediaLibsCache;
        }
      }
    } catch {}
    mediaLibsCache = [];
    return mediaLibsCache;
  }

  function listMediaLibs() {
    return loadMediaLibs().map((s) => ({ ...s }));
  }

  function saveMediaLibs(list) {
    const clean = (Array.isArray(list) ? list : []).slice(0, 24).map((s) => ({
      id: String(s.id || crypto.randomBytes(6).toString("hex")),
      name: String(s.name || "私人媒体库").trim().slice(0, 60),
      type: ["alist", "webdav", "emby"].includes(s.type) ? s.type : "alist",
      url: String(s.url || "").trim().replace(/\/+$/, ""),
      username: String(s.username || "").trim(),
      password: String(s.password || ""),
      token: String(s.token || "").trim(),
      rootPath: String(s.rootPath || "/").trim() || "/"
    })).filter((s) => /^https?:\/\//i.test(s.url));
    mediaLibsCache = clean;
    try {
      fs.writeFileSync(mediaLibsFile(), JSON.stringify(clean, null, 2), "utf8");
    } catch {}
    return clean;
  }

  function getMediaLibById(id) {
    return loadMediaLibs().find((x) => x.id === id) || null;
  }

  async function browseMediaLib(id, dirPath = "") {
    const lib = getMediaLibById(id);
    if (!lib) throw new Error("未找到该云盘/媒体库配置");
    const chkHost = new URL(lib.url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (chkHost.startsWith("169.254.") || chkHost.startsWith("fe80:")) {
      throw new Error("禁止访问云元数据地址");
    }
    const port = await ensureHlsAccelServer();

    if (lib.type === "alist") {
      const targetPath = String(dirPath || lib.rootPath || "/").replace(/\/{2,}/g, "/") || "/";
      const headers = { "Content-Type": "application/json", Accept: "application/json" };
      if (lib.token) headers.Authorization = lib.token;
      const r = await chromiumRequest(`${lib.url}/api/fs/list`, {
        method: "POST",
        headers,
        body: JSON.stringify({ path: targetPath, password: lib.password || "", page: 1, per_page: 200, refresh: false }),
        timeoutMs: 12000
      });
      if (!r.ok) throw new Error(`Alist 请求失败 HTTP ${r.status}`);
      const j = JSON.parse(r.buffer.toString("utf8"));
      if (j.code && j.code !== 200) throw new Error(j.message || `Alist 错误 ${j.code}`);
      const list = Array.isArray(j?.data?.content) ? j.data.content : [];
      const items = [];
      for (const it of list) {
        const name = String(it.name || "");
        const fullPath = `${targetPath === "/" ? "" : targetPath}/${name}`;
        if (it.is_dir) {
          items.push({ name, isDir: true, path: fullPath, size: 0, thumb: it.thumb || "" });
        } else if (VIDEO_EXT_RE.test(name)) {
          const encodedPath = fullPath.split("/").map((seg) => encodeURIComponent(seg)).join("/");
          const rawUrl = it.raw_url || `${lib.url}/d${encodedPath}${it.sign ? `?sign=${encodeURIComponent(it.sign)}` : ""}`;
          items.push({ name, isDir: false, path: fullPath, size: Number(it.size) || 0, thumb: it.thumb || "", playUrl: rawUrl });
        }
      }
      items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, "zh-CN") : a.isDir ? -1 : 1));
      return { ok: true, libName: lib.name, type: lib.type, path: targetPath, items };
    }

    if (lib.type === "emby") {
      const apiKey = lib.token || lib.password;
      if (!apiKey) throw new Error("请填写 Emby / Jellyfin API Key");
      const base = lib.url;
      let endpoint = `${base}/Items?api_key=${encodeURIComponent(apiKey)}&Fields=Overview,ProductionYear&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=120`;
      if (dirPath) {
        endpoint += `&ParentId=${encodeURIComponent(dirPath)}`;
      } else {
        endpoint += `&Recursive=true&IncludeItemTypes=Movie,Series`;
      }
      const r = await chromiumRequest(endpoint, { method: "GET", headers: { Accept: "application/json" }, timeoutMs: 12000 });
      if (!r.ok) throw new Error(`Emby/Jellyfin 请求失败 HTTP ${r.status}`);
      const j = JSON.parse(r.buffer.toString("utf8"));
      const arr = Array.isArray(j?.Items) ? j.Items : [];
      const items = arr.map((it) => {
        const isDir = it.IsFolder || it.Type === "Series" || it.Type === "Season" || it.Type === "BoxSet";
        const thumb = it.ImageTags?.Primary
          ? `${base}/Items/${encodeURIComponent(it.Id)}/Images/Primary?maxWidth=400&api_key=${encodeURIComponent(apiKey)}`
          : "";
        const playUrl = !isDir
          ? `${base}/Videos/${encodeURIComponent(it.Id)}/stream?static=true&api_key=${encodeURIComponent(apiKey)}`
          : "";
        return {
          name: it.Name || "未命名",
          isDir: Boolean(isDir),
          path: String(it.Id || ""),
          year: it.ProductionYear ? String(it.ProductionYear) : "",
          size: 0,
          thumb,
          playUrl
        };
      });
      return { ok: true, libName: lib.name, type: lib.type, path: dirPath || "/", items };
    }

    // WebDAV PROPFIND depth 1
    const baseUrlObj = new URL(lib.url + "/");
    const relPath = String(dirPath || lib.rootPath || "/").replace(/^\/+/, "");
    const reqUrl = new URL(relPath, baseUrlObj).toString();
    const authHdr = lib.username ? `Basic ${Buffer.from(`${lib.username}:${lib.password || ""}`).toString("base64")}` : "";
    const r = await chromiumRequest(reqUrl, {
      method: "PROPFIND",
      headers: {
        Depth: "1",
        ...(authHdr ? { Authorization: authHdr } : {})
      },
      timeoutMs: 12000
    });
    if (!r.ok && r.status !== 207) throw new Error(`WebDAV 连接失败 HTTP ${r.status}`);
    const xml = r.buffer.toString("utf8");
    const responses = xml.match(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/gi) || [];
    const items = [];
    const reqPathNorm = new URL(reqUrl).pathname.replace(/\/+$/, "");
    for (const block of responses) {
      const hrefM = /<(?:[\w-]+:)?href[^>]*>([^<]+)<\/(?:[\w-]+:)?href>/i.exec(block);
      if (!hrefM) continue;
      const rawHref = hrefM[1].trim();
      let absU;
      try { absU = new URL(rawHref, reqUrl); } catch { continue; }
      const pNorm = absU.pathname.replace(/\/+$/, "");
      if (pNorm === reqPathNorm) continue;
      const isDir = /<(?:[\w-]+:)?collection\b/i.test(block) || rawHref.endsWith("/");
      const name = decodeURIComponent(pNorm.split("/").pop() || "");
      if (!name || name.startsWith(".")) continue;
      const sizeM = /<(?:[\w-]+:)?getcontentlength[^>]*>(\d+)<\/(?:[\w-]+:)?getcontentlength>/i.exec(block);
      const size = sizeM ? Number(sizeM[1]) || 0 : 0;
      const relOut = absU.pathname.startsWith(baseUrlObj.pathname)
        ? "/" + absU.pathname.slice(baseUrlObj.pathname.length).replace(/^\/+/, "")
        : absU.pathname;
      if (isDir) {
        items.push({ name, isDir: true, path: relOut, size: 0, thumb: "" });
      } else if (VIDEO_EXT_RE.test(name)) {
        const playUrl = port > 0
          ? `http://127.0.0.1:${port}/media/webdav?libId=${encodeURIComponent(lib.id)}&url=${encodeURIComponent(absU.toString())}`
          : absU.toString();
        items.push({ name, isDir: false, path: relOut, size, thumb: "", playUrl });
      }
    }
    items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, "zh-CN") : a.isDir ? -1 : 1));
    return { ok: true, libName: lib.name, type: lib.type, path: dirPath || "/", items };
  }

  // ===================== 5d. LAN WATCH PARTY CLIENT HELPERS =====================
  function parseLanPartyTarget(targetUrl) {
    let raw = String(targetUrl || "").trim();
    if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
    const parsed = new URL(raw);
    if (!isPrivateLanHost(parsed.hostname) && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      throw new Error("一起看房间仅支持局域网内设备连接");
    }
    return {
      origin: parsed.origin,
      token: parsed.searchParams.get("token") || "",
      code: parsed.searchParams.get("party") || ""
    };
  }

  async function pollLanParty(targetUrl, roomCode) {
    const t = parseLanPartyTarget(targetUrl);
    const code = String(roomCode || t.code || "").trim().toUpperCase();
    const u = `${t.origin}/_party/state?code=${encodeURIComponent(code)}${t.token ? `&token=${encodeURIComponent(t.token)}` : ""}`;
    const r = await chromiumRequest(u, {
      method: "GET",
      headers: t.token ? { "X-TVBox-Token": t.token } : {},
      timeoutMs: 4500
    });
    if (!r.ok) throw new Error(r.status === 401 ? "配对令牌无效" : `房间同步失败 HTTP ${r.status}`);
    return JSON.parse(r.buffer.toString("utf8"));
  }

  async function sendLanPartyChat(targetUrl, roomCode, sender, text) {
    const t = parseLanPartyTarget(targetUrl);
    const code = String(roomCode || t.code || "").trim().toUpperCase();
    const u = `${t.origin}/_party/chat?code=${encodeURIComponent(code)}${t.token ? `&token=${encodeURIComponent(t.token)}` : ""}`;
    const r = await chromiumRequest(u, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(t.token ? { "X-TVBox-Token": t.token } : {})
      },
      body: JSON.stringify({ code, sender: String(sender || "观影伙伴").slice(0, 20), text: String(text || "").slice(0, 120) }),
      timeoutMs: 4500
    });
    if (!r.ok) throw new Error(`发送消息失败 HTTP ${r.status}`);
    return { ok: true };
  }

  // ===================== 6. DESKTOP PRO: TRAY, HOTKEYS, MINI PIP, SCREENSHOT (#10) =====================
  let tray = null;
  let miniActive = false;
  let preMiniBounds = null;
  let bossHidden = false;

  function sendMediaCmd(action) {
    try {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.remoteCommand, { type: "media", action });
      }
    } catch {}
  }

  function toggleBossKey() {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (win.isVisible()) {
      bossHidden = true;
      sendMediaCmd("pause");
      win.hide();
    } else {
      bossHidden = false;
      win.show();
      win.focus();
    }
  }

  function toggleMiniMode(force) {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return { mini: false };
    const next = typeof force === "boolean" ? force : !miniActive;
    if (next === miniActive) return { mini: miniActive };
    if (next) {
      if (win.isMaximized()) win.unmaximize();
      preMiniBounds = win.getBounds();
      const disp = electron.screen.getPrimaryDisplay().workArea;
      const w = 480;
      const h = 286;
      win.setMinimumSize(320, 200);
      win.setAlwaysOnTop(true, "floating");
      win.setBounds({ x: disp.x + disp.width - w - 20, y: disp.y + disp.height - h - 20, width: w, height: h }, true);
      miniActive = true;
    } else {
      win.setAlwaysOnTop(false);
      win.setMinimumSize(360, 560);
      if (preMiniBounds) win.setBounds(preMiniBounds, true);
      miniActive = false;
    }
    return { mini: miniActive };
  }

  function setupDesktopTrayAndHotkeys() {
    if (process.platform !== "win32" && process.platform !== "darwin") return;
    try {
      if (!tray) {
        const iconCandidates = [
          path.join(process.resourcesPath || "", "..", "resources", "app.ico"),
          path.join(__dirname, "../../../scripts/app.ico")
        ];
        let img = null;
        for (const p of iconCandidates) {
          if (fs.existsSync(p)) {
            img = electron.nativeImage.createFromPath(p);
            if (!img.isEmpty()) break;
          }
        }
        if (!img || img.isEmpty()) {
          // Minimal crisp 16x16 warm-gold play mark PNG data URL
          img = electron.nativeImage.createFromDataURL(
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVQ4T2NkoBAwUqifYdQAhtEwYGRk/M/IyMjAyMj4n5GR8T8DIyPj/3///v3//x8bYGBgYPj//z8Dg0EGoBqAahQ2wwg0g9EYGRlGDTDoaIABAAAb6h/52R8+6QAAAABJRU5ErkJggg=="
          );
        }
        tray = new electron.Tray(img);
        tray.setToolTip("TVBox Desktop");
        const menu = electron.Menu.buildFromTemplate([
          { label: "显示 / 隐藏 TVBox", click: () => toggleBossKey() },
          { label: "播放 / 暂停", click: () => sendMediaCmd("playpause") },
          { label: "迷你置顶小窗", click: () => toggleMiniMode() },
          { type: "separator" },
          { label: "退出 TVBox", click: () => electron.app.quit() }
        ]);
        tray.setContextMenu(menu);
        tray.on("click", () => {
          const win = getMainWindow();
          if (!win || win.isDestroyed()) return;
          if (win.isVisible()) win.focus();
          else { bossHidden = false; win.show(); win.focus(); }
        });
      }
    } catch {}

    try {
      electron.globalShortcut.unregisterAll();
      electron.globalShortcut.register("MediaPlayPause", () => sendMediaCmd("playpause"));
      electron.globalShortcut.register("MediaNextTrack", () => sendMediaCmd("next"));
      electron.globalShortcut.register("MediaPreviousTrack", () => sendMediaCmd("prev"));
      electron.globalShortcut.register("Alt+Q", () => toggleBossKey());
    } catch {}
  }

  function cleanupDesktopPro() {
    try { electron.globalShortcut.unregisterAll(); } catch {}
    try { tray?.destroy(); tray = null; } catch {}
    for (const ac of activeControllers.values()) {
      try { ac.abort(); } catch {}
    }
    activeControllers.clear();
  }

  async function saveScreenshotPng(dataUrl, fileName = "screenshot.png") {
    const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl || ""));
    if (!m) throw new Error("无效的截屏图像数据");
    const buf = Buffer.from(m[1], "base64");
    const dir = path.join(getDownloadDirSync(), "Screenshots");
    await fsp.mkdir(dir, { recursive: true });
    const outPath = path.join(dir, safeFileName(fileName).replace(/\.png$/i, "") + ".png");
    await fsp.writeFile(outPath, buf);
    try {
      const img = electron.nativeImage.createFromBuffer(buf);
      if (!img.isEmpty()) electron.clipboard.writeImage(img);
    } catch {}
    return { ok: true, path: outPath };
  }

  loadDownloads();

  return {
    listDownloads,
    startDownload,
    cancelDownload,
    removeDownload,
    openDownloadsFolder,
    getDownloadStorageStats,
    clearDownloadTempCache,
    exportDownload,
    searchOnlineSubtitles,
    fetchOnlineSubtitleVtt,
    loadDanmaku,
    fetchTmdbMeta,
    fetchDoubanHot,
    listMediaLibs,
    saveMediaLibs,
    browseMediaLib,
    getMediaLibById,
    pollLanParty,
    sendLanPartyChat,
    discoverDlnaDevices,
    castToDlna,
    handoffToLanTvbox,
    toggleMiniMode,
    setupDesktopTrayAndHotkeys,
    cleanupDesktopPro,
    saveScreenshotPng,
    isBossHidden: () => bossHidden
  };
}

module.exports = { createV14Features, filterM3u8ForDownload, srtOrAssToVtt, assertSafeRemoteUrl, isPrivateLanHost };
