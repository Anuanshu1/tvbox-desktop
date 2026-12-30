import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAIN_JS = path.join(ROOT, 'asar_build', 'out', 'main', 'index.js');
const RENDERER_DIR = path.join(ROOT, 'asar_build', 'out', 'renderer');
const OUT_WEB = path.join(ROOT, 'android_app', 'assets', 'web');
const TOOLS_DIR = path.join(ROOT, 'android_tools');
const APP_PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'asar_build', 'package.json'), 'utf8'));
const BUILD_INFO = (() => {
  const p = path.join(ROOT, 'asar_build', 'out', 'build-info.json');
  try {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return { version: APP_PKG.version || '1.1.0', buildId: '', buildTime: '' };
})();

const lines = fs.readFileSync(MAIN_JS, 'utf8').split(/\r?\n/);
const slice = (start1, end1) => lines.slice(start1 - 1, end1).join('\n');

const prelude = `
import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
const cheerio__namespace = cheerio;

const node_crypto = {
  randomUUID() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
};
const node_path = {
  join: (...parts) => parts.filter(Boolean).join('/').replace(/\\/+/g, '/')
};

const memory = new Map();
let storesPreloaded = false;
async function preloadStores() {
  if (storesPreloaded) return;
  try {
    const r = await fetch('/_native/store-all');
    if (r.ok) {
      const all = await r.json();
      for (const [k, v] of Object.entries(all || {})) {
        memory.set(k, v);
      }
    }
  } catch {}
  storesPreloaded = true;
}
async function readStore(name, fallback) {
  await preloadStores();
  if (memory.has(name)) return memory.get(name);
  try {
    const r = await fetch('/_native/store?name=' + encodeURIComponent(name));
    if (r.ok) {
      const text = await r.text();
      if (text) {
        const data = JSON.parse(text);
        memory.set(name, data);
        return data;
      }
    }
  } catch {}
  memory.set(name, fallback);
  return fallback;
}
function writeStore(name, data) {
  memory.set(name, data);
  void fetch('/_native/store?name=' + encodeURIComponent(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }).catch(() => {});
}
async function flushStore() {}

async function ensureReachableProxy() {
  return {
    configuredMode: 'system',
    customUrl: '',
    effectiveMode: 'android',
    systemChain: [],
    systemTargets: [],
    systemReachable: false,
    physicalIp: null,
    detail: 'Android 客户端：自动跟随系统与代理网络'
  };
}
async function getProxyStatus() {
  return {
    mode: 'system',
    url: '',
    effectiveMode: 'android',
    systemDetected: [],
    systemReachable: false,
    physicalIp: null,
    detail: 'Android 客户端：自动跟随系统与代理网络'
  };
}

const nativeFetchPending = new Map();
let nativeFetchSeq = 0;
function makeAbortError(msg = '请求超时或已取消') {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}
globalThis.__tvboxNativeFetchDone = function (reqId, jsonStr) {
  const entry = nativeFetchPending.get(reqId);
  if (!entry) return;
  nativeFetchPending.delete(reqId);
  clearTimeout(entry.timer);
  try {
    entry.resolve(JSON.parse(jsonStr));
  } catch (e) {
    entry.reject(e);
  }
};

function callNativeFetchBridge(payloadJson, signal, timeoutMs) {
  return new Promise((resolve, reject) => {
    const reqId = 'f_' + (++nativeFetchSeq) + '_' + Date.now();
    const onAbort = () => {
      if (nativeFetchPending.has(reqId)) {
        nativeFetchPending.delete(reqId);
        clearTimeout(timer);
        reject(makeAbortError('请求超时或已取消'));
      }
    };
    const timer = setTimeout(() => {
      if (nativeFetchPending.has(reqId)) {
        nativeFetchPending.delete(reqId);
        signal?.removeEventListener?.('abort', onAbort);
        reject(makeAbortError('请求超时或已取消'));
      }
    }, timeoutMs + 4000);
    signal?.addEventListener?.('abort', onAbort, { once: true });
    nativeFetchPending.set(reqId, {
      timer,
      resolve: (val) => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve(val);
      },
      reject: (err) => {
        signal?.removeEventListener?.('abort', onAbort);
        reject(err);
      }
    });
    try {
      globalThis.AndroidHost.fetchNativeAsync(reqId, payloadJson);
    } catch (e) {
      nativeFetchPending.delete(reqId);
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      reject(e);
    }
  });
}

async function chromiumRequestOnce(url, options = {}) {
  const method = (options.method ?? 'GET').toUpperCase();
  const timeoutMs = options.timeoutMs ?? 20000;
  const headers = { ...(options.headers || {}) };
  if (typeof headersFor === 'function') {
    const extra = headersFor(url);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        if (!(k in headers) && !(k.toLowerCase() in headers)) headers[k] = v;
      }
    }
  }
  if (options.signal?.aborted) {
    throw makeAbortError('请求超时或已取消');
  }
  const reqBody = JSON.stringify({
    url,
    method,
    headers,
    body: options.body ?? null,
    timeoutMs
  });
  let payload;
  if (globalThis.AndroidHost && typeof globalThis.AndroidHost.fetchNativeAsync === 'function') {
    payload = await callNativeFetchBridge(reqBody, options.signal, timeoutMs);
  } else {
    const ac = new AbortController();
    const onParentAbort = () => ac.abort();
    options.signal?.addEventListener?.('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), timeoutMs + 4000);
    try {
      const resp = await fetch('/_native/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: reqBody
      });
      if (!resp.ok) {
        const msg = await resp.text().catch(() => '');
        throw new Error(msg || ('HTTP ' + resp.status));
      }
      payload = await resp.json();
    } catch (err) {
      if (err?.name === 'AbortError' || options.signal?.aborted) {
        throw makeAbortError('请求超时或已取消');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener?.('abort', onParentAbort);
    }
  }
  if (payload?.error) throw new Error(payload.error);
  const buffer = payload?.bodyBase64 ? Buffer.from(payload.bodyBase64, 'base64') : Buffer.alloc(0);
  return {
    ok: Boolean(payload?.ok),
    status: Number(payload?.status || 0),
    statusText: String(payload?.statusText || ''),
    finalUrl: String(payload?.finalUrl || url),
    headers: payload?.headers || {},
    setCookies: [],
    buffer
  };
}
async function chromiumRequest(url, options = {}) {
  return chromiumRequestOnce(url, options);
}
`;

// Extract pure business logic slices from main/index.js using dynamic markers
const idxOf = (needle, after = 0) => {
  const i = lines.findIndex((l, n) => n >= after && l.includes(needle));
  if (i < 0) throw new Error('Missing marker in main/index.js: ' + needle);
  return i + 1;
};
const s1Start = idxOf('const PLACEHOLDERS = [');
const s1End = idxOf('const MAX_REDIRECTS = 10;') - 1;
const slice1 = slice(s1Start, s1End > s1Start ? s1End : 164);
const s2Start = idxOf('async function request(url,');
const s2End = idxOf('const memory =') - 1;
const slice2 = slice(s2Start, s2End > s2Start ? s2End : 515);
const s3Start = idxOf('const NAME$2 = "settings";');
const s3End = idxOf('const PROBE_TARGET =') - 1;
let slice3 = slice(s3Start, s3End > s3Start ? s3End : 2424);
const s4Start = idxOf('const STATS = "parse-stats";');
const s4End = idxOf('function resolveDataDir()') - 1;
let slice4 = slice(s4Start, s4End);

// Patch node_fs / promises reads cleanly for Android virtual store://
slice3 = slice3.replace(
  'const text = await node_fs.promises.readFile(source.url, "utf-8");',
  'const text = source.url.startsWith("store://") ? await readStore(source.url.slice(8), "") : await fetchText(source.url, { timeout });'
);
slice3 = slice3.replace(
  'return promises.readFile(decodeURIComponent(path), "utf8");',
  'return source.url.startsWith("store://") ? await readStore(source.url.slice(8), "") : "";'
);

slice4 = slice4.replace(
  /const dir = node_path\.join\(electron\.app\.getPath\("userData"\), "presets"\);\s*node_fs\.mkdirSync\(dir, \{ recursive: true \}\);\s*const file = node_path\.join\(dir, `\$\{preset\.id\}\.json`\);\s*node_fs\.writeFileSync\(file, JSON\.stringify\(preset\.config, null, 2\), "utf8"\);/,
  'const file = `store://preset-${preset.id}`;\n  writeStore(`preset-${preset.id}`, JSON.stringify(preset.config));'
);

const epilogue = `
let bootPromise = null;
function ensureAndroidReady() {
  if (!bootPromise) {
    bootPromise = (async () => {
      await preloadStores();
      await hydrate();
      await ensureBundledSources();
    })();
  }
  return bootPromise;
}
void ensureAndroidReady();

const searchListeners = new Set();
function wrap(fn) {
  return async (...args) => {
    await ensureAndroidReady();
    return fn(...args);
  };
}

async function pickAndroidJsonFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.txt,application/json,text/plain';
    input.style.display = 'none';
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(val);
    };
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      if (!f) return finish(null);
      try {
        const text = await f.text();
        const key = 'local-' + shortHash(f.name + '-' + Date.now());
        writeStore(key, text);
        finish('store://' + key);
      } catch {
        finish(null);
      }
    });
    window.addEventListener('focus', () => setTimeout(() => {
      if (!input.files || !input.files.length) finish(null);
    }, 500), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

window.api = {
  isAndroid: true,
  info: async () => ({
    version: ${JSON.stringify(APP_PKG.version || '1.1.0')},
    buildId: ${JSON.stringify(String(BUILD_INFO.buildId || '').slice(0, 7))},
    buildTime: ${JSON.stringify(String(BUILD_INFO.buildTime || ''))},
    electron: 'Android',
    chrome: navigator.userAgent,
    node: 'Android WebView',
    platform: 'Android',
    userData: 'Android App Storage'
  }),
  update: {
    check: async () => {
      const curVer = ${JSON.stringify(APP_PKG.version || '1.1.0')};
      const curBuildId = ${JSON.stringify(String(BUILD_INFO.buildId || '').slice(0, 7))};
      const cmp = (a, b) => {
        const pa = String(a || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
        const pb = String(b || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          const d = (pa[i] || 0) - (pb[i] || 0);
          if (d !== 0) return d;
        }
        return 0;
      };
      const urls = [
        'https://github.com/Anuanshu1/tvbox-desktop/releases/download/latest/version.json?t=' + Date.now(),
        'https://gh-proxy.com/https://github.com/Anuanshu1/tvbox-desktop/releases/download/latest/version.json?t=' + Date.now(),
        'https://ghfast.top/https://github.com/Anuanshu1/tvbox-desktop/releases/download/latest/version.json?t=' + Date.now(),
        'https://raw.githubusercontent.com/Anuanshu1/tvbox-desktop/main/version.json?t=' + Date.now(),
        'https://cdn.jsdelivr.net/gh/Anuanshu1/tvbox-desktop@main/version.json?t=' + Date.now()
      ];
      let lastErr = '';
      for (const u of urls) {
        try {
          const text = await fetchText(u, { timeout: 6 });
          const data = JSON.parse(text);
          const ver = String(data.version || curVer).replace(/^v/i, '');
          const buildId = String(data.buildId || '').slice(0, 7);
          const hasNew = cmp(ver, curVer) > 0 || Boolean(buildId && curBuildId && buildId !== curBuildId);
          return {
            ok: true,
            hasNew,
            curVer,
            curBuildId,
            version: ver,
            buildId,
            buildTime: data.buildTime || '',
            notes: String(data.notes || ''),
            apkUrl: data.apkUrl || ('https://github.com/Anuanshu1/tvbox-desktop/releases/download/latest/' + (data.apkAssetName || ('TVBox-v' + ver + '.apk'))),
            releaseUrl: data.latestReleaseUrl || 'https://github.com/Anuanshu1/tvbox-desktop/releases/tag/latest'
          };
        } catch (e) {
          lastErr = e?.message || String(e);
        }
      }
      throw new Error('检查更新失败：' + lastErr);
    },
    install: async (input) => {
      const rawUrl = typeof input === 'string' ? input : String(input?.apkUrl || input?.url || '');
      if (!rawUrl) throw new Error('无效的更新地址');
      let bestUrl = rawUrl;
      if (/^https:\\/\\/github\\.com\\//i.test(rawUrl)) {
        const candidates = [
          'https://gh-proxy.com/' + rawUrl,
          'https://ghfast.top/' + rawUrl,
          rawUrl
        ];
        try {
          bestUrl = await new Promise((resolve) => {
            let done = false;
            let left = candidates.length;
            const finish = (u) => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              resolve(u);
            };
            const timer = setTimeout(() => finish(candidates[0]), 3200);
            candidates.forEach((cand) => {
              callNativeFetchBridge(cand, { method: 'GET', headers: { Range: 'bytes=0-63' } }, 3000)
                .then((res) => {
                  const body = String(res?.body || '');
                  if (res && res.status >= 200 && res.status < 300 && !/^\\s*<!doctype|^\\s*<html/i.test(body)) {
                    finish(cand);
                  }
                })
                .catch(() => {})
                .finally(() => {
                  left--;
                  if (left <= 0) finish(rawUrl);
                });
            });
          });
        } catch (_) {
          bestUrl = rawUrl;
        }
      }
      if (globalThis.AndroidHost && typeof globalThis.AndroidHost.openExternal === 'function') {
        globalThis.AndroidHost.openExternal(String(bestUrl));
      } else {
        window.open(bestUrl, '_blank');
      }
      return { ok: true, url: bestUrl };
    },
    onProgress: () => () => {}
  },
  openExternal: async (url) => {
    if (globalThis.AndroidHost && typeof globalThis.AndroidHost.openExternal === 'function') {
      globalThis.AndroidHost.openExternal(String(url));
    } else {
      window.open(url, '_blank');
    }
  },
  toggleMobile: async () => ({ mobile: true }),
  settings: {
    get: wrap(() => getSettings()),
    set: wrap(async (patch) => {
      const next = await saveSettings(patch);
      if (patch && 'testMode' in patch) {
        clearCategoryCache();
        clearHomeCache();
      }
      return next;
    })
  },
  sources: {
    list: wrap(() => listSources()),
    add: wrap((input) => addSource(input)),
    update: wrap((id, patch) => updateSource(id, patch)),
    remove: wrap((id) => removeSource(id)),
    sync: wrap(async (id) => {
      const r = await syncSource(id);
      clearLiveCache();
      clearCategoryCache();
      clearHomeCache();
      return r;
    }),
    syncAll: wrap(async () => {
      const r = await syncAll();
      clearLiveCache();
      clearCategoryCache();
      clearHomeCache();
      return r;
    }),
    pickFile: () => pickAndroidJsonFile(),
    presets: () => Promise.resolve(listPresets()),
    addPreset: wrap((id) => addPreset(id))
  },
  sites: {
    list: wrap(() => getSites()),
    setEnabled: wrap((key, enabled) => setSiteEnabled(key, enabled)),
    setAllEnabled: wrap((keys, enabled) => setSitesEnabled(keys, enabled)),
    test: wrap((key) => testSite(key))
  },
  search: {
    run: wrap((wd, options) => searchAll(wd, options ?? {}, (result, done, total) => {
      for (const cb of searchListeners) {
        try { cb({ wd, done, total, result }); } catch {}
      }
    })),
    cancel: () => { cancelSearch(); return Promise.resolve(); },
    onProgress: (cb) => {
      searchListeners.add(cb);
      return () => searchListeners.delete(cb);
    }
  },
  detail: {
    get: wrap((siteKey, vodId) => getVodDetail(siteKey, vodId))
  },
  category: {
    list: wrap(() => listCategories()),
    browse: wrap((bucket, sub = '', page = 1) => browseCategory(bucket, sub, page))
  },
  home: {
    sections: wrap((force = false) => listHomeSections(force === true))
  },
  live: {
    load: wrap((force = false) => loadLive(Boolean(force))),
    resolve: wrap((url) => resolveRoomUrl(url)),
    health: wrap(() => getHealth()),
    probe: wrap((urls, options) => probeLines(Array.isArray(urls) ? urls : [], options ?? {})),
    clearHealth: wrap(() => clearHealth()),
    epg: wrap((channelName) => getEpgForChannel(channelName))
  },
  webdav: {
    put: wrap((jsonText) => webdavPut(jsonText)),
    get: wrap(() => webdavGet())
  },
  remote: {
    start: async () => {
      try {
        if (globalThis.AndroidHost && typeof globalThis.AndroidHost.startRemotePush === 'function') {
          const url = String(globalThis.AndroidHost.startRemotePush() || '');
          if (url) return { url };
        }
      } catch {}
      throw new Error('当前环境不支持局域网扫码推送');
    },
    stop: async () => {
      try {
        if (globalThis.AndroidHost && typeof globalThis.AndroidHost.stopRemotePush === 'function') {
          globalThis.AndroidHost.stopRemotePush();
        }
      } catch {}
      return { ok: true };
    },
    onCommand: (cb) => {
      globalThis.__tvboxRemotePushListeners = globalThis.__tvboxRemotePushListeners || new Set();
      globalThis.__tvboxRemotePushListeners.add(cb);
      globalThis.__tvboxRemotePush = (jsonStr) => {
        try {
          const cmd = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
          for (const fn of globalThis.__tvboxRemotePushListeners) fn(cmd);
        } catch {}
      };
      return () => globalThis.__tvboxRemotePushListeners.delete(cb);
    }
  },
  library: {
    get: wrap(() => getLibrary()),
    toggleFavorite: wrap((input) => toggleFavorite(input)),
    removeFavorite: wrap((key) => removeFavorite(key)),
    clearFavorites: wrap(() => clearFavorites()),
    record: wrap((input) => recordHistory(input)),
    removeHistory: wrap((key) => removeHistoryGroup(key)),
    clearHistory: wrap(() => clearHistory())
  },
  player: {
    detect: async () => [],
    open: async (url, title) => {
      if (globalThis.AndroidHost && typeof globalThis.AndroidHost.openVideoPlayer === 'function') {
        globalThis.AndroidHost.openVideoPlayer(String(url), String(title || ''));
        return { player: '系统外部播放器', args: [url] };
      }
      throw new Error('未检测到外部播放器支持');
    },
    accelOrigin: async () => globalThis.location.origin,
    probeStream: wrap((url, referer) => probeStreamQuality(url, referer))
  },
  downloads: {
    list: async () => {
      const r = await fetch('/api/download/list');
      return r.ok ? r.json() : [];
    },
    start: async (input) => {
      const r = await fetch('/api/download/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input || {})
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error || '启动下载失败');
      return data;
    },
    cancel: async (id) => {
      await fetch('/api/download/cancel?id=' + encodeURIComponent(String(id || '')), { method: 'POST' });
      return { ok: true };
    },
    remove: async (id, delFile = false) => {
      const r = await fetch('/api/download/remove?id=' + encodeURIComponent(String(id || '')) + '&deleteFile=' + (delFile ? '1' : '0'), { method: 'POST' });
      return r.ok ? r.json() : [];
    },
    openFolder: async () => ({ ok: true, dir: 'Android/data/com.tvbox.desktop/files/Download/TVBox' }),
    stats: async () => {
      try {
        const r = await fetch('/api/download/stats');
        return r.ok ? r.json() : { doneCount: 0, doneBytes: 0, tempBytes: 0, totalBytes: 0 };
      } catch {
        return { doneCount: 0, doneBytes: 0, tempBytes: 0, totalBytes: 0 };
      }
    },
    clearCache: async () => {
      const r = await fetch('/api/download/clear-cache', { method: 'POST' });
      return r.ok ? r.json() : { ok: false, freed: 0 };
    },
    exportFile: async (id) => {
      const r = await fetch('/api/download/export?id=' + encodeURIComponent(String(id || '')), { method: 'POST' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || '导出失败');
      return data;
    },
    onProgress: (cb) => {
      let alive = true;
      const tick = async () => {
        if (!alive) return;
        let hasActive = false;
        try {
          const r = await fetch('/api/download/list');
          if (r.ok) {
            const list = await r.json();
            if (Array.isArray(list)) {
              for (const item of list) {
                if (item.status === 'downloading' || item.status === 'pending') hasActive = true;
                cb(item);
              }
            }
          }
        } catch {}
        if (alive) setTimeout(tick, hasActive ? 850 : 5000);
      };
      const timer = setTimeout(tick, 600);
      return () => { alive = false; clearTimeout(timer); };
    }
  },
  subtitles: {
    search: async (query) => {
      const q = String(query || '').trim();
      if (!q) return [];
      try {
        const u = 'https://rest.opensubtitles.org/search/query-' + encodeURIComponent(q) + '/sublanguageid-chi,zht,zhe,eng';
        const txt = await fetchText(u, { timeout: 9, headers: { 'User-Agent': 'TemporaryUserAgent' } });
        const arr = JSON.parse(txt);
        return Array.isArray(arr) ? arr.slice(0, 14).filter((x) => x?.SubDownloadLink).map((it, idx) => ({
          id: 'os-' + (it.IDSubtitleFile || idx),
          name: it.SubFileName || it.MovieName || q,
          lang: it.LanguageName || '中文',
          format: String(it.SubFormat || 'srt').toLowerCase(),
          downloads: Number(it.SubDownloadsCnt) || 0,
          url: String(it.SubDownloadLink)
        })) : [];
      } catch {
        return [];
      }
    },
    fetch: async (url) => {
      const txt = await fetchText(String(url || ''), { timeout: 12, headers: { 'User-Agent': 'TemporaryUserAgent' } });
      return { ok: true, vtt: txt };
    }
  },
  danmaku: {
    load: async (title, epIndex = 0) => {
      const cleanTitle = String(title || '').replace(/第[一二三四五六七八九十\\d]+[季部]|Season\\s*\\d+|S\\d+|HD|BD|1080P|4K/gi, '').trim();
      if (!cleanTitle) return { ok: true, comments: [], source: '' };
      try {
        const sTxt = await fetchText('https://api.dandanplay.net/api/v2/search/episodes?anime=' + encodeURIComponent(cleanTitle), { timeout: 8 });
        const sData = JSON.parse(sTxt);
        const animes = Array.isArray(sData?.animes) ? sData.animes : [];
        let episodeId = 0;
        let matched = '';
        for (const a of animes) {
          const eps = Array.isArray(a.episodes) ? a.episodes : [];
          const pick = eps[epIndex] || eps[0];
          if (pick?.episodeId) {
            episodeId = pick.episodeId;
            matched = (a.animeTitle || cleanTitle) + ' ' + (pick.episodeTitle || '');
            break;
          }
        }
        if (!episodeId) return { ok: true, comments: [], source: '' };
        const cTxt = await fetchText('https://api.dandanplay.net/api/v2/comment/' + episodeId + '?withRelated=true', { timeout: 10 });
        const cData = JSON.parse(cTxt);
        const comments = (cData?.comments || []).slice(0, 2000).map((c) => {
          const p = String(c.p || '').split(',');
          const colInt = parseInt(p[2], 10) || 16777215;
          return {
            time: parseFloat(p[0]) || 0,
            mode: parseInt(p[1], 10) || 1,
            color: '#' + (colInt & 0xffffff).toString(16).padStart(6, '0'),
            text: String(c.m || '').trim()
          };
        }).filter((c) => c.text).sort((a, b) => a.time - b.time);
        return { ok: true, comments, source: matched.trim(), count: comments.length };
      } catch (e) {
        return { ok: false, comments: [], error: e?.message || String(e) };
      }
    }
  },
  tmdb: {
    meta: async (title, year = '', kind = '') => {
      const st = await getSettings();
      const apiKey = String(st?.tmdbApiKey || '').trim();
      if (!apiKey) return { ok: false, disabled: true };
      const clean = String(title || '').replace(/第[一二三四五六七八九十\\d]+[季部]|Season\\s*\\d+|S\\d+|(HD|BD|TS|TC|1080P|4K).*$/gi, '').trim();
      if (!clean) return { ok: false };
      const isBearer = apiKey.length > 48 && apiKey.includes('.');
      const headers = isBearer ? { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' } : { Accept: 'application/json' };
      const keyQ = isBearer ? '' : '&api_key=' + encodeURIComponent(apiKey);
      const tFetch = async (ep) => {
        for (const host of ['https://api.themoviedb.org/3', 'https://api.tmdb.org/3']) {
          try {
            const t = await fetchText(host + ep, { timeout: 8, headers });
            return JSON.parse(t);
          } catch {}
        }
        return null;
      };
      const sd = await tFetch('/search/multi?language=zh-CN&query=' + encodeURIComponent(clean) + keyQ);
      const list = (sd?.results || []).filter((x) => x.media_type === 'tv' || x.media_type === 'movie');
      if (!list.length) return { ok: false };
      const preferTv = /剧|动漫|综艺|季/.test(String(kind || title));
      let hit = list.find((x) => (preferTv ? x.media_type === 'tv' : x.media_type === 'movie')) || list[0];
      if (year) {
        const yHit = list.find((x) => String(x.first_air_date || x.release_date || '').startsWith(String(year)));
        if (yHit) hit = yHit;
      }
      const dd = await tFetch('/' + hit.media_type + '/' + hit.id + '?language=zh-CN&append_to_response=credits' + keyQ);
      let episodes = [];
      if (hit.media_type === 'tv' && dd) {
        const s1 = await tFetch('/tv/' + hit.id + '/season/1?language=zh-CN' + keyQ);
        episodes = (s1?.episodes || []).map((ep) => ({
          num: ep.episode_number,
          name: ep.name || '',
          overview: ep.overview || '',
          still: ep.still_path ? 'https://image.tmdb.org/t/p/w300' + ep.still_path : '',
          runtime: ep.runtime || 0
        }));
      }
      const img = 'https://image.tmdb.org/t/p';
      return {
        ok: true,
        id: hit.id,
        mediaType: hit.media_type,
        title: dd?.name || dd?.title || hit.name || hit.title || clean,
        overview: dd?.overview || hit.overview || '',
        score: Number(dd?.vote_average || hit.vote_average || 0),
        backdrop: (dd?.backdrop_path || hit.backdrop_path) ? img + '/w1280' + (dd?.backdrop_path || hit.backdrop_path) : '',
        poster: (dd?.poster_path || hit.poster_path) ? img + '/w500' + (dd?.poster_path || hit.poster_path) : '',
        cast: (dd?.credits?.cast || []).slice(0, 10).map((c) => ({
          name: c.name,
          character: c.character || '',
          photo: c.profile_path ? img + '/w185' + c.profile_path : ''
        })),
        episodes
      };
    }
  },
  cast: {
    discover: async () => {
      const r = await fetch('/api/cast/discover');
      return r.ok ? r.json() : [];
    },
    dlna: async (controlUrl, mediaUrl, title) => {
      const r = await fetch('/api/cast/dlna', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ controlUrl, mediaUrl, title })
      });
      if (!r.ok) throw new Error('DLNA 投屏失败');
      return { ok: true };
    },
    handoff: async (targetUrl, payload) => {
      let raw = String(targetUrl || '').trim();
      if (!/^https?:\\/\\//i.test(raw)) raw = 'http://' + raw;
      const parsed = new URL(raw);
      const h = parsed.hostname.toLowerCase();
      const isLan = /^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(h) || /^192\\.168\\.\\d{1,3}\\.\\d{1,3}$/.test(h) || /^172\\.(1[6-9]|2\\d|3[0-1])\\.\\d{1,3}\\.\\d{1,3}$/.test(h);
      if (!isLan) throw new Error('出于安全限制，跨端接力仅允许局域网设备');
      const tok = parsed.searchParams.get('token') || '';
      const pushUrl = parsed.origin + '/remote/push' + (tok ? '?token=' + encodeURIComponent(tok) : '');
      const res = await callNativeFetchBridge(pushUrl, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { 'X-TVBox-Token': tok } : {}),
        body: JSON.stringify(payload || {})
      }, 6000);
      if (!res || res.status < 200 || res.status >= 300) throw new Error(res?.status === 401 ? '配对凭证无效，请使用完整扫码链接' : '接力连接失败');
      return { ok: true };
    }
  },
  screenshot: {
    save: async (dataUrl, fileName) => {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = fileName || 'tvbox-shot.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { ok: true, path: a.download };
    }
  },
  discover: {
    doubanHot: async (kind = 'tv', start = 0, limit = 18) => {
      const k = String(kind || 'tv');
      const cfg = ({
        tv: { type: 'tv', tag: '热门', rexxar: 'tv_hot' },
        movie: { type: 'movie', tag: '热门', rexxar: 'movie_showing' },
        show: { type: 'tv', tag: '综艺', rexxar: 'tv_variety_show' },
        anime: { type: 'tv', tag: '日本动画', rexxar: 'tv_animation' }
      })[k] || { type: 'tv', tag: '热门', rexxar: 'tv_hot' };
      let items = [];
      try {
        const u1 = 'https://movie.douban.com/j/search_subjects?type=' + cfg.type + '&tag=' + encodeURIComponent(cfg.tag) + '&sort=recommend&page_limit=' + limit + '&page_start=' + start;
        const t1 = await fetchText(u1, { timeout: 6.5, headers: { Referer: 'https://movie.douban.com/', Accept: 'application/json' } });
        const j1 = JSON.parse(t1);
        if (Array.isArray(j1?.subjects)) {
          items = j1.subjects.map((s) => ({
            id: String(s.id || ''),
            title: String(s.title || '').trim(),
            rate: String(s.rate || ''),
            cover: String(s.cover || ''),
            isNew: Boolean(s.is_new),
            kind: k
          })).filter((x) => x.title);
        }
      } catch {}
      if (!items.length) {
        try {
          const u2 = 'https://m.douban.com/rexxar/api/v2/subject_collection/' + cfg.rexxar + '/items?start=' + start + '&count=' + limit;
          const t2 = await fetchText(u2, { timeout: 6.5, headers: { Referer: 'https://m.douban.com/', Accept: 'application/json' } });
          const j2 = JSON.parse(t2);
          const arr = Array.isArray(j2?.subject_collection_items) ? j2.subject_collection_items : [];
          items = arr.map((s) => ({
            id: String(s.id || ''),
            title: String(s.title || '').trim(),
            rate: s.rating?.value ? String(Number(s.rating.value).toFixed(1)) : '',
            cover: String(s.cover?.url || s.pic?.normal || ''),
            isNew: false,
            kind: k
          })).filter((x) => x.title);
        } catch {}
      }
      return { ok: items.length > 0, kind: k, items };
    }
  },
  mediaLib: {
    list: async () => {
      try {
        const r = await fetch('/_native/store?name=media_libs');
        if (!r.ok) return [];
        const arr = await r.json();
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    },
    save: async (list) => {
      const clean = (Array.isArray(list) ? list : []).slice(0, 24).map((s) => ({
        id: String(s.id || ('ml_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6))),
        name: String(s.name || '私人媒体库').trim().slice(0, 60),
        type: ['alist', 'webdav', 'emby'].includes(s.type) ? s.type : 'alist',
        url: String(s.url || '').trim().replace(/\\/+$/, ''),
        username: String(s.username || '').trim(),
        password: String(s.password || ''),
        token: String(s.token || '').trim(),
        rootPath: String(s.rootPath || '/').trim() || '/'
      })).filter((s) => /^https?:\\/\\//i.test(s.url));
      await fetch('/_native/store?name=media_libs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(clean) });
      return clean;
    },
    browse: async (id, dirPath = '') => {
      const list = await globalThis.api.mediaLib.list();
      const lib = list.find((x) => x.id === id);
      if (!lib) throw new Error('未找到云盘/媒体库配置');
      const vidRe = /\\.(mp4|mkv|webm|mov|avi|flv|ts|m4v|m3u8|rmvb|wmv)$/i;
      if (lib.type === 'alist') {
        const tp = String(dirPath || lib.rootPath || '/').replace(/\\/{2,}/g, '/') || '/';
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
        if (lib.token) headers.Authorization = lib.token;
        const r = await callNativeFetchBridge(lib.url + '/api/fs/list', {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: tp, password: lib.password || '', page: 1, per_page: 200, refresh: false })
        }, 12000);
        if (!r || r.status < 200 || r.status >= 300) throw new Error('Alist 请求失败 HTTP ' + (r?.status || 0));
        const j = JSON.parse(r.body || '{}');
        if (j.code && j.code !== 200) throw new Error(j.message || ('Alist 错误 ' + j.code));
        const items = [];
        for (const it of (j?.data?.content || [])) {
          const name = String(it.name || '');
          const fp = (tp === '/' ? '' : tp) + '/' + name;
          if (it.is_dir) items.push({ name, isDir: true, path: fp, size: 0, thumb: it.thumb || '' });
          else if (vidRe.test(name)) {
            const ep = fp.split('/').map((s) => encodeURIComponent(s)).join('/');
            const playUrl = it.raw_url || (lib.url + '/d' + ep + (it.sign ? '?sign=' + encodeURIComponent(it.sign) : ''));
            items.push({ name, isDir: false, path: fp, size: Number(it.size) || 0, thumb: it.thumb || '', playUrl });
          }
        }
        items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, 'zh-CN') : a.isDir ? -1 : 1));
        return { ok: true, libName: lib.name, type: lib.type, path: tp, items };
      }
      if (lib.type === 'emby') {
        const key = lib.token || lib.password;
        if (!key) throw new Error('请填写 Emby/Jellyfin API Key');
        let ep = lib.url + '/Items?api_key=' + encodeURIComponent(key) + '&Fields=Overview,ProductionYear&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=120';
        ep += dirPath ? ('&ParentId=' + encodeURIComponent(dirPath)) : '&Recursive=true&IncludeItemTypes=Movie,Series';
        const r = await callNativeFetchBridge(ep, { method: 'GET', headers: { Accept: 'application/json' } }, 12000);
        if (!r || r.status < 200 || r.status >= 300) throw new Error('Emby/Jellyfin 请求失败 HTTP ' + (r?.status || 0));
        const j = JSON.parse(r.body || '{}');
        const items = (j?.Items || []).map((it) => {
          const isDir = Boolean(it.IsFolder || it.Type === 'Series' || it.Type === 'Season' || it.Type === 'BoxSet');
          const thumb = it.ImageTags?.Primary ? (lib.url + '/Items/' + encodeURIComponent(it.Id) + '/Images/Primary?maxWidth=400&api_key=' + encodeURIComponent(key)) : '';
          const playUrl = !isDir ? (lib.url + '/Videos/' + encodeURIComponent(it.Id) + '/stream?static=true&api_key=' + encodeURIComponent(key)) : '';
          return { name: it.Name || '未命名', isDir, path: String(it.Id || ''), year: it.ProductionYear ? String(it.ProductionYear) : '', size: 0, thumb, playUrl };
        });
        return { ok: true, libName: lib.name, type: lib.type, path: dirPath || '/', items };
      }
      const baseU = new URL(lib.url + '/');
      const rel = String(dirPath || lib.rootPath || '/').replace(/^\\/+/, '');
      const reqU = new URL(rel, baseU).toString();
      const hdrs = { Depth: '1' };
      if (lib.username) hdrs.Authorization = 'Basic ' + btoa(unescape(encodeURIComponent(lib.username + ':' + (lib.password || ''))));
      const r = await callNativeFetchBridge(reqU, { method: 'PROPFIND', headers: hdrs }, 12000);
      if (!r || (r.status !== 207 && (r.status < 200 || r.status >= 300))) throw new Error('WebDAV 连接失败 HTTP ' + (r?.status || 0));
      const xml = String(r.body || '');
      const blocks = xml.match(/<(?:[\\w-]+:)?response\\b[\\s\\S]*?<\\/(?:[\\w-]+:)?response>/gi) || [];
      const reqNorm = new URL(reqU).pathname.replace(/\\/+$/, '');
      const items = [];
      for (const blk of blocks) {
        const hm = /<(?:[\\w-]+:)?href[^>]*>([^<]+)<\\/(?:[\\w-]+:)?href>/i.exec(blk);
        if (!hm) continue;
        let absU;
        try { absU = new URL(hm[1].trim(), reqU); } catch { continue; }
        const pNorm = absU.pathname.replace(/\\/+$/, '');
        if (pNorm === reqNorm) continue;
        const isDir = /<(?:[\\w-]+:)?collection\\b/i.test(blk) || hm[1].trim().endsWith('/');
        const name = decodeURIComponent(pNorm.split('/').pop() || '');
        if (!name || name.startsWith('.')) continue;
        const sm = /<(?:[\\w-]+:)?getcontentlength[^>]*>(\\d+)<\\/(?:[\\w-]+:)?getcontentlength>/i.exec(blk);
        const size = sm ? Number(sm[1]) || 0 : 0;
        const relOut = absU.pathname.startsWith(baseU.pathname) ? '/' + absU.pathname.slice(baseU.pathname.length).replace(/^\\/+/, '') : absU.pathname;
        if (isDir) items.push({ name, isDir: true, path: relOut, size: 0, thumb: '' });
        else if (vidRe.test(name)) {
          const playUrl = location.origin + '/media/webdav?libId=' + encodeURIComponent(lib.id) + '&url=' + encodeURIComponent(absU.toString());
          items.push({ name, isDir: false, path: relOut, size, thumb: '', playUrl });
        }
      }
      items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, 'zh-CN') : a.isDir ? -1 : 1));
      return { ok: true, libName: lib.name, type: lib.type, path: dirPath || '/', items };
    }
  },
  party: {
    create: async () => {
      const r = await fetch('/api/party/create', { method: 'POST' });
      return r.json();
    },
    update: async (state) => {
      const r = await fetch('/api/party/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state || {}) });
      return r.json();
    },
    poll: async (targetUrl, code) => {
      let raw = String(targetUrl || '').trim();
      if (!/^https?:\\/\\//i.test(raw)) raw = 'http://' + raw;
      const parsed = new URL(raw);
      const h = parsed.hostname.toLowerCase();
      const isLan = /^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(h) || /^192\\.168\\.\\d{1,3}\\.\\d{1,3}$/.test(h) || /^172\\.(1[6-9]|2\\d|3[0-1])\\.\\d{1,3}\\.\\d{1,3}$/.test(h);
      if (!isLan) throw new Error('一起看房间仅支持局域网设备');
      const tok = parsed.searchParams.get('token') || '';
      const rc = String(code || parsed.searchParams.get('party') || '').trim().toUpperCase();
      const u = parsed.origin + '/_party/state?code=' + encodeURIComponent(rc) + (tok ? '&token=' + encodeURIComponent(tok) : '');
      const res = await callNativeFetchBridge(u, { method: 'GET', headers: tok ? { 'X-TVBox-Token': tok } : {} }, 4500);
      if (!res || res.status < 200 || res.status >= 300) throw new Error('房间同步失败');
      return JSON.parse(res.body || '{}');
    },
    chat: async (targetUrl, code, sender, text) => {
      if (!targetUrl) {
        await fetch('/api/party/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sender, text }) });
        return { ok: true };
      }
      let raw = String(targetUrl || '').trim();
      if (!/^https?:\\/\\//i.test(raw)) raw = 'http://' + raw;
      const parsed = new URL(raw);
      const h = parsed.hostname.toLowerCase();
      const isLan = /^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(h) || /^192\\.168\\.\\d{1,3}\\.\\d{1,3}$/.test(h) || /^172\\.(1[6-9]|2\\d|3[0-1])\\.\\d{1,3}\\.\\d{1,3}$/.test(h);
      if (!isLan) throw new Error('一起看房间仅支持局域网设备');
      const tok = parsed.searchParams.get('token') || '';
      const rc = String(code || parsed.searchParams.get('party') || '').trim().toUpperCase();
      const u = parsed.origin + '/_party/chat?code=' + encodeURIComponent(rc) + (tok ? '&token=' + encodeURIComponent(tok) : '');
      await callNativeFetchBridge(u, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { 'X-TVBox-Token': tok } : {}),
        body: JSON.stringify({ code: rc, sender, text })
      }, 4500);
      return { ok: true };
    },
    leave: async () => {
      await fetch('/api/party/leave', { method: 'POST' });
      return { ok: true };
    }
  },
  parse: {
    list: wrap(() => listParses()),
    resolve: wrap((url, options) => resolvePlayUrl(url, options ?? {})),
    test: wrap((url, target) => testParse(url, target)),
    add: wrap((input) => addParse(input)),
    remove: wrap((url) => removeParse(url)),
    resetStats: wrap(() => resetParseStats())
  },
  ai: {
    summarize: wrap((input) => summarizeEpisode(input)),
    summarizeVisual: wrap((input, frames) => summarizeEpisodeVisual(input, frames))
  },
  proxy: {
    status: () => getProxyStatus()
  },
  isTv: (() => {
    try {
      return Boolean(globalThis.AndroidHost && typeof globalThis.AndroidHost.isTv === 'function' && globalThis.AndroidHost.isTv());
    } catch {
      return false;
    }
  })(),
  local: {
    pickFolder: () => {
      if (globalThis.AndroidHost && typeof globalThis.AndroidHost.pickLocalFolderAsync === 'function') {
        return new Promise((resolve, reject) => {
          const id = 'dir_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
          globalThis.__tvboxDirPickCbs = globalThis.__tvboxDirPickCbs || {};
          globalThis.__tvboxDirPickDone = (rid, jsonStr) => {
            const cb = globalThis.__tvboxDirPickCbs?.[rid];
            if (!cb) return;
            delete globalThis.__tvboxDirPickCbs[rid];
            try {
              const parsed = JSON.parse(jsonStr);
              if (parsed && parsed.error) cb.reject(new Error(parsed.error));
              else cb.resolve(parsed);
            } catch (e) {
              cb.reject(e);
            }
          };
          globalThis.__tvboxDirPickCbs[id] = { resolve, reject };
          globalThis.AndroidHost.pickLocalFolderAsync(id);
        });
      }
      return Promise.resolve(null);
    },
    listFolders: async () => {
      try {
        const r = await fetch('/local/folders');
        return r.ok ? await r.json() : [];
      } catch {
        return [];
      }
    },
    scanFolder: async (target) => {
      const r = await fetch('/local/scan?target=' + encodeURIComponent(String(target || '')), { method: 'POST' });
      if (!r.ok) throw new Error(await r.text() || '扫描失败');
      return r.json();
    },
    removeFolder: async (id) => {
      const r = await fetch('/local/remove?id=' + encodeURIComponent(String(id || '')), { method: 'POST' });
      return r.ok ? await r.json() : [];
    }
  }
};
`;

const entryPath = path.join(TOOLS_DIR, 'android_entry.mjs');
fs.writeFileSync(entryPath, [prelude, slice1, slice2, slice3, slice4, epilogue].join('\n'), 'utf8');

// Prepare OUT_WEB from renderer
fs.rmSync(OUT_WEB, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT_WEB, 'assets'), { recursive: true });
fs.cpSync(RENDERER_DIR, OUT_WEB, { recursive: true });
const tvNavSrc = path.join(ROOT, 'tv-nav.js');
if (fs.existsSync(tvNavSrc)) {
  fs.copyFileSync(tvNavSrc, path.join(OUT_WEB, 'assets', 'tv-nav.js'));
}

// Patch index.html to load android-backend.js and tv-nav.js
const htmlPath = path.join(OUT_WEB, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
html = html.replace(
  '<script type="module"',
  '<script src="./assets/android-backend.js"></script>\n    <script src="./assets/tv-nav.js" defer></script>\n    <script type="module"'
);
// Add mobile viewport fit + status bar color
html = html.replace(
  'content="width=device-width, initial-scale=1.0"',
  'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"'
);
fs.writeFileSync(htmlPath, html, 'utf8');

// Bundle android_entry.mjs with esbuild resolving cheerio/iconv-lite/buffer cleanly
const esbuildMod = await import(pathToFileURL(path.join(TOOLS_DIR, 'node_modules', 'esbuild', 'lib', 'main.js')).href);
await esbuildMod.build({
  entryPoints: [entryPath],
  bundle: true,
  minify: true,
  platform: 'browser',
  target: ['chrome100'],
  format: 'iife',
  nodePaths: [
    path.join(TOOLS_DIR, 'node_modules'),
    path.join(ROOT, 'asar_build', 'node_modules')
  ],
  outfile: path.join(OUT_WEB, 'assets', 'android-backend.js')
});

const sizeKb = Math.round(fs.statSync(path.join(OUT_WEB, 'assets', 'android-backend.js')).size / 1024);
console.log(`Built android-backend.js (${sizeKb} KB) and prepared ${OUT_WEB}`);
