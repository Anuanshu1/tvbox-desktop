"use strict";
const electron = require("electron");
const node_fs = require("node:fs");
const node_path = require("node:path");
const cheerio = require("cheerio");
const iconv = require("iconv-lite");
const node_crypto = require("node:crypto");
const promises = require("node:fs/promises");
const node_net = require("node:net");
const node_child_process = require("node:child_process");
const node_http = require("node:http");
const node_tls = require("node:tls");
const node_os = require("node:os");
const node_dns = require("node:dns");
const node_zlib = require("node:zlib");
const { createV14Features } = require("./v14_features.js");
function _interopNamespaceDefault(e) {
  const n = Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
  if (e) {
    for (const k in e) {
      if (k !== "default") {
        const d = Object.getOwnPropertyDescriptor(e, k);
        Object.defineProperty(n, k, d.get ? d : {
          enumerable: true,
          get: () => e[k]
        });
      }
    }
  }
  n.default = e;
  return Object.freeze(n);
}
const cheerio__namespace = /* @__PURE__ */ _interopNamespaceDefault(cheerio);
const IPC = {
  appInfo: "app:info",
  openExternal: "app:open-external",
  settingsGet: "settings:get",
  settingsSet: "settings:set",
  sourcesList: "sources:list",
  sourcesAdd: "sources:add",
  sourcesUpdate: "sources:update",
  sourcesRemove: "sources:remove",
  sourcesSync: "sources:sync",
  sourcesSyncAll: "sources:sync-all",
  sourcesPickFile: "sources:pick-file",
  sourcesPresets: "sources:presets",
  sourcesAddPreset: "sources:add-preset",
  sitesList: "sites:list",
  sitesSetEnabled: "sites:set-enabled",
  sitesSetAllEnabled: "sites:set-all-enabled",
  sitesTest: "sites:test",
  searchRun: "search:run",
  searchCancel: "search:cancel",
  /** 主进程 → 渲染进程：每完成一个站点推一次 */
  searchProgress: "search:progress",
  detailGet: "detail:get",
  categoryList: "category:list",
  categoryBrowse: "category:browse",
  liveLoad: "live:load",
  liveResolve: "live:resolve",
  /** 读线路体检缓存 */
  liveHealth: "live:health",
  /** 体检一批线路（点开频道时懒体检 / 切分组时预热） */
  liveProbe: "live:probe",
  liveClearHealth: "live:clear-health",
  libraryGet: "library:get",
  libraryToggleFavorite: "library:toggle-favorite",
  libraryRemoveFavorite: "library:remove-favorite",
  libraryClearFavorites: "library:clear-favorites",
  libraryRecord: "library:record",
  libraryRemoveHistory: "library:remove-history-group",
  libraryClearHistory: "library:clear-history",
  playerDetect: "player:detect",
  playerOpen: "player:open",
  parseList: "parse:list",
  parseResolve: "parse:resolve",
  parseTest: "parse:test",
  parseAdd: "parse:add",
  parseRemove: "parse:remove",
  parseResetStats: "parse:reset-stats",
  /** 首页内容位。force=true 时忽略缓存重新拉一遍 */
  homeSections: "home:sections",
  aiSummary: "ai:summary",
  /** 带上从播放器里抽出来的画面，让模型真的看一遍 */
  aiSummaryVisual: "ai:summary-visual",
  proxyStatus: "proxy:status",
  playerAccelOrigin: "player:accel-origin",
  appToggleMobile: "app:toggle-mobile",
  localPickFolder: "local:pick-folder",
  localListFolders: "local:list-folders",
  localScanFolder: "local:scan-folder",
  localRemoveFolder: "local:remove-folder",
  liveEpg: "live:epg",
  webdavPut: "webdav:put",
  webdavGet: "webdav:get",
  remoteStart: "remote:start",
  remoteStop: "remote:stop",
  remoteCommand: "remote:command",
  updateCheck: "update:check",
  updateInstall: "update:install",
  updateProgress: "update:progress",
  streamProbe: "stream:probe",
  downloadsList: "downloads:list",
  downloadsStart: "downloads:start",
  downloadsCancel: "downloads:cancel",
  downloadsRemove: "downloads:remove",
  downloadsOpenFolder: "downloads:open-folder",
  downloadsProgress: "downloads:progress",
  subtitlesSearch: "subtitles:search",
  subtitlesFetch: "subtitles:fetch",
  danmakuLoad: "danmaku:load",
  tmdbMeta: "tmdb:meta",
  castDiscover: "cast:discover",
  castDlna: "cast:dlna",
  castHandoff: "cast:handoff",
  appToggleMini: "app:toggle-mini",
  playerSaveScreenshot: "player:save-screenshot",
  downloadsStats: "downloads:stats",
  downloadsClearCache: "downloads:clear-cache",
  downloadsExport: "downloads:export",
  discoverDoubanHot: "discover:douban-hot",
  mediaLibList: "medialib:list",
  mediaLibSave: "medialib:save",
  mediaLibBrowse: "medialib:browse",
  partyCreate: "party:create",
  partyUpdate: "party:update",
  partyPoll: "party:poll",
  partyChat: "party:chat",
  partyLeave: "party:leave"
};
const PLACEHOLDERS = [
  ["ac", /\{ac\}/g],
  ["wd", /\{(wd|kw|key|keyword)\}/g],
  ["pg", /\{(pg|page)\}/g],
  ["t", /\{(t|type|typeid|class)\}/g],
  ["ids", /\{(ids|id)\}/g]
];
function buildCmsUrl(site, query) {
  const api = site.api ?? "";
  let templated = false;
  let url = api;
  for (const [key, re] of PLACEHOLDERS) {
    if (re.test(url)) {
      templated = true;
      const value = query[key];
      url = url.replace(re, value === void 0 ? "" : encodeURIComponent(String(value)));
    }
  }
  if (templated) {
    let out = url.replace(/\{h\}/g, String(query.h ?? ""));
    if (query.ids !== void 0 && !/[?&]ids=/.test(out)) {
      const sep2 = out.includes("?") ? out.endsWith("?") || out.endsWith("&") ? "" : "&" : "?";
      out = `${out}${sep2}ids=${encodeURIComponent(String(query.ids))}`;
    }
    return out;
  }
  const params = new URLSearchParams();
  if (query.ac) params.set("ac", query.ac);
  if (query.wd !== void 0) params.set("wd", query.wd);
  if (query.pg !== void 0) params.set("pg", String(query.pg));
  if (query.t !== void 0 && query.t !== "") params.set("t", String(query.t));
  if (query.ids !== void 0) params.set("ids", String(query.ids));
  const qs = params.toString();
  if (!qs) return url;
  const sep = url.includes("?") ? url.endsWith("?") || url.endsWith("&") ? "" : "&" : "?";
  return `${url}${sep}${qs}`;
}
function buildCmsBrowseUrl(site, ac, types, pg) {
  const api = site.api ?? "";
  const templated = /\{(ac|wd|kw|key|keyword|pg|page|t|type|typeid|class|ids|id|h)\}/.test(api);
  if (templated) {
    return buildCmsUrl(site, { ac, t: types[0] ?? "", pg });
  }
  const params = new URLSearchParams();
  params.set("ac", ac);
  for (const t of types) if (t) params.append("t", t);
  params.set("pg", String(pg));
  const sep = api.includes("?") ? api.endsWith("?") || api.endsWith("&") ? "" : "&" : "?";
  return `${api}${sep}${params.toString()}`;
}
function isCmsOk(payload) {
  if (!payload || typeof payload !== "object") return false;
  const code = payload.code;
  if (code === void 0 || code === null || code === "") return true;
  const s = String(code).toLowerCase();
  return s === "1" || s === "true" || s === "ok" || s === "success" || s === "200";
}
function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return [];
}
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
function detectEncoding(buffer, contentType, forced) {
  if (forced) return forced;
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const head = buffer.subarray(0, 4096).toString("latin1");
  const meta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? /<\?xml[^>]+encoding=["']([\w-]+)["']/i.exec(head)?.[1];
  return meta ? meta.toLowerCase() : "utf-8";
}
const MAX_REDIRECTS = 10;
function makeAbortError(message = "The operation was aborted") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}
function chromiumRequestOnce(url, options = {}, targetSession) {
  return new Promise((resolve, reject) => {
    let currentUrl = String(url);
    try {
      new URL(currentUrl);
    } catch {
      reject(new Error(`无效的请求地址：${currentUrl}`));
      return;
    }
    const method = (options.method ?? "GET").toUpperCase();
    const timeoutMs = options.timeoutMs ?? 2e4;
    if (options.signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    let settled = false;
    let redirects = 0;
    let timer = null;
    let req = null;
    const idleTimeoutMs = options.idleTimeoutMs ?? 0;
    const armTimer = (ms) => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (ms > 0) {
        timer = setTimeout(() => {
          fail(makeAbortError());
          try {
            req?.abort();
          } catch {
          }
        }, ms);
      }
    };
    const onExternalAbort = () => {
      fail(makeAbortError());
      try {
        req?.abort();
      } catch {
      }
    };
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (options.signal) {
        options.signal.removeEventListener("abort", onExternalAbort);
      }
    };
    const succeed = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err || "网络请求失败")));
    };
    try {
      req = electron.net.request({
        url: currentUrl,
        method,
        session: targetSession ?? electron.session.defaultSession,
        redirect: "manual",
        useSessionCookies: false
      });
    } catch (err) {
      fail(err);
      return;
    }
    const normalized = /* @__PURE__ */ new Map();
    for (const [k, v] of Object.entries(options.headers ?? {})) {
      if (v === void 0 || v === null) continue;
      if (/^(host|content-length|connection|proxy-connection|transfer-encoding)$/i.test(k)) continue;
      normalized.set(k.toLowerCase(), [k, String(v)]);
    }
    for (const [, [k, v]] of normalized) {
      try {
        req.setHeader(k, v);
      } catch {
      }
    }
    if (options.signal) {
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    armTimer(idleTimeoutMs > 0 ? idleTimeoutMs : timeoutMs);
    req.on("redirect", (_statusCode, _method, redirectUrl) => {
      if (settled) return;
      redirects++;
      if (redirects > MAX_REDIRECTS) {
        fail(new Error("重定向次数过多"));
        try {
          req.abort();
        } catch {
        }
        return;
      }
      try {
        currentUrl = new URL(redirectUrl, currentUrl).toString();
      } catch {
        currentUrl = redirectUrl;
      }
      req.followRedirect();
    });
    req.on("error", (err) => {
      fail(err);
    });
    req.on("response", (response) => {
      const status = response.statusCode ?? 0;
      const statusText = response.statusMessage ?? "";
      const ok = status >= 200 && status < 300;
      const rawSetCookie = response.headers["set-cookie"];
      const setCookies = Array.isArray(rawSetCookie) ? rawSetCookie.map(String) : rawSetCookie ? [String(rawSetCookie)] : [];
      const flatHeaders = {};
      for (const [k, v] of Object.entries(response.headers ?? {})) {
        flatHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
      }
      if (options.abortOnHttpError && !ok) {
        succeed({ ok, status, statusText, finalUrl: currentUrl, headers: flatHeaders, setCookies, buffer: Buffer.alloc(0) });
        try {
          req.abort();
        } catch {
        }
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      const contentLen = Number.parseInt(flatHeaders["content-length"] || "0", 10) || 0;
      response.on("data", (chunk) => {
        if (settled) return;
        if (idleTimeoutMs > 0) armTimer(idleTimeoutMs);
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buf);
        totalBytes += buf.length;
        if (typeof options.onProgress === "function") {
          try {
            options.onProgress({ received: totalBytes, total: contentLen });
          } catch {
          }
        }
        if (options.maxBytes && totalBytes >= options.maxBytes) {
          succeed({
            ok,
            status,
            statusText,
            finalUrl: currentUrl,
            headers: flatHeaders,
            setCookies,
            buffer: Buffer.concat(chunks)
          });
          try {
            req.abort();
          } catch {
          }
        }
      });
      response.on("end", () => {
        succeed({
          ok,
          status,
          statusText,
          finalUrl: currentUrl,
          headers: flatHeaders,
          setCookies,
          buffer: Buffer.concat(chunks)
        });
      });
      response.on("error", (err) => {
        fail(err);
      });
      response.on("aborted", () => {
        fail(new Error("响应中断"));
      });
    });
    if (options.body !== void 0 && options.body !== null) {
      req.write(options.body);
    }
    req.end();
  });
}
async function chromiumRequest(url, options = {}) {
  await ensureReachableProxy(false);
  const mode = proxyState.configuredMode;
  const method = (options.method ?? "GET").toUpperCase();
  const canFallback = mode === "auto" && !options.noFallback;
  if (mode === "system" || mode === "custom" || mode === "direct") {
    return chromiumRequestOnce(url, options, electron.session.defaultSession);
  }
  try {
    const res = await chromiumRequestOnce(url, options, electron.session.defaultSession);
    if (canFallback && method === "GET" && proxyState.systemReachable && [403, 407, 444, 502, 503, 504].includes(res.status)) {
      try {
        const sysRes = await chromiumRequestOnce(url, options, getSystemSession());
        if (sysRes.ok) {
          try {
            const u = new URL(url);
            setCachedHostRoute(u.hostname, Number(u.port || (u.protocol === "https:" ? 443 : 80)), "proxy");
          } catch {
          }
          return sysRes;
        }
      } catch {
      }
    }
    return res;
  } catch (err) {
    if (!canFallback || options.signal?.aborted) throw err;
    await ensureReachableProxy(true);
    if (proxyState.systemReachable) {
      const fallbackOpts = err?.name === "AbortError" ? { ...options, timeoutMs: Math.min(options.timeoutMs ?? 2e4, 12e3) } : options;
      try {
        const sysRes = await chromiumRequestOnce(url, fallbackOpts, getSystemSession());
        try {
          const u = new URL(url);
          setCachedHostRoute(u.hostname, Number(u.port || (u.protocol === "https:" ? 443 : 80)), "proxy");
        } catch {
        }
        return sysRes;
      } catch {
      }
    }
    throw err;
  }
}
async function request(url, options = {}) {
  const timeoutMs = (options.timeout ?? 20) * 1e3;
  try {
    const headers = {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
      ...options.header ?? {}
    };
    const res = await chromiumRequest(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body,
      timeoutMs
    });
    if (!res.ok && !options.allowHttpError) {
      throw new Error(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`);
    }
    return { ok: res.ok, status: res.status, finalUrl: res.finalUrl || url, headers: res.headers, buffer: res.buffer };
  } catch (err) {
    const e = err;
    if (e.name === "AbortError") throw new Error(`请求超时（${timeoutMs / 1e3}s）`);
    throw new Error(e.message || "网络请求失败");
  }
}
async function fetchText(url, options = {}) {
  const res = await request(url, options);
  return decodeResponse(res, options.encoding);
}
function decodeResponse(res, forced) {
  const contentType = res.headers["content-type"] ?? "";
  const encoding = detectEncoding(res.buffer, contentType, forced);
  if (encoding === "utf-8" || encoding === "utf8") return res.buffer.toString("utf-8");
  if (!iconv.encodingExists(encoding)) return res.buffer.toString("utf-8");
  return iconv.decode(res.buffer, encoding);
}
async function fetchJson(url, options = {}) {
  const text = await fetchText(url, options);
  return parseLooseJson(text);
}
function parseLooseJson(text) {
  const cleaned = text.replace(/^\uFEFF/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("返回内容不是合法 JSON");
  }
}
function matchHeaderRules(url, rules) {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return {};
  }
  const merged = {};
  for (const rule of rules) {
    const pattern = rule.host?.trim();
    if (!pattern) continue;
    const re = new RegExp(
      "^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$",
      "i"
    );
    if (re.test(host)) Object.assign(merged, rule.header ?? {});
  }
  return merged;
}
function parseRule(rule) {
  if (!rule) return [];
  return rule.split("||").map((s) => s.trim()).filter(Boolean).map((part) => {
    const segs = part.split("&&").map((s) => s.trim()).filter(Boolean);
    const selector = segs[0] ?? "";
    const args = [];
    for (const seg of segs.slice(1)) {
      for (const a of seg.split(",")) {
        const t = a.trim();
        if (t) args.push(t);
      }
    }
    return { selector, args };
  });
}
function ruleSelector(rule) {
  return parseRule(rule)[0]?.selector ?? "";
}
function absolutize(url, base) {
  const value = (url ?? "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (/^data:/i.test(value)) return value;
  if (value.startsWith("//")) return `https:${value}`;
  try {
    return new URL(value, base).toString();
  } catch {
    return value;
  }
}
function readArg($, el, arg, base) {
  const key = arg.trim();
  const lower = key.toLowerCase();
  if (lower === "text" || lower === "textnodes") {
    return el.text().replace(/\s+/g, " ").trim();
  }
  if (lower === "html" || lower === "innerhtml") {
    return el.html()?.trim() ?? "";
  }
  if (lower === "outerhtml") {
    return $.html(el)?.trim() ?? "";
  }
  const raw = el.attr(key) ?? el.attr(lower) ?? "";
  const value = (raw ?? "").trim();
  if (!value) return "";
  if (lower === "href" || lower === "src" || lower.endsWith("src") || lower.endsWith("-url")) {
    return absolutize(value, base);
  }
  return value;
}
function extract($, el, rule, base, fallback = ["Text"]) {
  const parts = parseRule(rule);
  const branches = parts.length ? parts : [{ selector: "", args: fallback }];
  for (const part of branches) {
    const target = part.selector ? $(el).find(part.selector).first() : $(el);
    if (!target.length) continue;
    const args = part.args.length ? part.args : fallback;
    for (const arg of args) {
      const value = readArg($, target, arg, base);
      if (value) return value;
    }
  }
  return "";
}
function selectAll($, scope, rule) {
  const selector = ruleSelector(rule);
  if (!selector) return $(".__tvbox_none__");
  return scope.find(selector);
}
const memory = /* @__PURE__ */ new Map();
const dirty = /* @__PURE__ */ new Set();
const timers = /* @__PURE__ */ new Map();
const DEBOUNCE_MS = 200;
function fileOf(name) {
  return node_path.join(electron.app.getPath("userData"), `${name}.json`);
}
async function readStore(name, fallback) {
  if (memory.has(name)) return memory.get(name);
  try {
    const text = await node_fs.promises.readFile(fileOf(name), "utf-8");
    const data = JSON.parse(text);
    memory.set(name, data);
    return data;
  } catch {
    memory.set(name, fallback);
    return fallback;
  }
}
function writeStore(name, data) {
  memory.set(name, data);
  dirty.add(name);
  const old = timers.get(name);
  if (old) clearTimeout(old);
  timers.set(
    name,
    setTimeout(() => {
      void flushStore(name);
    }, DEBOUNCE_MS)
  );
}
async function flushStore(name) {
  const names = name ? [name] : [...dirty];
  await Promise.all(
    names.map(async (n) => {
      if (!dirty.has(n)) return;
      dirty.delete(n);
      const t = timers.get(n);
      if (t) {
        clearTimeout(t);
        timers.delete(n);
      }
      try {
        await node_fs.promises.mkdir(electron.app.getPath("userData"), { recursive: true });
        const tmp = `${fileOf(n)}.tmp`;
        await node_fs.promises.writeFile(tmp, JSON.stringify(memory.get(n), null, 2), "utf-8");
        await node_fs.promises.rename(tmp, fileOf(n));
      } catch (err) {
        console.error(`[store] 写入 ${n}.json 失败`, err);
      }
    })
  );
}
const NAME$2 = "settings";
const PROXY_MODES = /* @__PURE__ */ new Set(["auto", "system", "direct", "custom"]);
function normalizeProxySetting(raw) {
  const mode = typeof raw?.mode === "string" && PROXY_MODES.has(raw.mode) ? raw.mode : "auto";
  const url = typeof raw?.url === "string" ? raw.url.trim() : "";
  return { mode, url };
}
const DEFAULT_SETTINGS = {
  concurrency: 8,
  timeout: 20,
  userAgent: DEFAULT_UA,
  accent: "#E2B879",
  density: "compact",
  sidebarCollapsed: false,
  // 采集站里「XX解说 / 一口气看完」这类二创短片和正片同名同封面，默认挡掉
  filterCommentary: true,
  filterAds: true,
  adFilterLevel: "balanced",
  watermarkMask: "off",
  autoBestQuality: true,
  defaultEnhance: "clear",
  theme: "dark",
  autoCheckUpdate: true,
  epgUrl: "https://epg.112114.xyz/pp.xml",
  testMode: false,
  autoNext: true,
  skipIntroSec: 0,
  skipOutroSec: 0,
  defaultSpeed: 1,
  longPressSpeed: 2.5,
  defaultVolume: 100,
  tmdbApiKey: "",
  danmakuEnabled: false,
  danmakuOpacity: 0.85,
  danmakuBlockWords: "",
  webdav: { url: "", username: "", password: "" },
  externalPlayer: { command: "", args: ["{url}"], prefer: ["PotPlayer", "mpv", "VLC"] },
  window: { width: 1440, height: 900 },
  // API Key 默认留空：没填之前「AI 总结本集」按钮会提示去设置页填
  ai: { apiKey: "", model: "deepseek-flash", baseUrl: "" },
  proxy: { mode: "auto", url: "" }
};
async function getSettings() {
  const stored = await readStore(NAME$2, {});
  const oldAcc = String(stored.accent || "").toUpperCase();
  const migratedAccent = !stored.uiV3AccentMigrated && (oldAcc === "#FB7299" || oldAcc === "#D6A86E" || !oldAcc) ? DEFAULT_SETTINGS.accent : stored.accent;
  const migratedTheme = !stored.uiV3ThemeMigrated ? "dark" : stored.theme;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    ...migratedAccent ? { accent: migratedAccent } : {},
    ...migratedTheme ? { theme: migratedTheme } : {},
    externalPlayer: { ...DEFAULT_SETTINGS.externalPlayer, ...stored.externalPlayer ?? {} },
    window: { ...DEFAULT_SETTINGS.window, ...stored.window ?? {} },
    ai: { ...DEFAULT_SETTINGS.ai, ...stored.ai ?? {} },
    webdav: { ...DEFAULT_SETTINGS.webdav, ...stored.webdav ?? {} },
    proxy: normalizeProxySetting({ ...DEFAULT_SETTINGS.proxy, ...stored.proxy ?? {} })
  };
}
async function saveSettings(patch) {
  const cur = await getSettings();
  const next = {
    ...cur,
    ...patch,
    ...patch && "accent" in patch ? { uiV3AccentMigrated: true } : {},
    ...patch && "theme" in patch ? { uiV3ThemeMigrated: true } : {},
    ...patch?.webdav ? { webdav: { ...cur.webdav, ...patch.webdav } } : {},
    ...patch?.proxy ? { proxy: normalizeProxySetting({ ...cur.proxy, ...patch.proxy }) } : {}
  };
  writeStore(NAME$2, next);
  return next;
}
const STRING_TYPE_MAP = {
  cms: 3,
  maccms: 3,
  apple: 3,
  apples: 3,
  "苹果cms": 3,
  api: 4,
  json: 4,
  html: 1,
  web: 1,
  rule: 1,
  rules: 1,
  page: 1,
  spider: 0,
  jar: 0,
  aggregate: 0,
  other: 2
};
function shortHash(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
function normalizeApi(raw) {
  const api = (raw ?? "").trim();
  if (!api) return "";
  if (/^https?:\/\//i.test(api)) return api;
  if (/^(proxy|file|assets|clan|to)`?:\/\//i.test(api)) return api;
  if (/^[\w.-]+\.[a-z]{2,}/i.test(api)) return `https://${api}`;
  return api;
}
function normalizeType(raw, api, rules) {
  if (typeof raw === "number" && [0, 1, 2, 3, 4].includes(raw)) return raw;
  if (typeof raw === "string") {
    const key = raw.trim().toLowerCase();
    if (key) {
      const mapped = STRING_TYPE_MAP[key];
      if (mapped !== void 0) return mapped;
      const asNum = Number(key);
      if (Number.isInteger(asNum) && asNum >= 0 && asNum <= 4) return asNum;
      return 2;
    }
  }
  if (rules && (rules.list || rules.search)) return 1;
  if (/provide\/vod|api\.php|\/vod\//i.test(api)) return 3;
  if (api) return 4;
  return 2;
}
function flag(raw, fallback = false) {
  if (raw === void 0 || raw === null) return fallback;
  if (typeof raw === "boolean") return raw;
  const n = Number(raw);
  if (!Number.isNaN(n)) return n !== 0;
  const s = String(raw).toLowerCase();
  return s === "true" || s === "yes" || s === "1";
}
function normalizeRules(raw) {
  if (!raw || typeof raw !== "object") return void 0;
  const r = raw;
  const pick = (...keys) => {
    for (const k of keys) {
      const v = r[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return void 0;
  };
  const rules = {
    list: pick("list", "vodList", "listRule"),
    name: pick("name", "vodName", "title"),
    link: pick("link", "vodLink", "href"),
    pic: pick("pic", "vodPic", "image"),
    remarks: pick("remarks", "vodRemarks", "note"),
    search: pick("search", "searchUrl"),
    detailName: pick("detailName"),
    detailContent: pick("detailContent", "content"),
    playList: pick("playList", "playFrom"),
    playItem: pick("playItem", "playUrl")
  };
  const cleaned = Object.fromEntries(
    Object.entries(rules).filter(([, v]) => typeof v === "string" && v)
  );
  return Object.keys(cleaned).length ? cleaned : void 0;
}
function normalizeSite(input, ctx) {
  if (!input || typeof input !== "object") return null;
  const raw = input;
  const name = String(raw.name ?? raw.title ?? "").trim();
  const api = normalizeApi(String(raw.api ?? raw.url ?? raw.ext?.api ?? ""));
  if (!name && !api) return null;
  const rules = normalizeRules(raw.rules ?? raw.ext?.rules);
  const type = normalizeType(raw.type, api, rules);
  const key = String(raw.key ?? raw.id ?? `csp_${shortHash(`${name}|${api}`)}`).trim();
  const site = {
    key,
    name: name || key,
    type,
    api,
    ext: typeof raw.ext === "string" ? raw.ext : raw.ext ? JSON.stringify(raw.ext) : void 0,
    jar: typeof raw.jar === "string" ? raw.jar : void 0,
    searchable: flag(raw.searchable, true),
    quickSearch: flag(raw.quickSearch, flag(raw.searchable, true)),
    filterable: flag(raw.filterable, type === 3 || type === 4),
    playerType: Number(raw.playerType ?? 1) || 1,
    categories: Array.isArray(raw.categories) ? raw.categories.map(String) : void 0,
    style: raw.style && typeof raw.style === "object" ? { type: raw.style.type, ratio: Number(raw.style.ratio) || void 0 } : void 0,
    header: {
      ...ctx.defaults?.header ?? {},
      ...raw.header && typeof raw.header === "object" ? raw.header : {}
    },
    timeout: Number(raw.timeout) || ctx.defaults?.timeout,
    sourceId: ctx.sourceId,
    sourceName: ctx.sourceName,
    enabled: flag(raw.enabled, true),
    rules
  };
  if (!Object.keys(site.header ?? {}).length) delete site.header;
  if (!site.api || /^(proxy|assets|file|clan|to):/i.test(site.api)) {
    site.unsupported = "该站点依赖内置 Spider 或本地资源，桌面端无法直接请求";
    site.searchable = false;
    site.quickSearch = false;
  } else if (type === 0) {
    site.unsupported = "需要配套 Spider（jar/dex），桌面端无法运行";
    site.searchable = false;
    site.quickSearch = false;
  } else if (type === 2) {
    site.unsupported = "未知站点类型，暂不支持";
    site.searchable = false;
    site.quickSearch = false;
  }
  return site;
}
function normalizeParses(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (!item || typeof item !== "object") return null;
    const p = item;
    const url = String(p.url ?? "").trim();
    if (!url) return null;
    return {
      name: String(p.name ?? "未命名解析"),
      type: Number(p.type ?? 1) || 1,
      url,
      ext: p.ext
    };
  }).filter((x) => x !== null);
}
function normalizeLives(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (typeof item === "string") {
      out.push({ name: "直播源", type: 0, url: item });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const l = item;
    const url = String(l.url ?? "").trim();
    if (!url || /^(proxy|assets|clan|file|to):/i.test(url)) continue;
    out.push({
      name: String(l.name ?? "直播源"),
      type: l.type ?? 0,
      url,
      epg: l.epg ? String(l.epg) : void 0
    });
  }
  return out;
}
function normalizeHeaderRules(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (!item || typeof item !== "object") return null;
    const h = item;
    if (!h.host || !h.header) return null;
    return { host: String(h.host), header: h.header };
  }).filter((x) => x !== null);
}
function parseConfig(rawInput, ctx) {
  const raw = rawInput ?? {};
  const ext = raw.tvboxDesktop ?? {};
  const settings = raw.settings ?? {};
  const defaults = {
    timeout: Number(ext.timeout ?? settings.timeout ?? ctx.defaults?.timeout) || void 0,
    header: {
      ...ctx.defaults?.header ?? {},
      ...raw.header && typeof raw.header === "object" ? raw.header : {}
    }
  };
  const sitesRaw = Array.isArray(raw.sites) ? raw.sites : [];
  const seen = /* @__PURE__ */ new Set();
  const sites = [];
  for (const item of sitesRaw) {
    const site = normalizeSite(item, { ...ctx, defaults });
    if (!site) continue;
    if (seen.has(site.key)) continue;
    seen.add(site.key);
    sites.push(site);
  }
  return {
    name: String(raw.name ?? ext.name ?? ctx.sourceName ?? "未命名配置"),
    notice: raw.notice ? String(raw.notice) : void 0,
    sites,
    parses: normalizeParses(raw.parses),
    lives: normalizeLives(raw.lives),
    flags: Array.isArray(raw.flags) ? raw.flags.map(String) : [],
    headers: normalizeHeaderRules(raw.headers ?? settings.headers),
    theme: raw.theme ?? ext.theme,
    externalPlayer: raw.externalPlayer ?? ext.externalPlayer,
    home: raw.home ?? ext.home,
    raw: rawInput
  };
}
async function loadConfigSource(source, timeout = 20) {
  let json;
  if (source.kind === "file") {
    const text = await node_fs.promises.readFile(source.url, "utf-8");
    json = JSON.parse(text.replace(/^\uFEFF/, ""));
  } else {
    json = await fetchJson(source.url, { timeout });
  }
  return parseConfig(json, { sourceId: source.id, sourceName: source.name, defaults: { timeout } });
}
const NAME$1 = "sources";
const parsedCache = /* @__PURE__ */ new Map();
let hydrated = false;
async function listSources() {
  const list = await readStore(NAME$1, []);
  return Array.isArray(list) ? list : [];
}
async function saveSources(list) {
  writeStore(NAME$1, list);
}
async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  const list = await listSources();
  for (const source of list) {
    if (!source.enabled || !source.raw) continue;
    try {
      parsedCache.set(
        source.id,
        parseConfig(source.raw, { sourceId: source.id, sourceName: source.name })
      );
    } catch (err) {
      console.warn(`[sources] 回填 ${source.name} 失败`, err);
    }
  }
}
function getParsed(sourceId) {
  return parsedCache.get(sourceId);
}
async function addSource(input) {
  const url = input.url.trim();
  if (!url) throw new Error("地址不能为空");
  const kind = input.kind ?? (/^https?:\/\//i.test(url) ? "url" : "file");
  const list = await listSources();
  if (list.some((s) => s.url === url)) throw new Error("该配置源已存在");
  const source = {
    id: node_crypto.randomUUID(),
    name: (input.name || "").trim() || guessName(url, kind),
    url,
    kind,
    enabled: true,
    lastSync: 0,
    siteCount: 0,
    liveCount: 0,
    parseCount: 0
  };
  list.push(source);
  await saveSources(list);
  return source;
}
function guessName(url, kind) {
  if (kind === "file") {
    const base = url.split(/[\\/]/).pop() ?? "本地配置";
    return base.replace(/\.json$/i, "");
  }
  try {
    return new URL(url).hostname;
  } catch {
    return "远程配置";
  }
}
async function updateSource(id, patch) {
  const list = await listSources();
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) throw new Error("配置源不存在");
  const next = { ...list[idx], ...patch };
  if (patch.url) next.kind = /^https?:\/\//i.test(patch.url) ? "url" : "file";
  list[idx] = next;
  await saveSources(list);
  if (patch.enabled === false) parsedCache.delete(id);
  return next;
}
async function removeSource(id) {
  const list = await listSources();
  await saveSources(list.filter((s) => s.id !== id));
  parsedCache.delete(id);
}
async function syncSource(id) {
  const list = await listSources();
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) throw new Error("配置源不存在");
  const source = list[idx];
  const settings = await getSettings();
  const next = { ...source };
  try {
    const parsed = await loadConfigSource(source, settings.timeout);
    parsedCache.set(source.id, parsed);
    next.raw = parsed.raw;
    next.lastSync = Date.now();
    next.error = void 0;
    next.name = source.name || parsed.name;
    next.notice = parsed.notice;
    next.siteCount = parsed.sites.length;
    next.liveCount = parsed.lives.length;
    next.parseCount = parsed.parses.length;
  } catch (err) {
    next.error = err.message;
  }
  list[idx] = next;
  await saveSources(list);
  return next;
}
async function syncAll(onlyEnabled = true) {
  const list = await listSources();
  const targets = list.filter((s) => onlyEnabled ? s.enabled : true);
  const results = [];
  for (const source of targets) {
    results.push(await syncSource(source.id));
  }
  return results;
}
const NAME = "sites";
async function readOverrides() {
  const data = await readStore(NAME, {});
  return data && typeof data === "object" ? data : {};
}
async function writeOverrides(map) {
  writeStore(NAME, map);
}
async function getSites() {
  const sources = await listSources();
  const overrides = await readOverrides();
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const source of sources) {
    if (!source.enabled) continue;
    const parsed = getParsed(source.id);
    if (!parsed) continue;
    for (const site of parsed.sites) {
      if (seen.has(site.key)) continue;
      seen.add(site.key);
      const ov = overrides[site.key];
      const merged = { ...site };
      if (ov) {
        if (ov.enabled !== void 0) merged.enabled = ov.enabled;
        if (ov.name) merged.name = ov.name;
        if (ov.timeout) merged.timeout = ov.timeout;
        if (ov.header) merged.header = { ...merged.header, ...ov.header };
        if (ov.health !== void 0) merged.health = ov.health;
      }
      out.push(merged);
    }
  }
  out.sort((a, b) => {
    const oa = overrides[a.key]?.order ?? Number.MAX_SAFE_INTEGER;
    const ob = overrides[b.key]?.order ?? Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
  return out;
}
async function getSite(key) {
  return (await getSites()).find((s) => s.key === key);
}
async function setSiteEnabled(key, enabled) {
  const map = await readOverrides();
  map[key] = { ...map[key] ?? {}, enabled };
  await writeOverrides(map);
}
async function setSitesEnabled(keys, enabled) {
  const map = await readOverrides();
  for (const key of keys) map[key] = { ...map[key] ?? {}, enabled };
  await writeOverrides(map);
}
async function resolveHeader(site, url) {
  const sources = await listSources();
  const rules = sources.filter((s) => s.enabled).flatMap((s) => getParsed(s.id)?.headers ?? []);
  const settings = await getSettings();
  return {
    "User-Agent": settings.userAgent,
    ...matchHeaderRules(url, rules),
    ...site.header ?? {}
  };
}
async function testSite(key) {
  const site = await getSite(key);
  if (!site) return { ok: false, ms: 0, message: "站点不存在" };
  if (site.unsupported) return { ok: false, ms: 0, message: site.unsupported };
  if (!site.api) return { ok: false, ms: 0, message: "站点未配置接口地址" };
  const settings = await getSettings();
  const timeout = site.timeout ?? settings.timeout;
  const start = Date.now();
  try {
    if (site.type === 3 || site.type === 4) {
      const url = buildCmsUrl(site, { ac: "detail", pg: 1 });
      const header = await resolveHeader(site, url);
      const text = await fetchText(url, { header, timeout });
      const payload = JSON.parse(text.replace(/^\uFEFF/, "").trim());
      if (!isCmsOk(payload)) {
        return { ok: false, ms: Date.now() - start, message: `接口返回异常：${payload.msg ?? "code 非成功"}` };
      }
      const list = payload.list;
      const count = Array.isArray(list) ? list.length : 0;
      if (!count) return { ok: false, ms: Date.now() - start, message: "接口连通但未返回数据" };
      const sample = String(list[0]?.vod_name ?? "");
      await saveHealth(key, Date.now() - start);
      return { ok: true, ms: Date.now() - start, message: `正常，返回 ${count} 条`, sample };
    }
    if (site.type === 1) {
      const selector = site.rules?.list?.trim();
      const template = (site.rules?.search || site.api).trim();
      const target = template.replace(/\{(wd|kw|key|keyword)\}/gi, encodeURIComponent("测试"));
      if (!/^https?:\/\//i.test(target)) {
        return { ok: false, ms: 0, message: "网页规则站需要一个 http(s) 地址，当前地址不可请求" };
      }
      const header = await resolveHeader(site, target);
      const text = await fetchText(target, { header, timeout });
      const len = text.length;
      if (len < 50) return { ok: false, ms: Date.now() - start, message: "页面内容过短，可能被拦截" };
      if (selector) {
        const count = cheerio__namespace.load(text)(selector).length;
        if (!count) {
          return {
            ok: false,
            ms: Date.now() - start,
            message: `页面可访问，但列表选择器「${selector}」没有匹配到节点，规则可能已失效`
          };
        }
        await saveHealth(key, Date.now() - start);
        return { ok: true, ms: Date.now() - start, message: `正常，匹配到 ${count} 个列表节点` };
      }
      await saveHealth(key, Date.now() - start);
      return { ok: true, ms: Date.now() - start, message: `正常，页面 ${len} 字节` };
    }
    return { ok: false, ms: 0, message: site.unsupported ?? "该类型暂不支持测试" };
  } catch (err) {
    await saveHealth(key, -1);
    return { ok: false, ms: Date.now() - start, message: err.message };
  }
}
async function saveHealth(key, ms) {
  const map = await readOverrides();
  map[key] = { ...map[key] ?? {}, health: ms };
  await writeOverrides(map);
}
const DEFAULT_LIMIT = 30;
let currentToken = 0;
function cancelSearch() {
  currentToken++;
}
function fail$1(site, message, ms = 0) {
  return { siteKey: site.key, siteName: site.name, ok: false, ms, message, list: [] };
}
function cmsItemToVod(raw, site) {
  const s = (v) => v === void 0 || v === null ? "" : String(v).trim();
  return {
    vod_id: s(raw.vod_id ?? raw.id),
    vod_name: s(raw.vod_name ?? raw.name),
    vod_pic: absolutize(s(raw.vod_pic ?? raw.pic), site.api),
    vod_remarks: s(raw.vod_remarks ?? raw.remarks),
    vod_year: s(raw.vod_year ?? raw.year),
    vod_area: s(raw.vod_area ?? raw.area),
    vod_actor: s(raw.vod_actor ?? raw.actor),
    vod_director: s(raw.vod_director ?? raw.director),
    type_name: s(raw.type_name ?? raw.class),
    vod_score: s(raw.vod_score ?? raw.score),
    siteKey: site.key,
    siteName: site.name,
    sourceId: site.sourceId
  };
}
async function searchCms(site, wd, limit, timeout) {
  const ac = /\{ac\}/i.test(site.api) ? "videolist" : "detail";
  const url = buildCmsUrl(site, { ac, wd, pg: 1 });
  const header = await resolveHeader(site, url);
  const text = await fetchText(url, { header, timeout });
  const payload = parseLooseJson(text);
  if (!isCmsOk(payload)) {
    throw new Error(`接口返回异常：${String(payload?.msg ?? "code 非成功")}`);
  }
  return asArray(payload.list).slice(0, limit).map((item) => cmsItemToVod(item, site)).filter((v) => v.vod_name && v.vod_id);
}
async function searchHtml(site, wd, limit, timeout) {
  const template = (site.rules?.search || site.api).trim();
  const target = template.replace(/\{(wd|kw|key|keyword)\}/gi, encodeURIComponent(wd));
  if (!/^https?:\/\//i.test(target)) {
    throw new Error("网页规则站缺少可请求的搜索地址");
  }
  const header = await resolveHeader(site, target);
  const text = await fetchText(target, { header, timeout });
  const $ = cheerio__namespace.load(text);
  const rules = site.rules ?? {};
  const nodes = $((rules.list || "").trim());
  if (!nodes.length) throw new Error("列表选择器没有匹配到节点，规则可能已失效");
  const out = [];
  nodes.slice(0, limit).each((_i, el) => {
    const node = $(el);
    const link = extract($, node, rules.link, target, ["href", "Text"]);
    const name = extract($, node, rules.name, target, ["Text"]);
    if (!name) return;
    out.push({
      // 网页规则站没有稳定的数字 id，直接把详情页地址当作 id。
      // 这样详情页不需要再猜一次地址，也不会因为站点改版而失效。
      vod_id: link || name,
      vod_name: name,
      vod_pic: extract($, node, rules.pic, target, ["data-src", "data-original", "src"]),
      vod_remarks: extract($, node, rules.remarks, target, ["Text"]),
      vod_year: "",
      vod_area: "",
      vod_actor: "",
      vod_director: "",
      type_name: "",
      vod_score: "",
      siteKey: site.key,
      siteName: site.name,
      sourceId: site.sourceId
    });
  });
  return out;
}
async function searchSite(site, wd, limit = DEFAULT_LIMIT) {
  const start = Date.now();
  if (site.unsupported) return fail$1(site, site.unsupported);
  if (!site.searchable) return fail$1(site, "该站点已关闭搜索");
  if (!site.api) return fail$1(site, "站点未配置接口地址");
  try {
    const timeout = site.timeout ?? (await getSettings()).timeout;
    let list;
    if (site.type === 3 || site.type === 4) {
      list = await searchCms(site, wd, limit, timeout);
    } else if (site.type === 1) {
      list = await searchHtml(site, wd, limit, timeout);
    } else {
      return fail$1(site, site.unsupported ?? "该类型暂不支持搜索");
    }
    const ms = Date.now() - start;
    return {
      siteKey: site.key,
      siteName: site.name,
      ok: true,
      ms,
      message: list.length ? `找到 ${list.length} 条` : "没有匹配结果",
      list
    };
  } catch (err) {
    return fail$1(site, err.message, Date.now() - start);
  }
}
async function searchableSites() {
  const sites = await getSites();
  return sites.filter((s) => s.enabled && s.searchable && !s.unsupported);
}
const searchFailCooldown = /* @__PURE__ */ new Map();
const SEARCH_FAIL_TTL = 45 * 1e3;
async function searchAll(wd, options = {}, onResult, onStart) {
  const keyword = (wd ?? "").trim();
  const started = Date.now();
  if (!keyword) return { wd: keyword, ms: 0, total: 0, results: [] };
  const token = ++currentToken;
  const all = await searchableSites();
  const targets = options.sites?.length ? all.filter((s) => options.sites?.includes(s.key)) : all;
  if (!targets.length) return { wd: keyword, ms: 0, total: 0, results: [] };
  const settings = await getSettings();
  const testMode = Boolean(settings.testMode);
  const concurrency = Math.max(
    1,
    Math.min(32, options.concurrency ?? settings.concurrency ?? 8)
  );
  const limit = options.limitPerSite ?? DEFAULT_LIMIT;
  const results = [];
  let cursor = 0;
  let done = 0;
  const worker = async () => {
    for (; ; ) {
      if (token !== currentToken) return;
      const index = cursor++;
      if (index >= targets.length) return;
      const site = targets[index];
      const coolUntil = searchFailCooldown.get(site.key) ?? 0;
      let result;
      if (!options.sites?.length && coolUntil > Date.now()) {
        result = fail$1(site, "暂时跳过（上次超时/异常，稍后自动重试）", 0);
      } else {
        result = await searchSite(site, keyword, limit);
        if (!result.ok) searchFailCooldown.set(site.key, Date.now() + SEARCH_FAIL_TTL);
        else searchFailCooldown.delete(site.key);
      }
      if (!testMode && result.ok && Array.isArray(result.list)) {
        result = { ...result, list: result.list.filter((v) => !isHiddenCat(v?.type_name)) };
      }
      if (token !== currentToken) return;
      results.push(result);
      done++;
      onResult?.(result, done, targets.length);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
  );
  return { wd: keyword, ms: Date.now() - started, total: targets.length, results };
}
function parseLines(from, url, note = "") {
  const froms = (from ?? "").split("$$$");
  const groups = (url ?? "").split("$$$");
  const notes = (note ?? "").split("$$$");
  const lines = [];
  groups.forEach((group, gi) => {
    const name = (froms[gi] || notes[gi] || `线路${gi + 1}`).trim();
    const episodes = [];
    for (const segment of group.split("#")) {
      const seg = segment.trim();
      if (!seg) continue;
      const split = seg.indexOf("$");
      const epName = split >= 0 ? seg.slice(0, split).trim() : "";
      const epUrl = split >= 0 ? seg.slice(split + 1).trim() : seg;
      if (!epUrl) continue;
      episodes.push({
        name: epName || `第${episodes.length + 1}集`,
        url: epUrl,
        index: episodes.length
      });
    }
    if (episodes.length) lines.push({ name, episodes });
  });
  return lines;
}
async function detailCms(site, vodId) {
  const timeout = site.timeout ?? (await getSettings()).timeout;
  const url = buildCmsUrl(site, { ac: "detail", ids: vodId });
  const header = await resolveHeader(site, url);
  const text = await fetchText(url, { header, timeout });
  const payload = parseLooseJson(text);
  if (!isCmsOk(payload)) {
    throw new Error(`接口返回异常：${String(payload?.msg ?? "code 非成功")}`);
  }
  const raw = asArray(payload.list)[0];
  if (!raw) throw new Error("接口没有返回该影片的详情");
  const base = cmsItemToVod(raw, site);
  const s = (v) => v === void 0 || v === null ? "" : String(v);
  return {
    ...base,
    vod_content: s(raw.vod_content ?? raw.vod_blurb ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&ldquo;|&rdquo;/gi, '"')
      .replace(/&mdash;/gi, "—")
      .replace(/&hellip;/gi, "…")
      .replace(/&#(\d+);/g, (_, n) => {
        const c = Number(n);
        return c >= 32 && c <= 65535 ? String.fromCharCode(c) : " ";
      })
      .replace(/\s+/g, " ")
      .trim(),
    lines: parseLines(s(raw.vod_play_from), s(raw.vod_play_url), s(raw.vod_play_note))
  };
}
async function detailHtml(site, vodId) {
  if (!/^https?:\/\//i.test(vodId)) {
    throw new Error("该网页规则站没有解析出可用的详情页地址");
  }
  const timeout = site.timeout ?? (await getSettings()).timeout;
  const header = await resolveHeader(site, vodId);
  const text = await fetchText(vodId, { header, timeout });
  const $ = cheerio__namespace.load(text);
  const rules = site.rules ?? {};
  const scope = $("body").length ? $("body") : $.root();
  const name = extract($, scope, rules.detailName, vodId, ["Text"]) || $("h1").first().text().trim() || $("title").first().text().trim();
  const content = extract($, scope, rules.detailContent, vodId, ["Text"]).replace(/\s+/g, " ").trim();
  const pic = extract($, scope, rules.pic, vodId, ["data-src", "data-original", "src"]);
  const lines = [];
  const containers = selectAll($, scope, rules.playList);
  if (containers.length && rules.playItem) {
    containers.each((i, el) => {
      const node = $(el);
      const episodes = [];
      selectAll($, node, rules.playItem).each((_j, a) => {
        const anchor = $(a);
        const url = (anchor.attr("href") ?? "").trim();
        const label = anchor.text().replace(/\s+/g, " ").trim();
        if (!url) return;
        episodes.push({
          name: label || `第${episodes.length + 1}集`,
          url,
          index: episodes.length
        });
      });
      if (episodes.length) {
        const label = (node.attr("data-name") ?? "").trim() || node.find("h3,h2,.title,.name").first().text().trim() || `线路${i + 1}`;
        lines.push({ name: label, episodes });
      }
    });
  }
  if (!lines.length && rules.playItem) {
    const episodes = [];
    selectAll($, scope, rules.playItem).each((_j, a) => {
      const anchor = $(a);
      const url = (anchor.attr("href") ?? "").trim();
      const label = anchor.text().replace(/\s+/g, " ").trim();
      if (!url) return;
      episodes.push({ name: label || `第${episodes.length + 1}集`, url, index: episodes.length });
    });
    if (episodes.length) lines.push({ name: "默认线路", episodes });
  }
  if (!name && !lines.length) {
    throw new Error("详情页没有解析出内容，规则可能已失效");
  }
  const placeholder = {
    vod_id: vodId,
    vod_name: name || vodId,
    vod_pic: pic,
    vod_remarks: "",
    vod_year: "",
    vod_area: "",
    vod_actor: "",
    vod_director: "",
    type_name: "",
    vod_score: "",
    siteKey: site.key,
    siteName: site.name,
    sourceId: site.sourceId
  };
  return { ...placeholder, vod_content: content, lines };
}
async function getVodDetail(siteKey, vodId) {
  const site = await getSite(siteKey);
  if (!site) throw new Error("站点不存在或已被禁用");
  if (site.unsupported) throw new Error(site.unsupported);
  if (!vodId) throw new Error("缺少影片 id");
  if (site.type === 3 || site.type === 4) return detailCms(site, vodId);
  if (site.type === 1) return detailHtml(site, vodId);
  throw new Error(site.unsupported ?? "该类型暂不支持获取详情");
}
const OFFICIAL_BASE = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-flash";
const TIMEOUT$1 = 9e4;
const VISUAL_TIMEOUT = 12e4;
const MAX_FRAMES = 140;
const SYSTEM_TEXT = [
  "你是一个中文影视剧剧情助手。用户会给你一部剧（或番剧、综艺、动漫）的资料，以及他当前正在看的集数。",
  "请针对「这一集」输出内容，不要复述整部剧的简介。",
  "",
  "输出格式（纯文本，不要用 Markdown 标题符号）：",
  "第一段：用 2 到 4 句话说清这一集讲了什么。",
  "然后另起一行写「本集看点」，下面用「- 」列 3 到 5 条。",
  "",
  "硬性要求：",
  "1. 如果资料不足以确定这一集的具体情节，就在第一段里如实说明「仅凭现有资料无法确定这一集的具体情节」，然后只写你能推断的内容，绝对不要编造具体的人物、台词或事件。",
  "2. 不要写「好的」「以下是」这类客套话。",
  "3. 不要重复用户给你的原始资料。",
  "4. 全文控制在 400 字以内，用简体中文。"
].join("\n");
const SYSTEM_VISUAL = [
  "你是一个中文影视剧剧情解说。用户会给你一部剧集的资料，以及**按时间顺序从这一集里抽出来的画面**——每张图前面标着它在片中的时间点。",
  "你要根据这些画面写出这一集实际发生了什么，而不是根据剧名去猜。",
  "",
  "输出格式（纯文本，不要用 Markdown 标题符号）：",
  "第一段：用 3 到 6 句话说清这一集的剧情走向，按时间顺序。",
  "然后另起一行写「剧情节点」，下面用「- [时间] 内容」的形式列 4 到 8 条关键节点。把相邻的画面合并成一条，不要一帧一条。",
  "然后另起一行写「本集看点」，下面用「- 」列 2 到 4 条。",
  "",
  "硬性要求：",
  "1. 这些画面是每 20 秒抽一帧得到的，而且**没有声音**。所以：画面上出现字幕或文字时可以照实引用；但**不要编造对白、人物姓名，或画面上根本看不到的情节**；只描述你确实从画面里看到的东西，拿不准的地方就明说看不出来。",
  "2. 如果画面几乎全是片头、黑屏、静态图或者内容高度重复，就在第一段里直接说明「这一集抽到的画面信息量很少」，不要硬编。",
  "3. 不要写「好的」「以下是」这类客套话，不要重复用户给你的资料。",
  "4. 全文控制在 600 字以内，用简体中文。"
].join("\n");
function nonEmpty(label, value) {
  const text = (value ?? "").trim();
  return text ? `${label}：${text}` : "";
}
function buildUser(input) {
  const meta = [
    nonEmpty("片名", input.vodName),
    nonEmpty("类型", input.typeName),
    nonEmpty("年份", input.year),
    nonEmpty("地区", input.area),
    nonEmpty("导演", input.director),
    nonEmpty("演员", input.actor),
    nonEmpty("评分", input.score),
    nonEmpty("备注", input.remarks)
  ].filter(Boolean);
  const total = input.epTotal > 0 ? input.epTotal : "?";
  const line = input.lineName ? `，线路「${input.lineName}」` : "";
  const episode = `当前正在看：${input.epName}（第 ${input.epIndex + 1} 集 / 共 ${total} 集${line}）`;
  const intro = (input.content ?? "").trim();
  return [
    "【影片资料】",
    meta.join("\n"),
    "",
    episode,
    intro ? `
【整部剧的简介】
${intro.slice(0, 1200)}` : ""
  ].filter((part) => part !== "").join("\n");
}
function stamp(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function buildVisualUser(input, frames) {
  const blocks = [
    { type: "text", text: buildUser(input) },
    {
      type: "text",
      text: `
【按时间顺序抽取的画面】共 ${frames.length} 帧，每帧前标着它在片中的时间点。`
    }
  ];
  for (const frame of frames) {
    blocks.push({ type: "text", text: `[${stamp(frame.t)}]` });
    blocks.push({
      type: "image_url",
      // detail:'low' 会先缩到 512×512 再推理，省钱也更快；这些图本来就只有 512 宽
      image_url: { url: `data:image/jpeg;base64,${frame.b64}`, detail: "low" }
    });
  }
  return blocks;
}
function explainStatus(status, detail) {
  if (status === 401) return "DeepSeek 说这个 API Key 不对（401）。去「设置 → AI 总结」里检查一下。";
  if (status === 402) return "DeepSeek 账户余额不足（402），去 platform.deepseek.com 充值后再试。";
  if (status === 404) return `模型名可能不对（404）。${detail}`;
  if (status === 413) return "这次传的画面太多了，接口拒收（413）。把「抽帧间隔」调大一点再试。";
  if (status === 429) return "请求太频繁被限流了（429），等一会儿再试。";
  if (status >= 500) return `DeepSeek 服务端出错（HTTP ${status}），稍后再试。`;
  return `DeepSeek 返回了 HTTP ${status}。${detail}`;
}
async function loadConfig() {
  const settings = await getSettings();
  const apiKey = (settings.ai?.apiKey ?? "").trim();
  if (!apiKey) {
    throw new Error("还没有配置 DeepSeek API Key。去「设置 → AI 总结」里填一下就能用了。");
  }
  const model = (settings.ai?.model ?? "").trim() || DEFAULT_MODEL;
  const base = ((settings.ai?.baseUrl ?? "").trim() || OFFICIAL_BASE).replace(/\/+$/, "");
  return { apiKey, model, base, url: `${base}/chat/completions` };
}
async function callDeepSeek(cfg, opts) {
  const startedAt = Date.now();
  let res;
  try {
    res = await chromiumRequest(cfg.url, {
      method: "POST",
      timeoutMs: opts.timeout,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: "system", content: opts.system },
          { role: "user", content: opts.user }
        ],
        // 写摘要不需要思维链：关掉它，快很多也便宜很多
        thinking: { type: "disabled" },
        max_tokens: opts.maxTokens,
        stream: false
      })
    });
  } catch (err) {
    const e = err;
    if (e.name === "AbortError") {
      throw new Error(
        `等 DeepSeek 回复超过 ${Math.round(opts.timeout / 1e3)} 秒，先不等了。可以再点一次重试。`
      );
    }
    throw new Error(`连不上 ${cfg.base}：${e.message}。检查网络，或者系统代理是不是开着但没跑起来。`);
  }
  const raw = res.buffer.toString("utf-8");
  let json = {};
  try {
    json = JSON.parse(raw);
  } catch {
  }
  if (!res.ok) {
    const detail = (json.error?.message ?? raw.slice(0, 200)).trim();
    throw new Error(explainStatus(res.status, detail));
  }
  const text = json.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) {
    throw new Error("DeepSeek 这次没返回任何内容，再点一次试试。");
  }
  return {
    text,
    model: cfg.model,
    ms: Date.now() - startedAt,
    usage: json.usage ? {
      prompt: json.usage.prompt_tokens ?? 0,
      completion: json.usage.completion_tokens ?? 0,
      total: json.usage.total_tokens ?? 0
    } : void 0
  };
}
async function summarizeEpisode(input) {
  const cfg = await loadConfig();
  return callDeepSeek(cfg, {
    system: SYSTEM_TEXT,
    user: buildUser(input),
    maxTokens: 900,
    timeout: TIMEOUT$1
  });
}
async function summarizeEpisodeVisual(input, frames) {
  const usable = frames.filter((f) => typeof f?.b64 === "string" && f.b64.length > 64).slice(0, MAX_FRAMES);
  if (!usable.length) return summarizeEpisode(input);
  const cfg = await loadConfig();
  return callDeepSeek(cfg, {
    system: SYSTEM_VISUAL,
    user: buildVisualUser(input, usable),
    maxTokens: 1600,
    // 帧多了以后上传 + 推理都慢，按帧数把超时放宽
    timeout: Math.min(VISUAL_TIMEOUT + usable.length * 1e3, 3e5)
  });
}
const SKIP = /(解说|演员|明星|资讯|新闻|预告|花絮|伦理|福利|写真|片花|榜单)/;
const BUCKETS = [
  { name: "电影", re: /电影|影院/ },
  { name: "短剧", re: /短剧|微剧|竖屏/ },
  { name: "纪录片", re: /纪录|记录|纪实/ },
  { name: "动漫", re: /动漫|动画|番剧|漫画|漫剧/ },
  { name: "综艺", re: /综艺|真人秀|脱口秀/ },
  { name: "体育", re: /体育|赛事|足球|篮球|台球/ },
  { name: "少儿", re: /少儿|儿童|亲子|幼教|益智/ },
  { name: "电视剧", re: /电视剧|连续剧|电视|剧集|国产剧|美剧|韩剧|日剧|港剧|台剧|泰剧/ }
];
const ORDER = ["电影", "电视剧", "动漫", "综艺", "纪录片", "短剧", "体育", "少儿"];
const LEAF_FOLLOWS_PARENT = [
  { leaf: /^动画片$/, parent: /电影/, bucket: "电影" }
];
const SUBS = {
  电影: [
    { name: "动作", re: /动作/ },
    { name: "喜剧", re: /喜剧/ },
    { name: "爱情", re: /爱情/ },
    { name: "科幻", re: /科幻/ },
    { name: "恐怖", re: /恐怖|惊悚/ },
    { name: "剧情", re: /剧情/ },
    { name: "战争", re: /战争/ },
    { name: "动画", re: /动画|动漫/ }
  ],
  电视剧: [
    { name: "国产", re: /国产|大陆/ },
    { name: "香港", re: /香港|港澳|港剧/ },
    { name: "台湾", re: /台湾|台剧/ },
    { name: "韩国", re: /韩国|韩剧/ },
    { name: "日本", re: /日本|日剧/ },
    { name: "欧美", re: /欧美|美剧/ },
    { name: "泰国", re: /泰国|泰剧/ },
    { name: "海外", re: /海外|其他/ }
  ],
  动漫: [
    { name: "国产", re: /国产|中国/ },
    { name: "日本", re: /日本|日韩/ },
    { name: "欧美", re: /欧美/ },
    { name: "港台", re: /港台/ },
    { name: "海外", re: /海外/ },
    { name: "动画电影", re: /电影/ },
    { name: "动画片", re: /动画片/ }
  ],
  综艺: [
    { name: "大陆", re: /大陆|国产/ },
    { name: "港台", re: /港台/ },
    { name: "日韩", re: /日韩/ },
    { name: "欧美", re: /欧美/ }
  ],
  体育: [
    { name: "足球", re: /足球/ },
    { name: "篮球", re: /篮球/ },
    { name: "网球", re: /网球/ },
    { name: "台球", re: /台球|斯诺克/ },
    { name: "其他", re: /其他|综合/ }
  ],
  短剧: [
    { name: "擦边短剧", re: /擦边/ },
    { name: "古装仙侠", re: /古装|仙侠/ },
    { name: "现代都市", re: /现代|都市/ },
    { name: "穿越年代", re: /穿越|年代/ },
    { name: "言情总裁", re: /言情|总裁/ },
    { name: "重生民国", re: /重生|民国/ },
    { name: "反转爽剧", re: /反转|爽剧/ },
    { name: "脑洞悬疑", re: /脑洞|悬疑/ },
    { name: "短剧", re: /短剧|微剧|竖屏/ }
  ],
  纪录片: [{ name: "纪录片", re: /纪录|记录|纪实/ }]
};
const HIDDEN_CAT_RE = /(理论|伦理|情色|成人|福利)/;
function isHiddenCat(name) {
  return HIDDEN_CAT_RE.test(String(name ?? ""));
}
const CLASS_TTL = 10 * 60 * 1e3;
const CLASS_FAIL_TTL = 60 * 1e3;
const BROWSE_SITE_COOLDOWN_MS = 90 * 1e3;
const HOME_FAIL_TTL = 60 * 1e3;
const classCache = /* @__PURE__ */ new Map();
const classFailCache = /* @__PURE__ */ new Map();
const browseSiteCooldown = /* @__PURE__ */ new Map();
const homeFailCooldown = /* @__PURE__ */ new Map();
const browsePageCache = /* @__PURE__ */ new Map();
const BROWSE_CACHE_TTL = 5 * 60 * 1e3;
const inflight = /* @__PURE__ */ new Map();
let categoryGeneration = 0;
function clearCategoryCache() {
  classCache.clear();
  classFailCache.clear();
  browseSiteCooldown.clear();
  searchFailCooldown.clear();
  browsePageCache.clear();
  inflight.clear();
  categoryGeneration++;
}
function str(value) {
  return value === void 0 || value === null ? "" : String(value).trim();
}
function normalizeClasses(raw) {
  return asArray(raw).map((item) => ({
    id: str(item.type_id ?? item.id ?? item.tid),
    name: str(item.type_name ?? item.name ?? item.title),
    pid: str(item.type_pid ?? item.pid ?? "0") || "0"
  })).filter((c) => c.id && c.name);
}
function leafIds(classes, rootId) {
  const children = classes.filter((c) => c.pid === rootId);
  if (!children.length) return [rootId];
  return children.flatMap((c) => leafIds(classes, c.id));
}
function bucketOf(name) {
  if (!name || SKIP.test(name)) return null;
  for (const { name: bucket, re } of BUCKETS) if (re.test(name)) return bucket;
  return null;
}
function subOf(bucket, leafName) {
  for (const { name, re } of SUBS[bucket] ?? []) if (re.test(leafName)) return name;
  return leafName;
}
function ancestry(leaf, byId) {
  const chain = [];
  let cur = leaf;
  for (let depth = 0; cur && depth < 8; depth++) {
    chain.push(cur);
    if (cur.pid === "0") break;
    cur = byId.get(cur.pid);
  }
  return chain;
}
function collectLeaves(classes) {
  const byId = new Map(classes.map((c) => [c.id, c]));
  const parents = new Set(classes.filter((c) => c.pid !== "0").map((c) => c.pid));
  const leaves = [];
  for (const leaf of classes) {
    if (parents.has(leaf.id)) continue;
    const chain = ancestry(leaf, byId);
    if (chain.some((c) => SKIP.test(c.name))) continue;
    let bucket = chain.map((c) => bucketOf(c.name)).find((b) => Boolean(b));
    const follow = LEAF_FOLLOWS_PARENT.find(
      (r) => r.leaf.test(leaf.name) && chain.some((c) => r.parent.test(c.name))
    );
    if (follow) bucket = follow.bucket;
    if (!bucket) continue;
    const sub = subOf(bucket, leaf.name);
    const rules = SUBS[bucket] ?? [];
    const at = rules.findIndex((r) => r.name === sub);
    leaves.push({ id: leaf.id, bucket, sub, order: at < 0 ? rules.length : at });
  }
  return leaves;
}
async function loadClasses(site) {
  const cached = classCache.get(site.key);
  if (cached && Date.now() - cached.at < CLASS_TTL) return cached.classes;
  const failedAt = classFailCache.get(site.key);
  if (failedAt && Date.now() - failedAt < CLASS_FAIL_TTL) return [];
  const pending = inflight.get(site.key);
  if (pending) return pending;
  const gen = categoryGeneration;
  const task = (async () => {
    try {
      const url = buildCmsUrl(site, { ac: "list" });
      const text = await fetchText(url, { header: await resolveHeader(site, url), timeout: 5 });
      const payload = parseLooseJson(text);
      if (!isCmsOk(payload)) {
        if (gen === categoryGeneration) classFailCache.set(site.key, Date.now());
        return [];
      }
      const classes = normalizeClasses(payload.class);
      if (gen === categoryGeneration) {
        classCache.set(site.key, { at: Date.now(), classes });
        classFailCache.delete(site.key);
      }
      return classes;
    } catch {
      if (gen === categoryGeneration) classFailCache.set(site.key, Date.now());
      return [];
    } finally {
      inflight.delete(site.key);
    }
  })();
  inflight.set(site.key, task);
  return task;
}
async function listCategories() {
  const settings = await getSettings();
  const testMode = Boolean(settings.testMode);
  const sites = (await getSites()).filter((s) => s.enabled && (s.type === 3 || s.type === 4));
  const trees = await Promise.all(
    sites.map(async (site) => ({ site, classes: await loadClasses(site) }))
  );
  const grouped = /* @__PURE__ */ new Map();
  for (const { site, classes } of trees) {
    for (const leaf of collectLeaves(classes)) {
      if (!testMode && (isHiddenCat(leaf.bucket) || isHiddenCat(leaf.sub))) continue;
      const subs = grouped.get(leaf.bucket) ?? /* @__PURE__ */ new Map();
      grouped.set(leaf.bucket, subs);
      const sitesOfSub = subs.get(leaf.sub) ?? /* @__PURE__ */ new Map();
      subs.set(leaf.sub, sitesOfSub);
      const entry = sitesOfSub.get(site.key) ?? { name: site.name, ids: /* @__PURE__ */ new Set(), order: leaf.order };
      for (const id of leafIds(classes, leaf.id)) entry.ids.add(id);
      sitesOfSub.set(site.key, entry);
    }
  }
  const buckets = [];
  for (const [bucket, subs] of grouped) {
    const list = [];
    for (const [name, sitesOfSub] of subs) {
      const sitesOf = [...sitesOfSub.entries()].filter(([, v]) => v.ids.size).map(([siteKey, v]) => ({ siteKey, siteName: v.name, typeIds: [...v.ids] }));
      if (!sitesOf.length) continue;
      list.push({ name, sites: sitesOf, order: Math.min(...[...sitesOfSub.values()].map((v) => v.order)) });
    }
    list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "zh-CN"));
    if (list.length) buckets.push({ name: bucket, subs: list.map(({ name, sites: s }) => ({ name, sites: s })) });
  }
  const byName = new Map(buckets.map((b) => [b.name, b]));
  const known = ORDER.filter((n) => byName.has(n)).map((n) => byName.get(n));
  const rest = buckets.filter((b) => !ORDER.includes(b.name)).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return [...known, ...rest];
}
function fail(site, message, ms = 0) {
  return { siteKey: site.key, siteName: site.name, ok: false, ms, message, list: [] };
}
async function browseSite(site, typeIds, page, limit) {
  const coolUntil = browseSiteCooldown.get(site.key) ?? 0;
  if (coolUntil > Date.now()) {
    return { result: fail(site, "暂时跳过（上次超时/异常，稍后自动重试）", 0), pageCount: 0 };
  }
  const started = Date.now();
  try {
    const url = buildCmsBrowseUrl(site, "detail", typeIds, page);
    const text = await fetchText(url, { header: await resolveHeader(site, url), timeout: 5 });
    const ms = Date.now() - started;
    const payload = parseLooseJson(text);
    if (!isCmsOk(payload)) {
      const msg = str(payload?.msg) || "接口返回异常";
      browseSiteCooldown.set(site.key, Date.now() + BROWSE_SITE_COOLDOWN_MS);
      return { result: fail(site, `接口返回异常：${msg}`, ms), pageCount: 0 };
    }
    const body = payload;
    const raw = asArray(body.list);
    const list = raw.slice(0, limit).map((item) => cmsItemToVod(item, site));
    const reported = Number(body.pagecount);
    const pageCount = Number.isFinite(reported) && reported > 0 ? reported : list.length ? page + 1 : page;
    if (!list.length) return { result: fail(site, "这个分类下没有返回内容", ms), pageCount };
    browseSiteCooldown.delete(site.key);
    return {
      result: {
        siteKey: site.key,
        siteName: site.name,
        ok: true,
        ms,
        message: `返回 ${list.length} 条`,
        list
      },
      pageCount
    };
  } catch (err) {
    browseSiteCooldown.set(site.key, Date.now() + BROWSE_SITE_COOLDOWN_MS);
    return { result: fail(site, err.message, Date.now() - started), pageCount: 0 };
  }
}
function interleave(lists) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const depth = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < depth; i++) {
    for (const list of lists) {
      const vod = list[i];
      if (!vod || seen.has(vod.vod_id)) continue;
      seen.add(vod.vod_id);
      out.push(vod);
    }
  }
  return out;
}
async function browseCategory(bucket, sub = "", page = 1) {
  const settings = await getSettings();
  const testMode = Boolean(settings.testMode);
  if (!testMode && (isHiddenCat(bucket) || isHiddenCat(sub))) {
    throw new Error("当前未开放该分类");
  }
  const cacheKey = `${testMode ? 1 : 0}::${bucket}::${sub}::${page}`;
  const cached = browsePageCache.get(cacheKey);
  if (cached && Date.now() - cached.at < BROWSE_CACHE_TTL) {
    return cached.data;
  }
  const categories = await listCategories();
  const target = categories.find((c) => c.name === bucket);
  if (!target) throw new Error(`没有找到「${bucket}」这个分类`);
  const picked = sub ? target.subs.filter((s) => s.name === sub) : target.subs;
  if (!picked.length) throw new Error(`「${bucket}」下没有「${sub}」这个子分类`);
  const limit = 24;
  const all = await getSites();
  const byKey = new Map(all.map((s) => [s.key, s]));
  const jobs = [];
  if (!sub) {
    // 「全部」模式每个站点只取 1 个代表性子分类并合并其 typeIds，避免 10+ 站点 × 8 子分类瞬间发出上百请求
    const seenSites = /* @__PURE__ */ new Map();
    for (const s of picked) {
      for (const entry of s.sites) {
        const site = byKey.get(entry.siteKey);
        if (!site) continue;
        let slot = seenSites.get(entry.siteKey);
        if (!slot) {
          slot = { siteKey: entry.siteKey, siteName: entry.siteName, site, ids: new Set() };
          seenSites.set(entry.siteKey, slot);
        }
        for (const id of entry.typeIds) {
          if (slot.ids.size < 1) slot.ids.add(id);
        }
      }
    }
    for (const slot of seenSites.values()) {
      jobs.push({ siteKey: slot.siteKey, siteName: slot.siteName, site: slot.site, ids: [...slot.ids] });
    }
  } else {
    for (const s of picked) {
      for (const entry of s.sites) {
        const site = byKey.get(entry.siteKey);
        if (site) jobs.push({ siteKey: entry.siteKey, siteName: entry.siteName, site, ids: entry.typeIds });
      }
    }
  }
  const concurrency = Math.max(4, Math.min(20, settings.concurrency ?? 10));
  const pages = new Array(jobs.length);
  let cursor = 0;
  const worker = async () => {
    for (; ; ) {
      const index = cursor++;
      if (index >= jobs.length) return;
      const job = jobs[index];
      pages[index] = await browseSite(job.site, job.ids, page, limit);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));
  const perSite = /* @__PURE__ */ new Map();
  for (let i = 0; i < jobs.length; i++) {
    const slot = perSite.get(jobs[i].siteKey) ?? { siteName: jobs[i].siteName, results: [] };
    slot.results.push(pages[i].result);
    perSite.set(jobs[i].siteKey, slot);
  }
  const results = [];
  const siteDepth = [];
  for (const [siteKey, slot] of perSite) {
    const ok = slot.results.filter((r) => r.ok);
    const list = interleave(ok.map((r) => testMode ? r.list : r.list.filter((v) => !isHiddenCat(v?.type_name)))).slice(0, limit);
    if (!list.length) {
      results.push(
        slot.results.find((r) => !r.ok) ?? {
          siteKey,
          siteName: slot.siteName,
          ok: false,
          ms: 0,
          message: "这个分类下没有返回内容",
          list: []
        }
      );
      continue;
    }
    const depths = jobs.map((job, i) => job.siteKey === siteKey ? pages[i].pageCount : 0).filter((n) => n > 0);
    if (depths.length) siteDepth.push(Math.min(...depths));
    results.push({
      siteKey,
      siteName: slot.siteName,
      ok: true,
      ms: Math.max(...slot.results.map((r) => r.ms)),
      message: `返回 ${list.length} 条`,
      list
    });
  }
  const pageCount = Math.max(page, ...siteDepth);
  const out = { page, pageCount, bucket, sub, results };
  if (results.some((r) => r.ok && r.list.length > 0)) {
    browsePageCache.set(cacheKey, { at: Date.now(), data: out });
    if (browsePageCache.size > 80) {
      const oldest = browsePageCache.keys().next().value;
      if (oldest) browsePageCache.delete(oldest);
    }
  }
  return out;
}
const LIMIT = 24;
const TTL$1 = 10 * 60 * 1e3;
const ERROR_TTL = 60 * 1e3;
function matchSite(sites, ref) {
  const want = ref.trim();
  if (!want) return void 0;
  const lower = want.toLowerCase();
  return sites.find((s) => s.key === want) ?? sites.find((s) => s.name === want) ?? sites.find((s) => s.key.toLowerCase() === lower || s.name.toLowerCase() === lower) ?? sites.find((s) => s.name.includes(want) || want.includes(s.name));
}
function isCms(site) {
  return (site.type === 3 || site.type === 4) && site.enabled && !site.unsupported && !!site.api;
}
async function buildPlan() {
  const sites = (await getSites()).filter((s) => s.enabled);
  const sources = await listSources();
  const plans = [];
  const missing = [];
  const seen = /* @__PURE__ */ new Set();
  for (const source of sources) {
    if (!source.enabled) continue;
    const sections = getParsed(source.id)?.home?.sections ?? [];
    for (const raw of sections) {
      const title = String(raw?.title ?? "").trim();
      const ref = String(raw?.site ?? "").trim();
      if (!title && !ref) continue;
      const site = matchSite(sites, ref);
      if (!site) {
        missing.push({
          key: `missing:${source.id}:${ref}`,
          title: title || ref,
          origin: "config",
          items: [],
          error: `配置里写的影视源「${ref}」不在当前已启用的源里`
        });
        continue;
      }
      if (!isCms(site)) {
        missing.push({
          key: `unsupported:${source.id}:${site.key}`,
          title: title || site.name,
          origin: "config",
          siteKey: site.key,
          siteName: site.name,
          items: [],
          error: `${site.name} 不是苹果CMS 类型，首页内容位暂时只支持这类源`
        });
        continue;
      }
      const typeId = raw?.typeId === void 0 || raw?.typeId === "" ? void 0 : String(raw.typeId);
      const key = `${site.key}::${typeId ?? "latest"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      plans.push({
        key,
        title: title || (typeId ? `${site.name} · ${typeId}` : `${site.name} · 最近更新`),
        origin: "config",
        site,
        typeId
      });
    }
  }
  if (!plans.length) {
    for (const site of sites) {
      if (!isCms(site)) continue;
      plans.push({
        key: `${site.key}::latest`,
        title: `${site.name} · 最近更新`,
        origin: "default",
        site
      });
    }
  }
  return { plans, missing };
}
async function loadSection(plan) {
  const base = {
    key: plan.key,
    title: plan.title,
    origin: plan.origin,
    siteKey: plan.site.key,
    siteName: plan.site.name
  };
  try {
    const coolUntil = homeFailCooldown.get(plan.site.key) ?? 0;
    if (coolUntil > Date.now()) {
      return { ...base, items: [], error: "站点暂时跳过（上次超时/异常，稍后自动重试）" };
    }
    const url = plan.typeId ? buildCmsBrowseUrl(plan.site, "detail", [plan.typeId], 1) : buildCmsUrl(plan.site, { ac: "detail", pg: 1 });
    const text = await fetchText(url, { header: await resolveHeader(plan.site, url), timeout: 5 });
    const payload = parseLooseJson(text);
    if (!isCmsOk(payload)) {
      const msg = String(payload?.msg ?? "") || "code 非成功";
      homeFailCooldown.set(plan.site.key, Date.now() + HOME_FAIL_TTL);
      return { ...base, items: [], error: `接口返回异常：${msg}` };
    }
    const testMode = Boolean((await getSettings()).testMode);
    const items = asArray(payload?.list).slice(0, LIMIT).map((item) => cmsItemToVod(item, plan.site)).filter((v) => testMode || !isHiddenCat(v?.type_name));
    if (!items.length) return { ...base, items: [], error: "这一个内容位没有返回数据" };
    homeFailCooldown.delete(plan.site.key);
    return { ...base, items };
  } catch (err) {
    homeFailCooldown.set(plan.site.key, Date.now() + HOME_FAIL_TTL);
    return { ...base, items: [], error: err.message };
  }
}
let cache$1 = null;
async function listHomeSections(force = false) {
  const { plans, missing } = await buildPlan();
  const sig = plans.map((p) => p.key).join("|");
  if (!force && cache$1 && cache$1.sig === sig) {
    const age = Date.now() - cache$1.at;
    const limit = cache$1.sections.some((s) => s.error) ? ERROR_TTL : TTL$1;
    if (age < limit) return [...cache$1.sections, ...missing];
  }
  const settings = await getSettings();
  const concurrency = Math.max(1, Math.min(32, settings.concurrency ?? 8));
  const sections = new Array(plans.length);
  let cursor = 0;
  const worker = async () => {
    for (; ; ) {
      const index = cursor++;
      if (index >= plans.length) return;
      sections[index] = await loadSection(plans[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, plans.length) }, () => worker()));
  const filled = sections.filter(Boolean);
  cache$1 = { sig, at: Date.now(), sections: filled };
  return [...filled, ...missing];
}
function clearHomeCache() {
  homeFailCooldown.clear();
  cache$1 = null;
}
const ROOM_URL_RE = /^(huya|douyin):\/\/(\d+)$/i;
function isHttpUrl(url) {
  return /^https?:\/\//i.test((url ?? "").trim());
}
const ADDRESS_RE = /^(https?|rtmp|rtsp|rtp|udp|file|huya|douyin):\/\//i;
function stripDecorator(raw) {
  return raw.replace(/^[\s•·・*\-—]+/, "").replace(/[「」【】《》[\]（）()]/g, "").trim();
}
const GROUP_ALIAS = [
  { re: /^游戏/, name: "游戏赛事" },
  { re: /^影视/, name: "影视轮播" },
  { re: /^咪咕/, name: "咪咕移动" }
];
function normalizeGroup(raw) {
  const name = stripDecorator(raw);
  if (!name) return "其它";
  if (/^(未分组|其他|其它|默认|default|undefined|null)$/i.test(name)) return "其它";
  for (const alias of GROUP_ALIAS) if (alias.re.test(name)) return alias.name;
  return name;
}
function parseM3u(text) {
  const out = [];
  let pending = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const body = line.slice(line.indexOf(":") + 1);
      const comma = body.lastIndexOf(",");
      const attrs = comma >= 0 ? body.slice(0, comma) : body;
      const label = comma >= 0 ? body.slice(comma + 1).trim() : "";
      const pick = (key) => {
        const m = attrs.match(new RegExp(`${key}="([^"]*)"`, "i"));
        return m ? m[1].trim() : "";
      };
      const name = pick("tvg-name") || label;
      pending = {
        name,
        group: pick("group-title"),
        logo: pick("tvg-logo") || void 0
      };
      continue;
    }
    if (line.startsWith("#")) continue;
    if (pending) {
      out.push({
        name: pending.name || line,
        url: line,
        group: normalizeGroup(pending.group),
        logo: pending.logo
      });
      pending = null;
    }
  }
  return out.filter((c) => c.url && c.name);
}
function parseTxt(text) {
  const out = [];
  let group = "其它";
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) continue;
    if (/#genre#?/i.test(line)) {
      group = normalizeGroup(line.split(",")[0]);
      continue;
    }
    if (line.startsWith("#")) continue;
    const idx = line.indexOf(",");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const url = line.slice(idx + 1).trim();
    if (!url) continue;
    if (ADDRESS_RE.test(url)) {
      out.push({ name, url, group });
      continue;
    }
    for (const piece of url.split("#")) {
      const one = piece.trim();
      if (one) out.push({ name, url: one, group });
    }
  }
  return out;
}
function parseLiveContent(text) {
  return /#EXTM3U|#EXTINF/i.test(text) ? parseM3u(text) : parseTxt(text);
}
async function readSource(source, timeout) {
  if (isHttpUrl(source.url)) return fetchText(source.url, { timeout });
  const path = source.url.replace(/^file:\/\/\/?/i, "");
  return promises.readFile(decodeURIComponent(path), "utf8");
}
function mergeChannels(raw) {
  const byName = /* @__PURE__ */ new Map();
  for (const ch of raw) {
    const key = ch.name;
    const hit = byName.get(key);
    if (hit) {
      if (!hit.urls.some((u) => u.url === ch.url)) hit.urls.push({ url: ch.url, source: ch.source });
      if (!hit.logo && ch.logo) hit.logo = ch.logo;
      continue;
    }
    byName.set(key, {
      name: ch.name,
      group: ch.group,
      logo: ch.logo,
      urls: [{ url: ch.url, source: ch.source }]
    });
  }
  const groups = /* @__PURE__ */ new Map();
  for (const ch of byName.values()) {
    let g = groups.get(ch.group);
    if (!g) {
      g = { name: ch.group, channels: [] };
      groups.set(ch.group, g);
    }
    g.channels.push(ch);
  }
  for (const g of groups.values()) g.channels.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return [...groups.values()].sort((a, b) => {
    if (a.name === "其它") return 1;
    if (b.name === "其它") return -1;
    return b.channels.length - a.channels.length || a.name.localeCompare(b.name, "zh-CN");
  });
}
function collectLiveSources(parsed) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const config of parsed) {
    for (const live of config.lives) {
      const url = (live.url ?? "").trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push({ name: live.name || url, url });
    }
  }
  return out;
}
const BUILTIN_LIVE = `游戏赛事,#genre#
danking直播,huya://10188
`;
const BUILTIN_SOURCE = { name: "内置自定义频道", url: "builtin://custom" };
let cache = null;
const TTL = 10 * 60 * 1e3;
let generation = 0;
function clearLiveCache() {
  cache = null;
  generation++;
}
async function loadLive(force = false) {
  if (!force && cache && Date.now() - cache.at < TTL) return cache.result;
  const gen = generation;
  const list = await listSources();
  const parsed = list.filter((s) => s.enabled).map((s) => getParsed(s.id)).filter((p) => Boolean(p));
  const sources = collectLiveSources(parsed);
  const settings = await getSettings();
  const stats = [];
  const all = [];
  const builtin = parseLiveContent(BUILTIN_LIVE);
  for (const ch of builtin) all.push({ ...ch, source: BUILTIN_SOURCE.name });
  stats.push({ ...BUILTIN_SOURCE, channels: builtin.length });
  await Promise.all(
    sources.map(async (source) => {
      try {
        const text = await readSource(source, settings.timeout);
        const channels = parseLiveContent(text);
        if (!channels.length) {
          stats.push({ ...source, channels: 0, error: "没有解析出任何频道，格式可能不兼容" });
          return;
        }
        for (const ch of channels) all.push({ ...ch, source: source.name });
        stats.push({ ...source, channels: channels.length });
      } catch (err) {
        stats.push({ ...source, channels: 0, error: err.message });
      }
    })
  );
  const groups = mergeChannels(all);
  const result = { groups, total: all.length, sources: stats };
  if (gen === generation) cache = { at: Date.now(), result };
  return result;
}
const STORE = "live-health";
const MAX_BYTES = 4096;
const OK_TTL = 30 * 60 * 1e3;
const FAIL_TTL = 5 * 60 * 1e3;
const DEFAULT_TIMEOUT = 6;
const MAX_CONCURRENCY = 8;
const MAX_URLS = 60;
function isFresh(h, now = Date.now()) {
  if (!h?.at) return false;
  return now - h.at < (h.ok ? OK_TTL : FAIL_TTL);
}
async function probeOne(url, timeout, header) {
  const started = Date.now();
  try {
    const res = await chromiumRequest(url, {
      method: "GET",
      timeoutMs: timeout * 1e3,
      maxBytes: MAX_BYTES,
      abortOnHttpError: true,
      headers: { "User-Agent": DEFAULT_UA, Accept: "*/*", ...header }
    });
    if (!res.ok) {
      return { ok: false, ms: Date.now() - started, error: `HTTP ${res.status}` };
    }
    const text = res.buffer.toString("utf-8");
    const ms = Date.now() - started;
    if (!/#EXTM3U/i.test(text)) {
      const type = res.headers["content-type"] ?? "";
      return { ok: false, ms, error: type ? `不是 m3u8（${type.split(";")[0]}）` : "返回的不是 m3u8" };
    }
    const bands = [...text.matchAll(/BANDWIDTH=(\d+)/gi)].map((m) => Number(m[1]));
    const heights = [...text.matchAll(/RESOLUTION=\d+x(\d+)/gi)].map((m) => Number(m[1]));
    return {
      ok: true,
      ms,
      bandwidth: bands.length ? Math.max(...bands) : void 0,
      height: heights.length ? Math.max(...heights) : void 0
    };
  } catch (err) {
    const e = err;
    const why = e.name === "AbortError" ? `超时（${timeout}s）` : e.message || "网络错误";
    return { ok: false, ms: Date.now() - started, error: why };
  }
}
async function pool(items, limit, run) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (; ; ) {
        const i = cursor++;
        if (i >= items.length) return;
        out[i] = await run(items[i]);
      }
    })
  );
  return out;
}
async function getHealth() {
  return readStore(STORE, {});
}
async function clearHealth() {
  writeStore(STORE, {});
  return {};
}
const EPG_CACHE_TTL = 30 * 60 * 1e3;
let epgCache = { url: "", at: 0, map: null };
function epgParseTime(raw) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/.exec(String(raw || "").trim());
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, off] = m;
  const tz = off ? `${off.slice(0, 3)}:${off.slice(3, 5)}` : "+08:00";
  const ts = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${tz}`);
  return Number.isFinite(ts) ? ts : 0;
}
function epgUnescape(s) {
  return String(s || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
function epgNorm(s) {
  return String(s || "").toLowerCase().replace(/\s+/g, "").replace(/(hd|fhd|uhd|4k|高清|超清|频道|台)$/g, "");
}
function parseXmltvLocal(xmlText) {
  const src = String(xmlText || "");
  const idToNames = /* @__PURE__ */ new Map();
  const chRe = /<channel\s+[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let cm;
  while ((cm = chRe.exec(src))) {
    const names = [epgNorm(cm[1])];
    const dnRe = /<display-name[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dm;
    while ((dm = dnRe.exec(cm[2]))) {
      const n = epgNorm(epgUnescape(dm[1]));
      if (n) names.push(n);
    }
    idToNames.set(cm[1], [...new Set(names.filter(Boolean))]);
  }
  const byChan = /* @__PURE__ */ new Map();
  const pRe = /<programme\s+[^>]*start="([^"]+)"[^>]*stop="([^"]+)"[^>]*channel="([^"]+)"[^>]*>([\s\S]*?)<\/programme>/gi;
  let pm;
  while ((pm = pRe.exec(src))) {
    const start = epgParseTime(pm[1]);
    const stop = epgParseTime(pm[2]);
    if (!start || !stop || stop <= start) continue;
    const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(pm[4]);
    const title = tm ? epgUnescape(tm[1]).trim() : "";
    if (!title) continue;
    const keys = idToNames.get(pm[3]) || [epgNorm(pm[3])];
    const item = { start, stop, title };
    for (const k of keys) {
      let arr = byChan.get(k);
      if (!arr) {
        arr = [];
        byChan.set(k, arr);
      }
      arr.push(item);
    }
  }
  for (const arr of byChan.values()) arr.sort((a, b) => a.start - b.start);
  return byChan;
}
async function getEpgForChannel(channelName) {
  const settings = await getSettings();
  const epgUrl = String(settings.epgUrl || "").trim();
  if (!epgUrl || !channelName) return { current: null, next: null };
  try {
    if (!epgCache.map || epgCache.url !== epgUrl || Date.now() - epgCache.at > EPG_CACHE_TTL) {
      const xml = await fetchText(epgUrl, { timeout: 6 });
      epgCache = { url: epgUrl, at: Date.now(), map: parseXmltvLocal(xml) };
    }
    const key = epgNorm(channelName);
    let list = epgCache.map.get(key);
    if (!list) {
      for (const [k, v] of epgCache.map) {
        if (k && (k.includes(key) || key.includes(k))) {
          list = v;
          break;
        }
      }
    }
    if (!list?.length) return { current: null, next: null };
    const nowMs = Date.now();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.start <= nowMs && nowMs < p.stop) return { current: p, next: list[i + 1] || null };
      if (p.start > nowMs) return { current: null, next: p };
    }
    return { current: null, next: null };
  } catch {
    return { current: null, next: null };
  }
}
function buildWebDavAuthHeader(user, pass) {
  const raw = `${user || ""}:${pass || ""}`;
  return "Basic " + Buffer.from(raw, "utf8").toString("base64");
}
async function webdavPut(jsonText) {
  const { webdav } = await getSettings();
  const url = String(webdav?.url || "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("请先填写有效的 WebDAV 备份文件地址（如 https://dav.example.com/tvbox/backup.json）");
  const headers = { "Content-Type": "application/json; charset=utf-8" };
  if (webdav.username || webdav.password) headers.Authorization = buildWebDavAuthHeader(webdav.username, webdav.password);
  const res = await chromiumRequest(url, { method: "PUT", headers, body: String(jsonText || "{}"), timeoutMs: 15e3 });
  if (res.status < 200 || res.status >= 300) throw new Error(`WebDAV 上传失败（HTTP ${res.status}）`);
  return { ok: true, status: res.status };
}
async function webdavGet() {
  const { webdav } = await getSettings();
  const url = String(webdav?.url || "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("请先填写有效的 WebDAV 备份文件地址");
  const headers = {};
  if (webdav.username || webdav.password) headers.Authorization = buildWebDavAuthHeader(webdav.username, webdav.password);
  const res = await chromiumRequest(url, { method: "GET", headers, timeoutMs: 15e3 });
  if (res.status < 200 || res.status >= 300) throw new Error(`WebDAV 拉取失败（HTTP ${res.status}）`);
  return res.buffer.toString("utf8");
}
async function probeLines(urls, options = {}) {
  const settings = await getSettings();
  const store = await getHealth();
  const now = Date.now();
  const unique = [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
  const targets = unique.filter(isHttpUrl);
  const todo = options.force ? targets : targets.filter((u) => !isFresh(store[u], now)).slice(0, MAX_URLS);
  if (todo.length) {
    const timeout = options.timeout ?? Math.min(settings.timeout, DEFAULT_TIMEOUT * 2);
    const rules = (await listSources()).filter((s) => s.enabled).flatMap((s) => getParsed(s.id)?.headers ?? []);
    const outcomes = await pool(
      todo,
      MAX_CONCURRENCY,
      (url) => probeOne(url, timeout, { "User-Agent": settings.userAgent, ...matchHeaderRules(url, rules) })
    );
    for (let i = 0; i < todo.length; i++) {
      const o = outcomes[i];
      store[todo[i]] = {
        ok: o.ok,
        ms: o.ms,
        at: Date.now(),
        ...o.height ? { height: o.height } : {},
        ...o.bandwidth ? { bandwidth: o.bandwidth } : {},
        ...o.error ? { error: o.error } : {}
      };
    }
    writeStore(STORE, store);
  }
  return store;
}
const TIMEOUT = 12e3;
async function fetchRaw(url, headers, timeout = TIMEOUT) {
  try {
    const res = await chromiumRequest(url, {
      method: "GET",
      timeoutMs: timeout,
      headers: { "user-agent": DEFAULT_UA, "accept-language": "zh-CN,zh;q=0.9", ...headers }
    });
    const text = res.buffer.toString("utf-8");
    const cookies = res.setCookies.map((c) => c.split(";")[0]);
    return { text, cookies };
  } catch (err) {
    const e = err;
    if (e.name === "AbortError") throw new Error(`解析超时（${Math.round(timeout / 1e3)}s）`);
    throw new Error(`解析失败：${e.message}`);
  }
}
async function probePlaylist(url, referer) {
  try {
    const { text } = await fetchRaw(url, { referer, accept: "*/*" }, 8e3);
    if (!text.includes("#EXTM3U")) return { ok: false, media: false };
    return { ok: true, media: text.includes("#EXTINF") };
  } catch {
    return { ok: false, media: false };
  }
}
const REFERER_RULES = [
  { re: /huya\.com/i, referer: "https://www.huya.com/", origin: "https://www.huya.com" },
  {
    re: /(douyin|douyincdn|bytefcdn|volccdn|pstatp|ixigua|bytedance|byteimg|snssdk)\.com/i,
    referer: "https://live.douyin.com/",
    origin: "https://live.douyin.com"
  }
];
function headersFor(url) {
  const rule = REFERER_RULES.find((r) => r.re.test(url));
  if (!rule) return null;
  const headers = { Referer: rule.referer };
  if (url.startsWith("https:")) headers.Origin = rule.origin;
  return headers;
}
async function resolveHuya(roomId) {
  const referer = "https://www.huya.com/";
  const { text } = await fetchRaw(
    `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${roomId}`,
    { referer, accept: "application/json, text/plain, */*" }
  );
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("虎牙返回的不是 JSON，接口可能改了");
  }
  const data = json.data;
  if (!data) throw new Error(json.message || "虎牙没有返回房间数据");
  const status = (data.liveStatus ?? "").toUpperCase();
  if (status === "OFF" || status === "") throw new Error("主播当前没有开播");
  if (status === "REPLAY") throw new Error("主播当前没有开播（房间在放录像）");
  const lines = (data.stream?.hls?.multiLine ?? []).filter((l) => /\.m3u8/i.test(l.url ?? ""));
  if (!lines.length) throw new Error("虎牙没有给出 HLS 线路");
  const rank = (t) => t === "HS" ? 0 : t === "AL" ? 2 : 1;
  const ordered = [...lines].sort((a, b) => rank(a.cdnType) - rank(b.cdnType));
  let masterFallback = null;
  for (const line of ordered) {
    const probe = await probePlaylist(line.url, referer);
    if (!probe.ok) continue;
    if (probe.media) return { url: line.url, referer, line: line.cdnType || void 0 };
    if (!masterFallback) masterFallback = line;
  }
  if (masterFallback) {
    return { url: masterFallback.url, referer, line: masterFallback.cdnType || void 0 };
  }
  throw new Error(`虎牙给了 ${lines.length} 条线路，但没有一条能拉下来`);
}
async function resolveDouyin(webRid) {
  const referer = "https://live.douyin.com/";
  const home = await fetchRaw("https://live.douyin.com/", { accept: "text/html" });
  const cookie = home.cookies.join("; ");
  const query = "aid=6383&app_name=douyin_web&live_id=1&device_platform=web&language=zh-CN&enter_from=web_live&cookie_enabled=true&screen_width=1920&screen_height=1080&browser_language=zh-CN&browser_platform=Win32&browser_name=Chrome&browser_version=126.0.0.0";
  const { text } = await fetchRaw(
    `https://live.douyin.com/webcast/room/web/enter/?${query}&web_rid=${webRid}`,
    { referer: `${referer}${webRid}`, cookie, accept: "application/json, text/plain, */*" }
  );
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("抖音返回的不是 JSON，可能需要签名参数了");
  }
  const room = json.data?.data?.[0];
  if (!room) throw new Error("抖音没有返回房间数据，房间号可能不对");
  const status = Number(room.status ?? 0);
  if (status === 4) throw new Error("主播当前没有开播（本场已结束）");
  if (status !== 2) throw new Error("主播当前没有开播");
  const map = room.stream_url?.hls_pull_url_map ?? {};
  const pick = ["FULL_HD1", "HD1", "SD1", "SD2"].map((k) => map[k]).find(Boolean) ?? Object.values(map)[0];
  if (!pick) throw new Error("抖音没有给出 HLS 线路");
  return { url: pick, referer, line: room.owner?.nickname || void 0 };
}
async function resolveRoomUrl(raw) {
  const url = (raw ?? "").trim();
  const m = url.match(ROOM_URL_RE);
  if (!m) throw new Error(`不认识的房间地址：${url}`);
  const [, platform, roomId] = m;
  return platform.toLowerCase() === "huya" ? resolveHuya(roomId) : resolveDouyin(roomId);
}
const FAVORITES = "favorites";
const HISTORY = "history";
const MAX_HISTORY = 200;
const itemKey = (siteKey, vodId) => `${siteKey}::${vodId}`;
async function readFavorites() {
  const list = await readStore(FAVORITES, []);
  return Array.isArray(list) ? list : [];
}
async function readHistory() {
  const list = await readStore(HISTORY, []);
  return Array.isArray(list) ? list : [];
}
async function listFavorites() {
  const list = await readFavorites();
  return [...list].sort((a, b) => b.addedAt - a.addedAt);
}
function normalizeName(name) {
  const key = name.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  return key || name.trim().toLowerCase();
}
async function listHistory() {
  const list = await readHistory();
  const groups = /* @__PURE__ */ new Map();
  for (const item of list) {
    const key = normalizeName(item.name);
    const found = groups.get(key);
    if (found) found.items.push(item);
    else groups.set(key, { key, name: item.name, pic: item.pic, items: [item], updatedAt: item.updatedAt });
  }
  const out = [...groups.values()];
  for (const g of out) {
    g.items.sort((a, b) => b.updatedAt - a.updatedAt);
    g.name = g.items[0].name;
    g.pic = g.items[0].pic ?? g.items.find((i) => i.pic)?.pic;
    g.updatedAt = g.items[0].updatedAt;
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
async function getLibrary() {
  const [favorites, history] = await Promise.all([listFavorites(), listHistory()]);
  return { favorites, history };
}
async function toggleFavorite(input) {
  const key = itemKey(input.siteKey, input.vodId);
  const list = await readFavorites();
  const idx = list.findIndex((f) => itemKey(f.siteKey, f.vodId) === key);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeStore(FAVORITES, list);
    return { favorited: false };
  }
  list.push({ ...input, addedAt: Date.now() });
  writeStore(FAVORITES, list);
  return { favorited: true };
}
async function removeFavorite(key) {
  const list = await readFavorites();
  writeStore(
    FAVORITES,
    list.filter((f) => itemKey(f.siteKey, f.vodId) !== key)
  );
}
async function clearFavorites() {
  writeStore(FAVORITES, []);
}
async function recordHistory(input) {
  const key = itemKey(input.siteKey, input.vodId);
  const list = await readHistory();
  const idx = list.findIndex((h) => itemKey(h.siteKey, h.vodId) === key);
  const prev = idx >= 0 ? list[idx] : void 0;
  let next = { ...input, updatedAt: Date.now() };
  if (prev && prev.lineIndex === input.lineIndex && prev.epIndex === input.epIndex) {
    const known = input.duration > 0;
    next = {
      ...next,
      position: known ? input.position : prev.position,
      duration: known ? input.duration : prev.duration
    };
  }
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(next);
  const trimmed = list.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_HISTORY);
  writeStore(HISTORY, trimmed);
}
async function removeHistoryGroup(key) {
  const list = await readHistory();
  writeStore(
    HISTORY,
    list.filter((h) => normalizeName(h.name) !== key)
  );
}
async function clearHistory() {
  writeStore(HISTORY, []);
}
const PROBE_TARGET = "https://www.example.com";
const CONNECT_TIMEOUT = 800;
const PROXY_CHECK_TTL = 5e3;
const IFACE_CACHE_TTL = 15e3;
const DNS_CACHE_TTL = 5 * 60 * 1e3;
const ROUTE_CACHE_TTL = 10 * 60 * 1e3;
const VIRTUAL_IFACE_RE = /(tun|tap|wintun|utun|meta|clash|flclash|mihomo|v2ray|sing|xray|nekoray|wireguard|tailscale|zerotier|vmware|vmnet|virtualbox|vbox|hyper-v|wsl|loopback|nord|express|proton|mullvad|surfshark|adguard)/i;
const proxyState = {
  configuredMode: "auto",
  customUrl: "",
  effectiveMode: "direct",
  systemChain: [],
  systemTargets: [],
  systemReachable: false,
  physicalIp: null,
  lastSig: "",
  checkedAt: 0,
  detail: "未初始化"
};
let proxyCheckInflight = null;
let systemSessionRef = null;
let systemProbeSessionRef = null;
let smartProxyServer = null;
let smartProxyPort = 0;
let smartProxyStartPromise = null;
let ifaceCache = { ip: null, at: 0 };
let ifaceInflight = null;
const dnsCache = /* @__PURE__ */ new Map();
const dnsInflight = /* @__PURE__ */ new Map();
const hostRouteCache = /* @__PURE__ */ new Map();
function attachHeaderHook(ses) {
  ses.webRequest.onBeforeSendHeaders(
    { urls: ["*://*/*"] },
    (details, callback) => {
      const extra = headersFor(details.url);
      if (extra) Object.assign(details.requestHeaders, extra);
      callback({ requestHeaders: details.requestHeaders });
    }
  );
}
function getSystemSession() {
  if (!systemSessionRef) {
    systemSessionRef = electron.session.fromPartition("tvbox-system", { cache: false });
    void systemSessionRef.setProxy({ mode: "system" }).catch(() => void 0);
    attachHeaderHook(systemSessionRef);
  }
  return systemSessionRef;
}
function getSystemProbeSession() {
  if (!systemProbeSessionRef) {
    systemProbeSessionRef = electron.session.fromPartition("tvbox-system-probe", { cache: false });
    void systemProbeSessionRef.setProxy({ mode: "system" }).catch(() => void 0);
  }
  return systemProbeSessionRef;
}
function isFakeOrReservedIpv4(ip) {
  if (!ip) return true;
  if (ip.startsWith("127.") || ip.startsWith("169.254.") || ip.startsWith("0.")) return true;
  if (ip.startsWith("198.18.") || ip.startsWith("198.19.")) return true;
  return false;
}
function isPrivateOrLoopback(host) {
  const h = (host ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h === "::1" || h.endsWith(".local")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}
function buildIpToIfaceMap() {
  const map = /* @__PURE__ */ new Map();
  const nets = node_os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && !addr.internal) {
        map.set(addr.address, name);
      }
    }
  }
  return map;
}
async function detectPhysicalLocalIpNow() {
  const ipToName = buildIpToIfaceMap();
  const routeOut = await new Promise((resolve) => {
    node_child_process.execFile("route", ["print", "-4"], { windowsHide: true, timeout: 3e3 }, (err, stdout) => {
      resolve(err ? "" : String(stdout ?? ""));
    });
  });
  const candidates = [];
  for (const rawLine of routeOut.split(/\r?\n/)) {
    const m = rawLine.match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\S+)\s+(\S+)\s+(\d+)\s*$/);
    if (!m) continue;
    const ifaceIp = m[2];
    const metric = Number(m[3]);
    if (isFakeOrReservedIpv4(ifaceIp)) continue;
    const name = ipToName.get(ifaceIp) ?? "";
    if (name && VIRTUAL_IFACE_RE.test(name)) continue;
    candidates.push({ ip: ifaceIp, metric: Number.isFinite(metric) ? metric : 9999 });
  }
  candidates.sort((a, b) => a.metric - b.metric);
  if (candidates.length) return candidates[0].ip;
  for (const [ip, name] of ipToName.entries()) {
    if (isFakeOrReservedIpv4(ip)) continue;
    if (VIRTUAL_IFACE_RE.test(name)) continue;
    return ip;
  }
  return null;
}
async function getPhysicalLocalIp(force = false) {
  if (!force && ifaceCache.at > 0 && Date.now() - ifaceCache.at < IFACE_CACHE_TTL) {
    return ifaceCache.ip;
  }
  if (!force && ifaceInflight) return ifaceInflight;
  const task = detectPhysicalLocalIpNow().then((ip) => {
    ifaceCache = { ip, at: Date.now() };
    proxyState.physicalIp = ip;
    return ip;
  }).catch(() => ifaceCache.ip).finally(() => {
    if (ifaceInflight === task) ifaceInflight = null;
  });
  ifaceInflight = task;
  return task;
}
function queryDohOnce(dohIp, dohHost, domain, localIp, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let raw = null;
    let tlsSock = null;
    const done = (err, ips) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        tlsSock?.destroy();
      } catch {
      }
      try {
        raw?.destroy();
      } catch {
      }
      if (err) reject(err);
      else resolve(ips);
    };
    const timer = setTimeout(() => done(new Error("DoH timeout")), timeoutMs);
    raw = node_net.connect({
      host: dohIp,
      port: 443,
      ...localIp ? { localAddress: localIp } : {}
    });
    raw.on("error", (err) => done(err));
    raw.on("connect", () => {
      tlsSock = node_tls.connect({ socket: raw, servername: dohHost }, () => {
        tlsSock.write(
          `GET /resolve?name=${encodeURIComponent(domain)}&type=A HTTP/1.1\r\nHost: ${dohHost}\r\nAccept: application/dns-json\r\nConnection: close\r\n\r\n`
        );
      });
      const chunks = [];
      tlsSock.on("data", (c) => chunks.push(c));
      tlsSock.on("error", (err) => done(err));
      tlsSock.on("end", () => {
        try {
          const text = Buffer.concat(chunks).toString("utf8");
          const sep = text.indexOf("\r\n\r\n");
          const body = sep >= 0 ? text.slice(sep + 4) : text;
          const json = JSON.parse(body);
          const ips = (json.Answer ?? []).filter((a) => a.type === 1 && typeof a.data === "string" && !isFakeOrReservedIpv4(a.data)).map((a) => a.data);
          done(null, ips);
        } catch (err) {
          done(err);
        }
      });
    });
  });
}
async function dohResolve(hostname) {
  const clean = (hostname ?? "").trim().replace(/^\[|\]$/g, "");
  if (!clean) return [];
  if (node_net.isIP(clean)) return [clean];
  if (isPrivateOrLoopback(clean)) {
    const res = await node_dns.promises.lookup(clean, { family: 4 }).catch(() => null);
    return res?.address ? [res.address] : ["127.0.0.1"];
  }
  const cached = dnsCache.get(clean);
  if (cached && cached.expiresAt > Date.now()) return cached.ips;
  const inflight2 = dnsInflight.get(clean);
  if (inflight2) return inflight2;
  const task = (async () => {
    const localIp = await getPhysicalLocalIp();
    let ips = [];
    try {
      ips = await queryDohOnce("223.5.5.5", "dns.alidns.com", clean, localIp, 2500);
    } catch {
    }
    if (!ips.length) {
      try {
        ips = await queryDohOnce("1.12.12.12", "doh.pub", clean, localIp, 2500);
      } catch {
      }
    }
    if (!ips.length) {
      try {
        const looked = await node_dns.promises.lookup(clean, { family: 4, all: true });
        ips = looked.map((x) => x.address).filter((ip) => !isFakeOrReservedIpv4(ip));
      } catch {
      }
    }
    if (ips.length) {
      dnsCache.set(clean, { ips, expiresAt: Date.now() + DNS_CACHE_TTL });
    }
    return ips;
  })().finally(() => {
    dnsInflight.delete(clean);
  });
  dnsInflight.set(clean, task);
  return task;
}
function connectSingleTcp(host, port, localIp, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = node_net.connect({
      host,
      port,
      ...localIp ? { localAddress: localIp } : {}
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
      }
      reject(new Error(`TCP timeout ${host}:${port}`));
    }, timeoutMs);
    sock.once("connect", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.setNoDelay(true);
      } catch {
      }
      resolve(sock);
    });
    sock.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
      }
      reject(err);
    });
  });
}
async function connectPhysicalTcp(hostname, port, timeoutMs = 2500) {
  if (isPrivateOrLoopback(hostname)) {
    return connectSingleTcp(hostname, port, null, timeoutMs);
  }
  const localIp = await getPhysicalLocalIp();
  const ips = await dohResolve(hostname);
  if (!ips.length) {
    throw new Error(`DNS 解析失败：${hostname}`);
  }
  const targets = ips.slice(0, 3);
  const perTry = Math.max(800, Math.floor(timeoutMs / targets.length));
  let lastErr = null;
  for (const ip of targets) {
    try {
      return await connectSingleTcp(ip, port, localIp, targets.length === 1 ? timeoutMs : perTry);
    } catch (err) {
      lastErr = err;
      if (err?.code === "EADDRNOTAVAIL" || err?.code === "ENETUNREACH") {
        await getPhysicalLocalIp(true);
      }
    }
  }
  throw lastErr ?? new Error(`连接失败：${hostname}:${port}`);
}
function getCachedHostRoute(hostname, port) {
  const key = `${hostname.toLowerCase()}:${port}`;
  const entry = hostRouteCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    hostRouteCache.delete(key);
    return null;
  }
  return entry.route;
}
function setCachedHostRoute(hostname, port, route) {
  const key = `${hostname.toLowerCase()}:${port}`;
  hostRouteCache.set(key, { route, expiresAt: Date.now() + ROUTE_CACHE_TTL });
}
function clearHostRoute(hostname, port) {
  hostRouteCache.delete(`${hostname.toLowerCase()}:${port}`);
}
function parseHostPort(authority, defaultPort = 443) {
  const raw = (authority ?? "").trim();
  const bracket = raw.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (bracket) return [bracket[1], Number(bracket[2]) || defaultPort];
  const idx = raw.lastIndexOf(":");
  if (idx > 0 && /^\d+$/.test(raw.slice(idx + 1))) {
    return [raw.slice(0, idx), Number(raw.slice(idx + 1))];
  }
  return [raw, defaultPort];
}
function connectHttpTunnel(proxy, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = node_net.connect({ host: proxy.host, port: proxy.port });
    const cleanupErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
      }
      reject(err);
    };
    const timer = setTimeout(() => cleanupErr(new Error("Upstream proxy timeout")), timeoutMs);
    sock.on("error", cleanupErr);
    sock.on("connect", () => {
      const authority = `${targetHost}:${targetPort}`;
      sock.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Connection: Keep-Alive\r\n\r\n`);
      let buf = Buffer.alloc(0);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) {
          if (buf.length > 8192) cleanupErr(new Error("Upstream proxy header too large"));
          return;
        }
        sock.removeListener("data", onData);
        const head = buf.subarray(0, idx).toString("latin1");
        const statusLine = head.split("\r\n")[0] ?? "";
        if (!/\s200\b/.test(statusLine)) {
          cleanupErr(new Error(`Upstream CONNECT failed: ${statusLine}`));
          return;
        }
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.removeListener("error", cleanupErr);
        resolve({ socket: sock, leftover: buf.subarray(idx + 4) });
      };
      sock.on("data", onData);
      sock.once("end", () => cleanupErr(new Error("Upstream proxy closed before 200")));
    });
  });
}
function connectSocks5Tunnel(proxy, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = node_net.connect({ host: proxy.host, port: proxy.port });
    const cleanupErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
      }
      reject(err);
    };
    const timer = setTimeout(() => cleanupErr(new Error("SOCKS5 timeout")), timeoutMs);
    sock.on("error", cleanupErr);
    sock.on("connect", () => {
      sock.write(Buffer.from([5, 1, 0]));
      let stage = 0;
      let buf = Buffer.alloc(0);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (stage === 0) {
          if (buf.length < 2) return;
          if (buf[0] !== 5 || buf[1] !== 0) {
            cleanupErr(new Error("SOCKS5 auth rejected"));
            return;
          }
          buf = buf.subarray(2);
          stage = 1;
          const hostBuf = Buffer.from(targetHost, "utf8");
          const req = Buffer.alloc(4 + 1 + hostBuf.length + 2);
          req[0] = 5;
          req[1] = 1;
          req[2] = 0;
          req[3] = 3;
          req[4] = hostBuf.length;
          hostBuf.copy(req, 5);
          req.writeUInt16BE(targetPort, 5 + hostBuf.length);
          sock.write(req);
        }
        if (stage === 1) {
          if (buf.length < 4) return;
          if (buf[1] !== 0) {
            cleanupErr(new Error(`SOCKS5 connect error: ${buf[1]}`));
            return;
          }
          const atyp = buf[3];
          let need = 4;
          if (atyp === 1) need = 10;
          else if (atyp === 4) need = 22;
          else if (atyp === 3) {
            if (buf.length < 5) return;
            need = 4 + 1 + buf[4] + 2;
          }
          if (buf.length < need) return;
          sock.removeListener("data", onData);
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          sock.removeListener("error", cleanupErr);
          resolve({ socket: sock, leftover: buf.subarray(need) });
        }
      };
      sock.on("data", onData);
      sock.once("end", () => cleanupErr(new Error("SOCKS5 closed early")));
    });
  });
}
async function connectUpstreamProxy(targetHost, targetPort, timeoutMs = 6e3) {
  let lastErr = null;
  for (const p of proxyState.systemTargets) {
    try {
      if (p.scheme === "SOCKS5" || p.scheme === "SOCKS") {
        return await connectSocks5Tunnel(p, targetHost, targetPort, timeoutMs);
      }
      return await connectHttpTunnel(p, targetHost, targetPort, timeoutMs);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("没有可用的上游代理");
}
function pipePair(a, b) {
  try {
    a.setNoDelay?.(true);
    b.setNoDelay?.(true);
  } catch {
  }
  const closeBoth = () => {
    try {
      a.destroy();
    } catch {
    }
    try {
      b.destroy();
    } catch {
    }
  };
  a.on("error", closeBoth);
  b.on("error", closeBoth);
  a.pipe(b);
  b.pipe(a);
}
function waitFirstClientChunk(socket, initialHead, timeoutMs = 5e3) {
  if (initialHead && initialHead.length > 0) return Promise.resolve(initialHead);
  return new Promise((resolve, reject) => {
    let settled = false;
    const onData = (chunk) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener("error", onEnd);
      socket.removeListener("close", onEnd);
      socket.removeListener("end", onEnd);
      resolve(chunk);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener("data", onData);
      reject(new Error("Client closed before handshake"));
    };
    const timer = setTimeout(() => onEnd(), timeoutMs);
    socket.once("data", onData);
    socket.once("error", onEnd);
    socket.once("close", onEnd);
    socket.once("end", onEnd);
  });
}
function waitFirstServerBytes(directSock, clientSock, firstChunk, timeoutMs = 2e3) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const queuedClient = [];
    const onClientData = (chunk) => {
      if (!settled) queuedClient.push(chunk);
    };
    const cleanup = () => {
      clearTimeout(timer);
      clientSock.removeListener("data", onClientData);
      directSock.removeListener("data", onDirectData);
      directSock.removeListener("error", onFail);
      directSock.removeListener("end", onFail);
      directSock.removeListener("close", onFail);
    };
    const onDirectData = (serverChunk) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ firstServer: serverChunk, queuedClient });
    };
    const onFail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error("Direct socket closed before ServerHello"));
    };
    const timer = setTimeout(() => onFail(new Error("ServerHello timeout")), timeoutMs);
    clientSock.on("data", onClientData);
    directSock.once("data", onDirectData);
    directSock.once("error", onFail);
    directSock.once("end", onFail);
    directSock.once("close", onFail);
    directSock.write(firstChunk);
  });
}
async function handleSmartConnect(req, clientSocket, head) {
  clientSocket.on("error", () => {
    try {
      clientSocket.destroy();
    } catch {
    }
  });
  const [hostname, port] = parseHostPort(req.url, 443);
  const mode = proxyState.configuredMode;
  const isLocal = isPrivateOrLoopback(hostname);
  const upstreamAvailable = mode === "auto" && !isLocal && proxyState.systemReachable && proxyState.systemTargets.length > 0;
  const cachedRoute = isLocal || mode === "direct" ? "direct" : getCachedHostRoute(hostname, port);
  try {
    if (cachedRoute === "proxy" && upstreamAvailable) {
      try {
        const { socket: proxySock, leftover } = await connectUpstreamProxy(hostname, port, 6e3);
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length) proxySock.write(head);
        if (leftover && leftover.length) clientSocket.write(leftover);
        pipePair(clientSocket, proxySock);
        return;
      } catch {
        clearHostRoute(hostname, port);
      }
    }
    if (cachedRoute === "direct" || !upstreamAvailable) {
      let directSock = null;
      try {
        directSock = await connectPhysicalTcp(hostname, port, upstreamAvailable ? 3e3 : 6e3);
      } catch (err) {
        if (!upstreamAvailable) throw err;
        clearHostRoute(hostname, port);
        const { socket: proxySock, leftover } = await connectUpstreamProxy(hostname, port, 6e3);
        setCachedHostRoute(hostname, port, "proxy");
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length) proxySock.write(head);
        if (leftover && leftover.length) clientSocket.write(leftover);
        pipePair(clientSocket, proxySock);
        return;
      }
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length) directSock.write(head);
      pipePair(clientSocket, directSock);
      return;
    }
    let directSock = null;
    try {
      directSock = await connectPhysicalTcp(hostname, port, 1800);
    } catch {
      const { socket: proxySock, leftover } = await connectUpstreamProxy(hostname, port, 6e3);
      setCachedHostRoute(hostname, port, "proxy");
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length) proxySock.write(head);
      if (leftover && leftover.length) clientSocket.write(leftover);
      pipePair(clientSocket, proxySock);
      return;
    }
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    const firstClient = await waitFirstClientChunk(clientSocket, head, 5e3);
    if (firstClient[0] !== 22) {
      setCachedHostRoute(hostname, port, "direct");
      directSock.write(firstClient);
      pipePair(clientSocket, directSock);
      return;
    }
    try {
      const { firstServer, queuedClient } = await waitFirstServerBytes(directSock, clientSocket, firstClient, 2e3);
      setCachedHostRoute(hostname, port, "direct");
      clientSocket.write(firstServer);
      for (const q of queuedClient) directSock.write(q);
      pipePair(clientSocket, directSock);
    } catch {
      try {
        directSock.destroy();
      } catch {
      }
      const { socket: proxySock, leftover } = await connectUpstreamProxy(hostname, port, 6e3);
      setCachedHostRoute(hostname, port, "proxy");
      proxySock.write(firstClient);
      if (leftover && leftover.length) clientSocket.write(leftover);
      pipePair(clientSocket, proxySock);
    }
  } catch {
    try {
      clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    } catch {
    }
    try {
      clientSocket.destroy();
    } catch {
    }
  }
}
function cleanForwardHeaders(headers, hostHeader) {
  const out = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (v === void 0 || /^proxy-/i.test(k)) continue;
    out[k] = v;
  }
  if (hostHeader) out.host = hostHeader;
  return out;
}
function forwardHttpRequest(u, method, headers, bodyBuf, createConnFn, fullUrlPath) {
  return new Promise((resolve, reject) => {
    const req = node_http.request({
      hostname: u.hostname,
      port: Number(u.port || 80),
      path: fullUrlPath ?? `${u.pathname}${u.search}`,
      method,
      headers,
      createConnection: createConnFn
    }, (upstreamRes) => resolve(upstreamRes));
    req.setTimeout(15e3, () => req.destroy(new Error("HTTP upstream timeout")));
    req.on("error", reject);
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  });
}
async function handleSmartHttp(req, res) {
  try {
    const u = new URL(req.url);
    const port = Number(u.port || 80);
    const bodyChunks = [];
    for await (const c of req) bodyChunks.push(c);
    const bodyBuf = Buffer.concat(bodyChunks);
    const headers = cleanForwardHeaders(req.headers, u.host);
    const mode = proxyState.configuredMode;
    const isLocal = isPrivateOrLoopback(u.hostname);
    const upstreamAvailable = mode === "auto" && !isLocal && proxyState.systemReachable && proxyState.systemTargets.length > 0;
    const cachedRoute = isLocal || mode === "direct" ? "direct" : getCachedHostRoute(u.hostname, port);
    const runDirect = async () => {
      const sock = await connectPhysicalTcp(u.hostname, port, upstreamAvailable ? 2500 : 6e3);
      return forwardHttpRequest(u, req.method, headers, bodyBuf, () => sock);
    };
    const runProxy = async () => {
      const p = proxyState.systemTargets[0];
      if (!p) throw new Error("No upstream proxy");
      if (p.scheme === "SOCKS5" || p.scheme === "SOCKS") {
        const { socket } = await connectSocks5Tunnel(p, u.hostname, port, 6e3);
        return forwardHttpRequest(u, req.method, headers, bodyBuf, () => socket);
      }
      const sock = await connectSingleTcp(p.host, p.port, null, 4e3);
      return forwardHttpRequest(u, req.method, headers, bodyBuf, () => sock, req.url);
    };
    let upstreamRes;
    if (cachedRoute === "proxy" && upstreamAvailable) {
      try {
        upstreamRes = await runProxy();
      } catch {
        clearHostRoute(u.hostname, port);
        upstreamRes = await runDirect();
      }
    } else {
      try {
        upstreamRes = await runDirect();
        if (!isLocal && mode === "auto") setCachedHostRoute(u.hostname, port, "direct");
      } catch (err) {
        if (!upstreamAvailable) throw err;
        upstreamRes = await runProxy();
        setCachedHostRoute(u.hostname, port, "proxy");
      }
    }
    res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
    upstreamRes.pipe(res);
    upstreamRes.on("error", () => {
      try {
        res.destroy();
      } catch {
      }
    });
  } catch {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain" });
    }
    res.end("Bad Gateway");
  }
}
async function ensureSmartProxyServer() {
  if (smartProxyPort > 0 && smartProxyServer?.listening) return smartProxyPort;
  if (smartProxyStartPromise) return smartProxyStartPromise;
  smartProxyStartPromise = new Promise((resolve, reject) => {
    const srv = node_http.createServer((req, res) => {
      void handleSmartHttp(req, res);
    });
    srv.timeout = 0;
    srv.requestTimeout = 0;
    srv.keepAliveTimeout = 60e3;
    srv.headersTimeout = 60e3;
    srv.on("connect", (req, clientSocket, head) => {
      void handleSmartConnect(req, clientSocket, head);
    });
    srv.on("error", (err) => {
      if (!smartProxyPort) reject(err);
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      smartProxyServer = srv;
      smartProxyPort = typeof addr === "object" && addr ? addr.port : 0;
      resolve(smartProxyPort);
    });
  }).finally(() => {
    smartProxyStartPromise = null;
  });
  return smartProxyStartPromise;
}
function parseProxyChain(rule) {
  const out = [];
  const re = /\b(PROXY|HTTPS|SOCKS4|SOCKS5|SOCKS)\s+(\[[^\]]+\]|[^\s;:]+):(\d+)/gi;
  let m;
  while (m = re.exec(rule)) {
    const port = Number(m[3]);
    const scheme = m[1].toUpperCase();
    const host = m[2].replace(/^\[|\]$/g, "");
    if (host && port > 0 && port < 65536) out.push({ scheme, host, port });
  }
  return out;
}
function normalizeProxyRules(rawUrl) {
  const trimmed = (rawUrl ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.includes("=") || trimmed.includes(";")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    const hostPort = trimmed.replace(/^https?:\/\//i, "");
    return `http=${hostPort};https=${hostPort}`;
  }
  if (/^(?:socks4|socks5|socks):\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http=${trimmed};https=${trimmed}`;
}
function canConnect({ host, port }) {
  return new Promise((resolve) => {
    const socket = node_net.connect({ host, port });
    const finish = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(CONNECT_TIMEOUT);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}
async function applyDefaultSessionProxy(config, sig) {
  if (proxyState.lastSig === sig) return;
  await electron.session.defaultSession.setProxy(config);
  proxyState.lastSig = sig;
}
async function runProxySync(force = false) {
  if (!electron.app.isReady()) return proxyState;
  const settings = await getSettings();
  const cfg = normalizeProxySetting(settings.proxy);
  const modeChanged = cfg.mode !== proxyState.configuredMode || cfg.url !== proxyState.customUrl;
  proxyState.configuredMode = cfg.mode;
  proxyState.customUrl = cfg.url;
  if (modeChanged || force) {
    hostRouteCache.clear();
    hlsRouteCache.clear();
    upstreamProxySig = "";
  }
  if (!force && proxyState.checkedAt > 0 && Date.now() - proxyState.checkedAt < PROXY_CHECK_TTL) {
    return proxyState;
  }
  try {
    const probeSes = getSystemProbeSession();
    const [rule, physicalIp] = await Promise.all([
      probeSes.resolveProxy(PROBE_TARGET),
      getPhysicalLocalIp(force)
    ]);
    const chain = parseProxyChain(rule);
    proxyState.systemChain = chain.map((t) => `${t.host}:${t.port}`);
    const reachableTargets = [];
    for (const target of chain) {
      if (await canConnect(target)) {
        reachableTargets.push(target);
      }
    }
    proxyState.systemTargets = reachableTargets;
    proxyState.systemReachable = reachableTargets.length > 0;
    proxyState.physicalIp = physicalIp;
    const nicTag = physicalIp ? `物理网卡 ${physicalIp}` : "直连通道";
    if (cfg.mode === "direct") {
      const port = await ensureSmartProxyServer();
      await applyDefaultSessionProxy(
        { mode: "fixed_servers", proxyRules: `127.0.0.1:${port}`, proxyBypassRules: "localhost,127.0.0.1,<local>" },
        `smart-direct:${port}`
      );
      proxyState.effectiveMode = "direct";
      proxyState.detail = proxyState.systemChain.length ? `直连模式：已强制走${nicTag}（绕过系统代理与 TUN）` : `直连模式：当前使用${nicTag}`;
    } else if (cfg.mode === "system") {
      await applyDefaultSessionProxy({ mode: "system" }, "system");
      proxyState.effectiveMode = "system";
      proxyState.detail = proxyState.systemChain.length ? proxyState.systemReachable ? `跟随系统代理：${proxyState.systemChain.join(" / ")}（可连通）` : `跟随系统代理：${proxyState.systemChain.join(" / ")}（暂不可连）` : "跟随系统代理（当前系统未开启代理，走直连）";
    } else if (cfg.mode === "custom") {
      const rules = normalizeProxyRules(cfg.url);
      if (rules) {
        await applyDefaultSessionProxy(
          { mode: "fixed_servers", proxyRules: rules, proxyBypassRules: "localhost,127.0.0.1,<local>" },
          `custom:${rules}`
        );
        proxyState.effectiveMode = "custom";
        proxyState.detail = `自定义代理：${cfg.url}`;
      } else {
        await applyDefaultSessionProxy({ mode: "direct" }, "direct");
        proxyState.effectiveMode = "direct";
        proxyState.detail = "自定义代理地址为空，当前使用直连";
      }
    } else {
      const port = await ensureSmartProxyServer();
      await applyDefaultSessionProxy(
        { mode: "fixed_servers", proxyRules: `127.0.0.1:${port}`, proxyBypassRules: "localhost,127.0.0.1,<local>" },
        `smart-auto:${port}`
      );
      proxyState.effectiveMode = proxyState.systemReachable ? "smart-auto" : "direct";
      proxyState.detail = proxyState.systemReachable ? `智能模式：${nicTag} 直连优先，被阻断自动走 ${proxyState.systemChain.join(" / ")}` : proxyState.systemChain.length ? `智能模式：系统代理不可连，当前使用 ${nicTag} 直连` : `智能模式：未开启系统代理，当前使用 ${nicTag} 直连`;
    }
  } catch (err) {
    console.warn("[proxy] 检查系统代理失败，保持默认设置：", err);
  } finally {
    proxyState.checkedAt = Date.now();
  }
  return proxyState;
}
async function ensureReachableProxy(force = false) {
  if (!electron.app.isReady()) return proxyState;
  if (!force && proxyState.checkedAt > 0 && Date.now() - proxyState.checkedAt < PROXY_CHECK_TTL) {
    return proxyState;
  }
  if (!force && proxyCheckInflight) return proxyCheckInflight;
  const task = runProxySync(force).finally(() => {
    if (proxyCheckInflight === task) proxyCheckInflight = null;
  });
  proxyCheckInflight = task;
  return task;
}
async function getProxyStatus() {
  dnsCache.clear();
  hostRouteCache.clear();
  hlsRouteCache.clear();
  const s = await ensureReachableProxy(true);
  return {
    mode: s.configuredMode,
    url: s.customUrl,
    effectiveMode: s.effectiveMode,
    systemDetected: [...s.systemChain],
    systemReachable: s.systemReachable,
    physicalIp: s.physicalIp,
    detail: s.detail
  };
}
const HLS_ACCEL_CONCURRENCY = 4;
const HLS_ACCEL_LOOKAHEAD_VOD = 8;
const HLS_ACCEL_LOOKAHEAD_LIVE = 2;
const HLS_ACCEL_MAX_CACHE_BYTES = 128 * 1024 * 1024;
const HLS_ROUTE_TTL = 10 * 60 * 1e3;
const HLS_SLOW_DIRECT_BPS = 320 * 1024;
const HLS_DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
let upstreamProxySessionRef = null;
let upstreamProxySig = "";
let upstreamProxyReadyPromise = Promise.resolve();
const hlsRouteCache = /* @__PURE__ */ new Map();
const hlsRaceInflight = /* @__PURE__ */ new Map();
const hlsSegCache = /* @__PURE__ */ new Map();
const hlsStreamPlans = /* @__PURE__ */ new Map();
const hlsStreamStats = /* @__PURE__ */ new Map();
const hlsPrefetchQueue = [];
let hlsActivePrefetch = 0;
let hlsCacheBytes = 0;
let hlsAccelServer = null;
let hlsAccelPort = 0;
let hlsAccelStartPromise = null;

function getOrCreateStreamStats(sid) {
  const key = sid || "_global";
  let st = hlsStreamStats.get(key);
  if (!st) {
    st = {
      sid: key,
      route: "auto",
      host: "",
      bpsSamples: [],
      latencySamples: [],
      recentBps: 0,
      avgLatencyMs: 0,
      cacheHits: 0,
      cacheMisses: 0,
      errors: 0,
      lastError: "",
      updatedAt: Date.now()
    };
    hlsStreamStats.set(key, st);
  }
  return st;
}
function recordStreamSample(sid, hostKey, route, bytes, ms) {
  if (!sid) return;
  const st = getOrCreateStreamStats(sid);
  st.route = route || st.route;
  if (hostKey) st.host = hostKey;
  if (bytes >= 8192 && ms > 0) {
    const bps = Math.round(bytes / Math.max(0.02, ms / 1e3));
    st.bpsSamples.push(bps);
    if (st.bpsSamples.length > 8) st.bpsSamples.shift();
    st.recentBps = Math.round(st.bpsSamples.reduce((a, b) => a + b, 0) / st.bpsSamples.length);
  }
  if (ms > 0) {
    st.latencySamples.push(ms);
    if (st.latencySamples.length > 8) st.latencySamples.shift();
    st.avgLatencyMs = Math.round(st.latencySamples.reduce((a, b) => a + b, 0) / st.latencySamples.length);
  }
  st.updatedAt = Date.now();
}
function recordStreamError(sid, err) {
  if (!sid) return;
  const st = getOrCreateStreamStats(sid);
  st.errors++;
  st.lastError = err instanceof Error ? err.message : String(err || "请求失败");
  st.updatedAt = Date.now();
}
async function ensureUpstreamProxySession() {
  const rules = proxyState.systemTargets.map((t) =>
    t.scheme === "SOCKS5" || t.scheme === "SOCKS"
      ? `socks5://${t.host}:${t.port}`
      : `${t.host}:${t.port}`
  ).join(",");
  if (!upstreamProxySessionRef) {
    upstreamProxySessionRef = electron.session.fromPartition("tvbox-upstream-proxy", { cache: false });
    attachHeaderHook(upstreamProxySessionRef);
  }
  if (rules && upstreamProxySig !== rules) {
    upstreamProxySig = rules;
    upstreamProxyReadyPromise = upstreamProxySessionRef.setProxy({
      mode: "fixed_servers",
      proxyRules: rules,
      proxyBypassRules: "localhost,127.0.0.1,<local>"
    }).catch(() => void 0);
  }
  await upstreamProxyReadyPromise;
  return upstreamProxySessionRef;
}
function getHlsRoute(hostKey) {
  const entry = hlsRouteCache.get(hostKey);
  if (!entry) return null;
  if (Date.now() - entry.at > HLS_ROUTE_TTL) {
    hlsRouteCache.delete(hostKey);
    return null;
  }
  return entry.route;
}
function isUsableSegmentResponse(res) {
  if (!res || !res.buffer || res.statusCode < 200 || res.statusCode >= 300) return false;
  if (res.buffer.length < 16) return false;
  const ct = (res.headers["content-type"] || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return false;
  const headText = res.buffer.subarray(0, Math.min(64, res.buffer.length)).toString("latin1").trimStart().toLowerCase();
  if (headText.startsWith("<!doctype") || headText.startsWith("<html") || headText.startsWith("<head")) return false;
  return true;
}
function fetchBufferViaSession(urlStr, referer, rangeHeader, ses, signal, timeoutMs = 35e3, streamCb = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    let settled = false;
    let req = null;
    const startedAt = Date.now();
    const chunks = [];
    let totalBytes = 0;
    let streamedHeaders = false;
    let htmlCheckFailed = false;
    let gotAnyData = false;
    const ttfbMs = Math.min(7e3, timeoutMs);
    const idleMs = Math.min(12e3, timeoutMs);
    let activeTimer = null;
    const armTimer = (ms, label) => {
      if (activeTimer) clearTimeout(activeTimer);
      activeTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        try {
          req?.abort();
        } catch {
        }
        reject(new Error(`${label} (${ms}ms)`));
      }, ms);
    };
    const hardTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (activeTimer) clearTimeout(activeTimer);
      signal?.removeEventListener("abort", onAbort);
      try {
        req?.abort();
      } catch {
      }
      reject(new Error(`Segment hard timeout (${timeoutMs}ms)`));
    }, timeoutMs);
    const cleanup = () => {
      if (activeTimer) clearTimeout(activeTimer);
      clearTimeout(hardTimer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        req?.abort();
      } catch {
      }
      reject(new Error("Aborted"));
    };
    armTimer(ttfbMs, "Segment TTFB timeout");
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      req = electron.net.request({ url: urlStr, session: ses });
      req.setHeader("User-Agent", HLS_DEFAULT_UA);
      if (referer) req.setHeader("Referer", referer);
      if (rangeHeader) req.setHeader("Range", rangeHeader);
      req.on("response", (res) => {
        const statusCode = res.statusCode ?? 502;
        const headers = {};
        for (const [k, v] of Object.entries(res.headers ?? {})) {
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
        }
        const ct = (headers["content-type"] || "").toLowerCase();
        const headerOk = statusCode >= 200 && statusCode < 300 && !ct.includes("text/html") && !ct.includes("application/xhtml");
        armTimer(idleMs, "Segment body idle timeout");
        res.on("data", (chunk) => {
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          gotAnyData = true;
          armTimer(idleMs, "Segment chunk idle timeout");
          chunks.push(b);
          totalBytes += b.length;
          if (streamCb && headerOk && !htmlCheckFailed) {
            if (!streamedHeaders) {
              const headText = b.subarray(0, Math.min(64, b.length)).toString("latin1").trimStart().toLowerCase();
              if (headText.startsWith("<!doctype") || headText.startsWith("<html") || headText.startsWith("<head")) {
                htmlCheckFailed = true;
                return;
              }
              streamedHeaders = true;
              streamCb.onHeaders?.(statusCode, headers);
            }
            streamCb.onChunk?.(b);
          }
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({
            statusCode,
            headers,
            buffer: Buffer.concat(chunks, totalBytes),
            ms: Math.max(1, Date.now() - startedAt),
            streamed: streamedHeaders,
            gotAnyData
          });
        });
        res.on("error", (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });
      req.on("error", (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      });
      req.end();
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
}
function makeLinkedAbort(parentSignal) {
  const ac = new AbortController();
  if (parentSignal?.aborted) {
    ac.abort();
    return { ac, unlink: () => void 0 };
  }
  const onParentAbort = () => ac.abort();
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  return {
    ac,
    unlink: () => parentSignal?.removeEventListener("abort", onParentAbort)
  };
}
async function raceDirectVsProxy(hostKey, urlStr, referer, rangeHeader, signal) {
  const upstreamSes = await ensureUpstreamProxySession();
  const directLink = makeLinkedAbort(signal);
  const proxyLink = makeLinkedAbort(signal);
  let fallbackRes = null;
  let lastErr = null;
  return await new Promise((resolve, reject) => {
    let finished = false;
    let remaining = 2;
    const doneCleanup = () => {
      directLink.unlink();
      proxyLink.unlink();
    };
    const handleResult = (route, res, otherAc) => {
      if (finished) return;
      if (isUsableSegmentResponse(res)) {
        finished = true;
        hlsRouteCache.set(hostKey, { route, at: Date.now() });
        try {
          otherAc.abort();
        } catch {
        }
        doneCleanup();
        resolve({ ...res, usedRoute: route, hostKey });
        return;
      }
      if (!fallbackRes && res) fallbackRes = res;
      remaining--;
      if (remaining === 0 && !finished) {
        finished = true;
        doneCleanup();
        if (fallbackRes) resolve(fallbackRes);
        else reject(lastErr ?? new Error("All routes failed"));
      }
    };
    const handleErr = (err) => {
      if (finished) return;
      lastErr = err;
      remaining--;
      if (remaining === 0 && !finished) {
        finished = true;
        doneCleanup();
        if (fallbackRes) resolve(fallbackRes);
        else reject(lastErr ?? new Error("All routes failed"));
      }
    };
    fetchBufferViaSession(urlStr, referer, rangeHeader, electron.session.defaultSession, directLink.ac.signal, 25e3)
      .then((res) => handleResult("direct", res, proxyLink.ac))
      .catch(handleErr);
    fetchBufferViaSession(urlStr, referer, rangeHeader, upstreamSes, proxyLink.ac.signal, 25e3)
      .then((res) => handleResult("proxy", res, directLink.ac))
      .catch(handleErr);
  });
}
async function fetchSegmentSmart(urlStr, referer, rangeHeader, signal, streamCb = null) {
  let hostname = "";
  let port = 443;
  try {
    const u = new URL(urlStr);
    hostname = u.hostname;
    port = Number(u.port || (u.protocol === "http:" ? 80 : 443));
  } catch {
    return fetchBufferViaSession(urlStr, referer, rangeHeader, electron.session.defaultSession, signal, 25e3, streamCb);
  }
  const canRaceUpstream = proxyState.configuredMode === "auto" && proxyState.systemReachable && proxyState.systemTargets.length > 0 && !isPrivateOrLoopback(hostname);
  if (!canRaceUpstream) {
    const res = await fetchBufferViaSession(urlStr, referer, rangeHeader, electron.session.defaultSession, signal, 25e3, streamCb);
    return { ...res, usedRoute: "direct", hostKey: `${hostname.toLowerCase()}:${port}` };
  }
  const hostKey = `${hostname.toLowerCase()}:${port}`;
  if (!getHlsRoute(hostKey) && hlsRaceInflight.has(hostKey)) {
    try {
      await hlsRaceInflight.get(hostKey);
    } catch {
    }
  }
  let hasStreamed = false;
  const guardedCb = streamCb ? {
    onHeaders(s, h) {
      hasStreamed = true;
      streamCb.onHeaders?.(s, h);
    },
    onChunk(b) {
      streamCb.onChunk?.(b);
    }
  } : null;
  const cachedRoute = getHlsRoute(hostKey);
  if (cachedRoute === "proxy") {
    try {
      const upstreamSes = await ensureUpstreamProxySession();
      const res = await fetchBufferViaSession(urlStr, referer, rangeHeader, upstreamSes, signal, 35e3, guardedCb);
      if (isUsableSegmentResponse(res)) {
        const bps = res.buffer.length / Math.max(0.05, res.ms / 1e3);
        if (res.buffer.length >= 128 * 1024 && bps < HLS_SLOW_DIRECT_BPS) {
          hlsRouteCache.delete(hostKey);
        }
        return { ...res, usedRoute: "proxy", hostKey };
      }
      if (signal?.aborted || hasStreamed) throw new Error("Aborted");
      hlsRouteCache.delete(hostKey);
    } catch (err) {
      if (signal?.aborted || hasStreamed) throw err;
      hlsRouteCache.delete(hostKey);
    }
    const fallbackDirect = await fetchBufferViaSession(urlStr, referer, rangeHeader, electron.session.defaultSession, signal, 35e3, guardedCb);
    return { ...fallbackDirect, usedRoute: "direct", hostKey };
  }
  if (cachedRoute === "direct") {
    try {
      const res = await fetchBufferViaSession(urlStr, referer, rangeHeader, electron.session.defaultSession, signal, 35e3, guardedCb);
      if (isUsableSegmentResponse(res)) {
        const bps = res.buffer.length / Math.max(0.05, res.ms / 1e3);
        if (res.buffer.length >= 128 * 1024 && bps < HLS_SLOW_DIRECT_BPS) {
          hlsRouteCache.delete(hostKey);
        }
        return { ...res, usedRoute: "direct", hostKey };
      }
      if (signal?.aborted || hasStreamed) throw new Error("Aborted");
    } catch (err) {
      if (signal?.aborted || hasStreamed) throw err;
    }
    hlsRouteCache.delete(hostKey);
    const upstreamSes = await ensureUpstreamProxySession();
    const fallback = await fetchBufferViaSession(urlStr, referer, rangeHeader, upstreamSes, signal, 35e3, guardedCb);
    if (isUsableSegmentResponse(fallback)) hlsRouteCache.set(hostKey, { route: "proxy", at: Date.now() });
    return { ...fallback, usedRoute: "proxy", hostKey };
  }
  const racePromise = raceDirectVsProxy(hostKey, urlStr, referer, rangeHeader, signal);
  hlsRaceInflight.set(hostKey, racePromise);
  try {
    return await racePromise;
  } finally {
    if (hlsRaceInflight.get(hostKey) === racePromise) {
      hlsRaceInflight.delete(hostKey);
    }
  }
}
function makeSegKey(urlStr, rangeHeader) {
  return rangeHeader ? `${urlStr}|${rangeHeader}` : urlStr;
}
function evictHlsCacheIfNeeded(preserveKey) {
  if (hlsCacheBytes <= HLS_ACCEL_MAX_CACHE_BYTES) return;
  const readyEntries = [];
  for (const [k, v] of hlsSegCache.entries()) {
    if (v.state === "ready" && k !== preserveKey) {
      readyEntries.push(v);
    }
  }
  readyEntries.sort((a, b) => a.accessedAt - b.accessedAt);
  for (const entry of readyEntries) {
    if (hlsCacheBytes <= HLS_ACCEL_MAX_CACHE_BYTES * 0.8) break;
    hlsSegCache.delete(entry.key);
    hlsCacheBytes = Math.max(0, hlsCacheBytes - entry.size);
  }
}
function startSegmentEntry(sid, urlStr, referer, rangeHeader, highPriority) {
  const key = makeSegKey(urlStr, rangeHeader);
  const existing = hlsSegCache.get(key);
  if (existing) {
    existing.accessedAt = Date.now();
    if (existing.state === "ready" || existing.state === "pending") {
      return existing;
    }
  }
  const ac = new AbortController();
  const entry = {
    key,
    sid,
    url: urlStr,
    state: "pending",
    headersSent: false,
    chunks: [],
    receivedBytes: 0,
    subscribers: /* @__PURE__ */ new Set(),
    buffer: null,
    statusCode: 200,
    headers: {},
    size: 0,
    accessedAt: Date.now(),
    isPrefetch: !highPriority,
    controller: ac,
    promise: null
  };
  const streamCb = {
    onHeaders(statusCode, headers) {
      if (entry.headersSent) return;
      entry.headersSent = true;
      entry.statusCode = statusCode;
      entry.headers = headers;
      for (const sub of entry.subscribers) sub.onHeaders(statusCode, headers);
    },
    onChunk(chunk) {
      entry.chunks.push(chunk);
      entry.receivedBytes += chunk.length;
      for (const sub of entry.subscribers) sub.onChunk(chunk);
    }
  };
  entry.promise = (async () => {
    try {
      const res = await fetchSegmentSmart(urlStr, referer, rangeHeader, ac.signal, streamCb);
      if (res && res.buffer && res.statusCode >= 200 && res.statusCode < 300) {
        recordStreamSample(sid, res.hostKey || "", res.usedRoute || "", res.buffer.length, res.ms);
      }
      if (isUsableSegmentResponse(res)) {
        entry.state = "ready";
        entry.statusCode = res.statusCode;
        entry.headers = res.headers;
        entry.buffer = res.buffer;
        entry.size = res.buffer.length;
        entry.accessedAt = Date.now();
        hlsCacheBytes += entry.size;
        evictHlsCacheIfNeeded(key);
      } else {
        hlsSegCache.delete(key);
      }
      if (!entry.headersSent) {
        entry.headersSent = true;
        entry.statusCode = res.statusCode;
        entry.headers = res.headers;
        for (const sub of entry.subscribers) {
          sub.onHeaders(res.statusCode, res.headers);
          if (res.buffer?.length) sub.onChunk(res.buffer);
        }
      }
      for (const sub of entry.subscribers) sub.onEnd();
      entry.subscribers.clear();
      entry.chunks.length = 0;
      return res;
    } catch (err) {
      recordStreamError(sid, err);
      hlsSegCache.delete(key);
      for (const sub of entry.subscribers) sub.onError(err);
      entry.subscribers.clear();
      entry.chunks.length = 0;
      throw err;
    }
  })();
  entry.promise.catch(() => void 0);
  hlsSegCache.set(key, entry);
  return entry;
}
function drainHlsPrefetchQueue() {
  while (hlsActivePrefetch < HLS_ACCEL_CONCURRENCY && hlsPrefetchQueue.length > 0) {
    const job = hlsPrefetchQueue.shift();
    if (!job) continue;
    const plan = hlsStreamPlans.get(job.sid);
    if (!plan) continue;
    if (hlsSegCache.has(job.key)) continue;
    hlsActivePrefetch++;
    startSegmentEntry(job.sid, job.url, job.referer, job.rangeHeader, false).promise
      .catch(() => void 0)
      .finally(() => {
        hlsActivePrefetch = Math.max(0, hlsActivePrefetch - 1);
        drainHlsPrefetchQueue();
      });
  }
}
function stopHlsStream(sid) {
  if (!sid) return;
  hlsStreamPlans.delete(sid);
  for (let i = hlsPrefetchQueue.length - 1; i >= 0; i--) {
    if (hlsPrefetchQueue[i].sid === sid) hlsPrefetchQueue.splice(i, 1);
  }
  for (const [k, entry] of hlsSegCache.entries()) {
    if (entry.sid === sid && entry.state === "pending") {
      try {
        entry.controller.abort();
      } catch {
      }
      hlsSegCache.delete(k);
    }
  }
}
function schedulePrefetchAfter(sid, currentKey, fromStart = false) {
  const plan = hlsStreamPlans.get(sid);
  if (!plan || !plan.items.length) return;
  const idx = fromStart ? -1 : plan.idxMap.get(currentKey);
  if (idx === void 0) return;
  const lookahead = plan.isLive ? HLS_ACCEL_LOOKAHEAD_LIVE : HLS_ACCEL_LOOKAHEAD_VOD;
  const minKeep = Math.max(0, idx);
  const maxIdx = Math.min(plan.items.length - 1, idx + lookahead);
  for (let i = hlsPrefetchQueue.length - 1; i >= 0; i--) {
    const q = hlsPrefetchQueue[i];
    if (q.sid === sid) {
      const qi = plan.idxMap.get(q.key);
      if (qi === void 0 || qi < minKeep || qi > maxIdx + 2) {
        hlsPrefetchQueue.splice(i, 1);
      }
    }
  }
  if (!fromStart && idx > 0) {
    for (const [k, entry] of hlsSegCache.entries()) {
      if (entry.sid === sid && entry.isPrefetch && entry.state === "pending") {
        const ei = plan.idxMap.get(k);
        if (ei !== void 0 && (ei < idx - 1 || ei > maxIdx + 4)) {
          try {
            entry.controller.abort();
          } catch {
          }
          hlsSegCache.delete(k);
        }
      }
    }
  }
  const queuedKeys = new Set(hlsPrefetchQueue.map((q) => q.key));
  const startAt = fromStart ? 0 : idx + 1;
  for (let i = startAt; i <= maxIdx; i++) {
    const item = plan.items[i];
    if (!item) continue;
    const key = makeSegKey(item.u, item.r);
    if (hlsSegCache.has(key) || queuedKeys.has(key)) continue;
    queuedKeys.add(key);
    hlsPrefetchQueue.push({
      key,
      sid,
      url: item.u,
      referer: plan.referer,
      rangeHeader: item.r
    });
  }
  drainHlsPrefetchQueue();
}
async function readJsonBody(req, limitBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    const b = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += b.length;
    if (total > limitBytes) throw new Error("Payload too large");
    chunks.push(b);
  }
  return JSON.parse(Buffer.concat(chunks, total).toString("utf8") || "{}");
}
async function ensureHlsAccelServer() {
  if (hlsAccelPort > 0 && hlsAccelServer?.listening) return hlsAccelPort;
  if (hlsAccelStartPromise) return hlsAccelStartPromise;
  hlsAccelStartPromise = new Promise((resolve, reject) => {
    const srv = node_http.createServer(async (req, res) => {
      const origin = String(req.headers.origin || "");
      const isAllowedOrigin = !origin || origin === "null" || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);
      if (!isAllowedOrigin) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden Origin");
        return;
      }
      const corsHeaders = {
        "Access-Control-Allow-Origin": origin || "null",
        "Vary": "Origin",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Range",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type"
      };
      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }
      try {
        const u = new URL(req.url || "/", "http://127.0.0.1");
        if (u.pathname === "/accel/plan" && req.method === "POST") {
          const body = await readJsonBody(req);
          const sid = typeof body.sid === "string" ? body.sid : "";
          const rawItems = Array.isArray(body.items) ? body.items : [];
          if (sid && rawItems.length > 0) {
            const items = [];
            const idxMap = /* @__PURE__ */ new Map();
            for (const item of rawItems) {
              if (!item || typeof item.u !== "string" || !/^https?:\/\//i.test(item.u)) continue;
              const r = typeof item.r === "string" ? item.r : "";
              const key = makeSegKey(item.u, r);
              if (!idxMap.has(key)) idxMap.set(key, items.length);
              items.push({ u: item.u, r });
            }
            const hadPlan = hlsStreamPlans.has(sid);
            hlsStreamPlans.set(sid, {
              sid,
              isLive: Boolean(body.isLive),
              referer: typeof body.referer === "string" ? body.referer : "",
              items,
              idxMap,
              updatedAt: Date.now()
            });
            if (!hadPlan && !body.isLive && items.length > 0) {
              schedulePrefetchAfter(sid, "", true);
            }
          }
          res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json" });
          res.end('{"ok":true}');
          return;
        }
        if (u.pathname === "/accel/stop" && req.method === "POST") {
          const sid = u.searchParams.get("sid") || "";
          if (sid) stopHlsStream(sid);
          res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json" });
          res.end('{"ok":true}');
          return;
        }
        if (u.pathname === "/accel/seg" && req.method === "GET") {
          const targetUrl = u.searchParams.get("u") || "";
          const sid = u.searchParams.get("sid") || "";
          const referer = u.searchParams.get("ref") || "";
          if (!/^https?:\/\//i.test(targetUrl)) {
            res.writeHead(400, corsHeaders);
            res.end("Bad URL");
            return;
          }
          const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : "";
          const key = makeSegKey(targetUrl, rangeHeader);
          if (sid) schedulePrefetchAfter(sid, key, false);
          const preExisting = hlsSegCache.get(key);
          if (sid) {
            const st = getOrCreateStreamStats(sid);
            if (preExisting && preExisting.state === "ready") st.cacheHits++;
            else st.cacheMisses++;
          }
          const entry = startSegmentEntry(sid, targetUrl, referer, rangeHeader, true);
          if (entry.state === "ready" && entry.buffer) {
            if (res.destroyed || req.destroyed) return;
            const outHeaders = {
              ...corsHeaders,
              "Content-Type": entry.headers["content-type"] || "video/mp2t",
              "Content-Length": String(entry.buffer.length),
              "Cache-Control": "no-store"
            };
            if (entry.headers["content-range"]) outHeaders["Content-Range"] = entry.headers["content-range"];
            if (entry.headers["accept-ranges"]) outHeaders["Accept-Ranges"] = entry.headers["accept-ranges"];
            res.writeHead(entry.statusCode || 200, outHeaders);
            res.end(entry.buffer);
            return;
          }
          await new Promise((resolveSeg) => {
            let ended = false;
            const finish = () => {
              if (ended) return;
              ended = true;
              entry.subscribers.delete(sub);
              resolveSeg();
            };
            const sub = {
              onHeaders(statusCode, hdrs) {
                if (res.headersSent || res.destroyed || req.destroyed) return;
                const outHeaders = {
                  ...corsHeaders,
                  "Content-Type": hdrs["content-type"] || "video/mp2t",
                  "Cache-Control": "no-store"
                };
                if (hdrs["content-range"]) outHeaders["Content-Range"] = hdrs["content-range"];
                if (hdrs["accept-ranges"]) outHeaders["Accept-Ranges"] = hdrs["accept-ranges"];
                res.writeHead(statusCode || 200, outHeaders);
              },
              onChunk(chunk) {
                if (!res.destroyed && !req.destroyed) res.write(chunk);
              },
              onEnd() {
                if (!res.destroyed) res.end();
                finish();
              },
              onError(err) {
                if (!res.headersSent && !res.destroyed) {
                  res.writeHead(502, { ...corsHeaders, "Content-Type": "text/plain" });
                  res.end(err instanceof Error ? err.message : "Segment Error");
                } else if (!res.destroyed) {
                  try {
                    res.destroy();
                  } catch {
                  }
                }
                finish();
              }
            };
            res.once("close", finish);
            req.once("close", finish);
            if (entry.headersSent) {
              sub.onHeaders(entry.statusCode, entry.headers);
              for (const existingChunk of entry.chunks) sub.onChunk(existingChunk);
            }
            if (entry.state === "ready") {
              if (!entry.headersSent) {
                sub.onHeaders(entry.statusCode, entry.headers);
                if (entry.buffer?.length) sub.onChunk(entry.buffer);
              }
              sub.onEnd();
              return;
            }
            entry.subscribers.add(sub);
          });
          return;
        }
        if (u.pathname === "/accel/stats" && req.method === "GET") {
          const sid = u.searchParams.get("sid") || "";
          const st = sid ? hlsStreamStats.get(sid) : null;
          const payload = {
            sid,
            route: st?.route || "auto",
            host: st?.host || "",
            recentBps: st?.recentBps || 0,
            avgLatencyMs: st?.avgLatencyMs || 0,
            cacheHits: st?.cacheHits || 0,
            cacheMisses: st?.cacheMisses || 0,
            errors: st?.errors || 0,
            lastError: st?.lastError || "",
            proxyMode: proxyState.configuredMode,
            proxyEffective: proxyState.effectiveMode,
            proxyReachable: Boolean(proxyState.systemReachable),
            proxyDetail: proxyState.detail || ""
          };
          res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(payload));
          return;
        }
        if (u.pathname === "/accel/fetch" && req.method === "GET") {
          const targetUrl = u.searchParams.get("u") || "";
          const sid = u.searchParams.get("sid") || "";
          const referer = u.searchParams.get("ref") || "";
          if (!/^https?:\/\//i.test(targetUrl)) {
            res.writeHead(400, corsHeaders);
            res.end("Bad URL");
            return;
          }
          const acFetch = new AbortController();
          req.once("close", () => { try { acFetch.abort(); } catch {} });
          const r = await fetchSegmentSmart(targetUrl, referer, "", acFetch.signal, null);
          if (sid && r?.buffer) {
            recordStreamSample(sid, r.hostKey || "", r.usedRoute || "", r.buffer.length, r.ms || 0);
          }
          const outHdrs = {
            ...corsHeaders,
            "Content-Type": r.headers?.["content-type"] || "application/octet-stream",
            "Content-Length": String(r.buffer?.length || 0),
            "Cache-Control": "no-store"
          };
          res.writeHead(r.statusCode || 200, outHdrs);
          res.end(r.buffer || Buffer.alloc(0));
          return;
        }
        if (u.pathname === "/media/webdav" && (req.method === "GET" || req.method === "HEAD")) {
          const libId = u.searchParams.get("libId") || "";
          const targetUrl = u.searchParams.get("url") || "";
          const lib = v14?.getMediaLibById?.(libId);
          if (!lib || !targetUrl) {
            res.writeHead(403, corsHeaders);
            res.end("Forbidden");
            return;
          }
          let libOrigin = "";
          let targetOrigin = "";
          try {
            libOrigin = new URL(lib.url).origin;
            targetOrigin = new URL(targetUrl).origin;
          } catch {
            res.writeHead(400, corsHeaders);
            res.end("Bad URL");
            return;
          }
          if (libOrigin !== targetOrigin) {
            res.writeHead(403, corsHeaders);
            res.end("Origin mismatch");
            return;
          }
          const reqOpts = { method: req.method, url: targetUrl, session: electron.session.defaultSession, useSessionCookies: false };
          const upReq = electron.net.request(reqOpts);
          if (lib.username) {
            upReq.setHeader("Authorization", `Basic ${Buffer.from(`${lib.username}:${lib.password || ""}`).toString("base64")}`);
          }
          if (typeof req.headers.range === "string" && req.headers.range) {
            upReq.setHeader("Range", req.headers.range);
          }
          let headersSent = false;
          req.on("close", () => { try { upReq.abort(); } catch {} });
          upReq.on("response", (upRes) => {
            const outHdrs = { ...corsHeaders, "Cache-Control": "no-store" };
            for (const hk of ["content-type", "content-length", "content-range", "accept-ranges"]) {
              const v = upRes.headers[hk];
              if (v) outHdrs[hk] = Array.isArray(v) ? v.join(", ") : String(v);
            }
            if (!outHdrs["content-type"]) outHdrs["content-type"] = guessVideoMime(targetUrl);
            headersSent = true;
            res.writeHead(upRes.statusCode || 200, outHdrs);
            upRes.on("data", (chunk) => { if (!res.destroyed) res.write(chunk); });
            upRes.on("end", () => { if (!res.destroyed) res.end(); });
            upRes.on("error", () => { if (!res.destroyed) res.end(); });
          });
          upReq.on("error", () => {
            if (!headersSent && !res.destroyed) {
              res.writeHead(502, corsHeaders);
              res.end("Upstream WebDAV error");
            }
          });
          upReq.end();
          return;
        }
        if (u.pathname === "/local/file" && (req.method === "GET" || req.method === "HEAD")) {
          const filePath = u.searchParams.get("path") || "";
          if (!filePath || !isAllowedLocalVideoPath(filePath)) {
            res.writeHead(403, corsHeaders);
            res.end("Forbidden");
            return;
          }
          let st;
          try {
            st = await promises.stat(filePath);
          } catch {
            res.writeHead(404, corsHeaders);
            res.end("Not Found");
            return;
          }
          if (!st.isFile()) {
            res.writeHead(404, corsHeaders);
            res.end("Not Found");
            return;
          }
          const total = st.size;
          const mime = guessVideoMime(filePath);
          const rangeHdr = typeof req.headers.range === "string" ? req.headers.range : "";
          let start = 0;
          let end = total > 0 ? total - 1 : 0;
          let statusCode = 200;
          const outHdrs = {
            ...corsHeaders,
            "Content-Type": mime,
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store"
          };
          if (rangeHdr && total > 0) {
            const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHdr.trim());
            if (m) {
              if (m[1] !== "") start = Number(m[1]);
              if (m[2] !== "") end = Number(m[2]);
              else end = total - 1;
              if (!Number.isFinite(start) || start < 0) start = 0;
              if (!Number.isFinite(end) || end >= total) end = total - 1;
              if (start <= end && start < total) {
                statusCode = 206;
                outHdrs["Content-Range"] = `bytes ${start}-${end}/${total}`;
              } else {
                res.writeHead(416, { ...corsHeaders, "Content-Range": `bytes */${total}` });
                res.end();
                return;
              }
            }
          }
          const len = total > 0 ? (end - start + 1) : 0;
          outHdrs["Content-Length"] = String(len);
          res.writeHead(statusCode, outHdrs);
          if (req.method === "HEAD" || len === 0) {
            res.end();
            return;
          }
          const rs = node_fs.createReadStream(filePath, { start, end });
          req.once("close", () => { try { rs.destroy(); } catch {} });
          rs.on("error", () => { try { if (!res.destroyed) res.destroy(); } catch {} });
          rs.pipe(res);
          return;
        }
        res.writeHead(404, corsHeaders);
        res.end("Not Found");
      } catch (err) {
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(502, { ...corsHeaders, "Content-Type": "text/plain" });
          res.end(err instanceof Error ? err.message : "HLS Accel Error");
        }
      }
    });
    srv.timeout = 0;
    srv.requestTimeout = 0;
    srv.keepAliveTimeout = 60e3;
    srv.headersTimeout = 60e3;
    srv.on("error", (err) => {
      if (!hlsAccelPort) reject(err);
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      hlsAccelServer = srv;
      hlsAccelPort = typeof addr === "object" && addr ? addr.port : 0;
      resolve(hlsAccelPort);
    });
  }).finally(() => {
    hlsAccelStartPromise = null;
  });
  return hlsAccelStartPromise;
}
function programFiles() {
  const out = [];
  for (const key of ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "LOCALAPPDATA"]) {
    const dir = process.env[key];
    if (dir) out.push(dir);
  }
  const local = process.env["LOCALAPPDATA"];
  if (local) out.push(node_path.join(local, "Programs"));
  return out;
}
function pathDirs() {
  return (process.env["PATH"] ?? "").split(";").filter(Boolean);
}
function candidates() {
  const roots = programFiles();
  const under = (...parts) => roots.map((root) => node_path.join(root, ...parts));
  const onPath = (exe) => pathDirs().map((dir) => node_path.join(dir, exe));
  return [
    {
      name: "PotPlayer",
      paths: [
        ...under("DAUM", "PotPlayer", "PotPlayerMini64.exe"),
        ...under("DAUM", "PotPlayer", "PotPlayerMini.exe"),
        ...under("PotPlayer", "PotPlayerMini64.exe"),
        ...under("PotPlayer", "PotPlayerMini.exe"),
        ...onPath("PotPlayerMini64.exe")
      ]
    },
    {
      name: "mpv",
      paths: [
        ...under("mpv", "mpv.exe"),
        ...under("mpv-player", "mpv.exe"),
        ...under("mpv.net", "mpvnet.exe"),
        ...onPath("mpv.exe")
      ]
    },
    {
      name: "VLC",
      paths: [...under("VideoLAN", "VLC", "vlc.exe"), ...onPath("vlc.exe")]
    },
    {
      name: "MPC-HC",
      paths: [
        ...under("MPC-HC", "mpc-hc64.exe"),
        ...under("MPC-HC64", "mpc-hc64.exe"),
        ...under("K-Lite Codec Pack", "MPC-HC64", "mpc-hc64.exe"),
        ...onPath("mpc-hc64.exe")
      ]
    },
    {
      name: "MPC-BE",
      paths: [...under("MPC-BE x64", "mpc-be64.exe"), ...onPath("mpc-be64.exe")]
    },
    {
      name: "KMPlayer",
      paths: [
        ...under("The KMPlayer", "KMPlayer64.exe"),
        ...under("KMPlayer", "KMPlayer.exe"),
        ...onPath("KMPlayer64.exe")
      ]
    },
    {
      name: "SMPlayer",
      paths: [...under("SMPlayer", "smplayer.exe"), ...onPath("smplayer.exe")]
    }
  ];
}
const DEFAULT_PREFER = [
  "PotPlayer",
  "mpv",
  "VLC",
  "MPC-HC",
  "MPC-BE",
  "KMPlayer",
  "SMPlayer"
];
const ASSOC_EXTS = [".mkv", ".mp4", ".ts", ".flv"];
const NOT_A_PLAYER = /^(mse?edge|chrome|chromium|firefox|brave|opera|quark|vivaldi|360|sogou|qqbrowser|notepad|code|explorer|photos|mspaint|acdsee|wmp11\.assocfile)/i;
function regQuery(args) {
  return new Promise((resolve) => {
    node_child_process.execFile(
      "reg",
      args,
      { windowsHide: true, timeout: 4e3, maxBuffer: 512 * 1024 },
      (err, stdout) => resolve(err ? "" : String(stdout ?? ""))
    );
  });
}
function regValue(out) {
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/REG_(?:EXPAND_)?SZ\s+(.+)$/);
    if (m) return m[1].trim();
  }
  return "";
}
function exeOf(command) {
  const trimmed = command.trim();
  if (!trimmed) return "";
  const quoted = trimmed.match(/^"([^"]+)"/);
  const raw = quoted ? quoted[1] : trimmed.split(/\s+/)[0];
  return /\.exe$/i.test(raw) ? raw : "";
}
async function fromRegistry() {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const ext of ASSOC_EXTS) {
    let progId = regValue(
      await regQuery([
        "query",
        `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ext}\\UserChoice`,
        "/v",
        "ProgId"
      ])
    );
    if (!progId) {
      progId = regValue(await regQuery(["query", `HKCU\\Software\\Classes\\${ext}`, "/ve"])) || regValue(await regQuery(["query", `HKLM\\Software\\Classes\\${ext}`, "/ve"]));
    }
    if (!progId || NOT_A_PLAYER.test(progId)) continue;
    let command = await regQuery(["query", `HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`, "/ve"]);
    if (!regValue(command)) {
      command = await regQuery(["query", `HKLM\\Software\\Classes\\${progId}\\shell\\open\\command`, "/ve"]);
    }
    const exe = exeOf(regValue(command));
    if (!exe || seen.has(exe.toLowerCase()) || !node_fs.existsSync(exe)) continue;
    seen.add(exe.toLowerCase());
    const name = progId.replace(/\.[a-z0-9]+$/i, "").slice(0, 40) || "系统默认";
    out.push({ name, path: exe, source: "registry" });
  }
  return out;
}
async function detectPlayers() {
  const settings = await getSettings();
  const prefer = settings.externalPlayer.prefer?.length ? settings.externalPlayer.prefer : DEFAULT_PREFER;
  const found = [];
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates()) {
    for (const path of candidate.paths) {
      if (seen.has(path) || !node_fs.existsSync(path)) continue;
      seen.add(path);
      found.push({ name: candidate.name, path, source: "scan" });
      break;
    }
  }
  const rank = (info) => {
    const i = prefer.indexOf(info.name);
    return i < 0 ? prefer.length : i;
  };
  found.sort((a, b) => rank(a) - rank(b));
  try {
    const extra = (await fromRegistry()).filter((info) => !seen.has(info.path));
    for (const info of extra) seen.add(info.path);
    found.push(...extra);
  } catch {
  }
  const manual = settings.externalPlayer.command?.trim();
  if (manual && node_fs.existsSync(manual) && !seen.has(manual)) {
    found.unshift({ name: "设置里指定的", path: manual, source: "manual" });
  }
  return found;
}
async function resolvePlayer() {
  const settings = await getSettings();
  const manual = settings.externalPlayer.command?.trim();
  if (manual) {
    if (node_fs.existsSync(manual)) return manual;
    throw new Error(`设置里指定的播放器不存在：${manual}`);
  }
  const found = await detectPlayers();
  return found[0]?.path ?? null;
}
const LOCAL_FOLDERS_KEY = "local-folders";
const VIDEO_EXTS = /* @__PURE__ */ new Set([".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts", ".flv", ".mpg", ".mpeg", ".3gp"]);
const VIDEO_MIMES = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".ts": "video/mp2t",
  ".flv": "video/x-flv",
  ".mpg": "video/mpeg",
  ".mpeg": "video/mpeg",
  ".3gp": "video/3gpp"
};
const allowedLocalRoots = /* @__PURE__ */ new Set();

function guessVideoMime(filePath) {
  const ext = node_path.extname(String(filePath || "")).toLowerCase();
  return VIDEO_MIMES[ext] || "application/octet-stream";
}
function isVideoFile(filePath) {
  return VIDEO_EXTS.has(node_path.extname(String(filePath || "")).toLowerCase());
}
function isPathUnderRoot(filePath, rootPath) {
  try {
    const realOrRes = (p) => {
      try {
        return node_fs.realpathSync.native(p);
      } catch {
        return node_path.resolve(p);
      }
    };
    const f = realOrRes(filePath).toLowerCase();
    const r = realOrRes(rootPath).toLowerCase();
    return f === r || f.startsWith(r.endsWith(node_path.sep) ? r : r + node_path.sep);
  } catch {
    return false;
  }
}
function isAllowedLocalVideoPath(filePath) {
  if (!isVideoFile(filePath)) return false;
  for (const r of allowedLocalRoots) {
    if (isPathUnderRoot(filePath, r)) return true;
  }
  return false;
}
async function readLocalFoldersRaw() {
  const raw = await readStore(LOCAL_FOLDERS_KEY, []);
  const list = Array.isArray(raw) ? raw : [];
  for (const item of list) {
    if (item?.path) allowedLocalRoots.add(node_path.resolve(item.path));
  }
  return list;
}
async function listLocalFolders() {
  const list = await readLocalFoldersRaw();
  return [...list].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}
async function walkVideoDir(rootDir, curDir, depth, out) {
  if (depth > 3 || out.length >= 500) return;
  let entries = [];
  try {
    entries = await promises.readdir(curDir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" }));
  for (const ent of entries) {
    if (out.length >= 500) break;
    if (ent.name.startsWith(".")) continue;
    const full = node_path.join(curDir, ent.name);
    if (ent.isDirectory()) {
      await walkVideoDir(rootDir, full, depth + 1, out);
    } else if (ent.isFile() && isVideoFile(ent.name)) {
      try {
        const st = await promises.stat(full);
        const rel = node_path.relative(rootDir, full).replace(/\\/g, "/");
        out.push({
          name: ent.name.replace(/\.[^.]+$/, ""),
          fileName: ent.name,
          relPath: rel,
          rawPath: full,
          size: st.size,
          mtime: st.mtimeMs
        });
      } catch {
      }
    }
  }
}
async function scanLocalFolder(target) {
  const list = await readLocalFoldersRaw();
  let folderPath = String(target || "").trim();
  const byId = list.find((x) => x.id === folderPath);
  if (byId) folderPath = byId.path;
  if (!folderPath) throw new Error("请选择有效文件夹");
  folderPath = node_path.resolve(folderPath);
  const st = await promises.stat(folderPath).catch(() => null);
  if (!st || !st.isDirectory()) {
    throw new Error("文件夹不存在或无法访问：" + folderPath);
  }
  allowedLocalRoots.add(folderPath);
  const files = [];
  await walkVideoDir(folderPath, folderPath, 0, files);
  const id = node_crypto.createHash("sha1").update(folderPath.toLowerCase()).digest("hex").slice(0, 12);
  const name = node_path.basename(folderPath) || folderPath;
  const idx = list.findIndex((x) => x.id === id || node_path.resolve(x.path).toLowerCase() === folderPath.toLowerCase());
  const rec = { id, name, path: folderPath, fileCount: files.length, addedAt: Date.now() };
  if (idx >= 0) list[idx] = rec;
  else list.unshift(rec);
  writeStore(LOCAL_FOLDERS_KEY, list);
  const port = await ensureHlsAccelServer();
  const origin = port > 0 ? `http://127.0.0.1:${port}` : "";
  return {
    id,
    name,
    path: folderPath,
    files: files.map((f, index) => ({
      ...f,
      index,
      url: origin ? `${origin}/local/file?path=${encodeURIComponent(f.rawPath)}` : `file:///${f.rawPath.replace(/\\/g, "/")}`
    }))
  };
}
async function removeLocalFolder(id) {
  const list = await readLocalFoldersRaw();
  const next = list.filter((x) => x.id !== id);
  writeStore(LOCAL_FOLDERS_KEY, next);
  return next;
}
async function pickLocalFolder() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const result = await electron.dialog.showOpenDialog(mainWindow, {
    title: "选择本地视频文件夹",
    properties: ["openDirectory"]
  });
  if (result.canceled || !result.filePaths.length) return null;
  return scanLocalFolder(result.filePaths[0]);
}

async function openInPlayer(rawUrl, title = "") {
  let url = String(rawUrl ?? "").replace(/[\r\n\0]/g, "").trim();
  const safeTitle = String(title ?? "").replace(/[\r\n\0]/g, "").replace(/^-+/, "").trim().slice(0, 120);
  try {
    const parsed = new URL(url);
    if ((parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") && parsed.pathname === "/local/file") {
      const p = parsed.searchParams.get("path");
      if (p && isAllowedLocalVideoPath(p) && node_fs.existsSync(p)) url = p;
      else throw new Error("拒绝访问未授权的本地文件路径");
    }
  } catch (e) {
    if (e?.message?.includes("拒绝访问")) throw e;
  }
  if (!url || url.startsWith("-")) {
    throw new Error("非法的播放地址格式");
  }
  const isLocalPath = isAllowedLocalVideoPath(url) && node_fs.existsSync(url);
  if (!isLocalPath && !/^(https?|rtmp|rtsp):\/\//i.test(url)) {
    throw new Error("播放地址不是受支持的协议");
  }
  const command = await resolvePlayer();
  if (!command) {
    throw new Error("没有找到可用的外部播放器，请在「设置」里手动指定播放器路径");
  }
  const settings = await getSettings();
  const template = settings.externalPlayer.args?.length ? settings.externalPlayer.args : ["{url}"];
  const args = template.map(
    (arg) => arg.replace(/\{url\}/gi, url).replace(/\{title\}/gi, safeTitle)
  );
  const child = node_child_process.spawn(command, args, { detached: true, stdio: "ignore", shell: false });
  child.unref();
  return { player: command, args };
}
const STATS = "parse-stats";
const CUSTOM = "parses";
const PARSE_TIMEOUT = 8;
const PARSE_BUDGET = 24e3;
const SAMPLE_TARGET = "https://v.qq.com/x/cover/mzc00200mp8vo9b.html";
const MEDIA_RE = /\.(m3u8|mp4|flv|mkv|ts|mov|avi|webm|m4v|mpd|mp3|m4a)(\?|#|$)/i;
const DIRECT_RE = /^(https?|rtmp|rtsp|file):\/\//i;
function isDirectMedia(raw) {
  const url = (raw ?? "").trim();
  if (!url) return false;
  if (/^(rtmp|rtsp|file):/i.test(url)) return true;
  return MEDIA_RE.test(url);
}
function buildParseUrl(template, target) {
  const tpl = (template ?? "").trim();
  if (!tpl) throw new Error("解析接口地址为空");
  if (/\{url\}/i.test(tpl)) return tpl.replace(/\{url\}/gi, encodeURIComponent(target));
  if (/[?&][^=&]*=$/.test(tpl)) return tpl + encodeURIComponent(target);
  const sep = tpl.includes("?") ? "&" : "?";
  return `${tpl}${sep}url=${encodeURIComponent(target)}`;
}
function unescapeUrl(raw) {
  return raw.replace(/\\\//g, "/").replace(/\\u002[fF]/g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&").trim();
}
const URL_KEYS = ["url", "playurl", "play_url", "m3u8", "src", "video", "link", "address"];
const NON_MEDIA_RE = /\.(js|mjs|cjs|css|json|xml|html?|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|map|txt|apk|zip)(\?|#|$)/i;
function looksLikeStream(url) {
  if (isDirectMedia(url)) return true;
  return !NON_MEDIA_RE.test(url);
}
function asPlayable(value) {
  if (typeof value !== "string") return null;
  const url = unescapeUrl(value);
  if (!DIRECT_RE.test(url) || /\s/.test(url)) return null;
  return url;
}
function scanMediaUrl(text) {
  const flat = unescapeUrl(text);
  const hls = /https?:\/\/[^\s'"<>()]+\.m3u8(?:\?[^\s'"<>()]*)?/i.exec(flat);
  if (hls) return hls[0];
  const other = /https?:\/\/[^\s'"<>()]+\.(?:mp4|flv|mkv|mov|webm|m4v|mpd)(?:\?[^\s'"<>()]*)?/i.exec(flat);
  return other ? other[0] : null;
}
function deepFindUrl(node, depth = 0) {
  if (node == null || depth > 4) return null;
  const direct = asPlayable(node);
  if (direct) return direct;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = deepFindUrl(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof node !== "object") return null;
  const obj = node;
  for (const key of Object.keys(obj)) {
    if (!URL_KEYS.includes(key.toLowerCase())) continue;
    const hit = deepFindUrl(obj[key], depth + 1);
    if (hit) return hit;
  }
  for (const key of ["data", "result", "info", "content"]) {
    if (key in obj) {
      const hit = deepFindUrl(obj[key], depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}
function extractUrl(body, options = {}) {
  const text = (body ?? "").trim();
  if (!text) return null;
  const accept = (value) => {
    if (!value) return null;
    if (options.requireMedia) return isDirectMedia(value) ? value : null;
    return looksLikeStream(value) ? value : null;
  };
  const bare = accept(asPlayable(text));
  if (bare) return bare;
  try {
    const hit = accept(deepFindUrl(parseLooseJson(text)));
    if (hit) return hit;
  } catch {
  }
  const scanned = scanMediaUrl(text);
  if (scanned) return scanned;
  const patterns = [
    /\bvar\s+main\s*=\s*['"]([^'"]+)['"]/i,
    /\bvar\s+url\s*=\s*['"]([^'"]+)['"]/i,
    /"url"\s*:\s*"([^"]+)"/i,
    /'url'\s*:\s*'([^']+)'/i,
    /"playUrl"\s*:\s*"([^"]+)"/i,
    /<video[^>]+src=["']([^"']+)["']/i,
    /<source[^>]+src=["']([^"']+)["']/i,
    /(?:src|url)\s*=\s*["'](https?:\\?\/\\?\/[^"']+)["']/i
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(new RegExp(re.source, `${re.flags.replace("g", "")}g`))) {
      const url = accept(asPlayable(m[1]));
      if (url) return url;
    }
  }
  const pm = /player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i.exec(text);
  if (pm) {
    try {
      const data = JSON.parse(pm[1]);
      const hit = accept(deepFindUrl(data));
      if (hit) return hit;
    } catch {
    }
  }
  return null;
}
function extractRedirect(body, base) {
  const text = (body ?? "").trim();
  if (!text) return null;
  const patterns = [
    /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*?url=([^"';\s>]+)/i,
    /content=["'][^"']*?url=([^"';\s>]+)["'][^>]*http-equiv=["']?refresh/i,
    /(?:window\.)?location\.href\s*=\s*['"]([^'"]+)['"]/i,
    /(?:window\.)?location\.replace\(\s*['"]([^'"]+)['"]/i,
    /(?:window\.)?location\s*=\s*['"]([^'"]+)['"]/i
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    const raw = unescapeUrl(m[1]);
    if (!/^https?:\/\//i.test(raw)) continue;
    try {
      const resolved = new URL(raw, base).toString();
      if (resolved !== base) return resolved;
    } catch {
    }
  }
  return null;
}
function flagsOf(item) {
  const ext = item.ext;
  const raw = ext?.flag;
  if (Array.isArray(raw)) return raw.map((v) => String(v).trim()).filter(Boolean);
  if (typeof raw === "string") {
    return raw.split(/[,|]/).map((v) => v.trim()).filter(Boolean);
  }
  return [];
}
async function configParses() {
  const sources = await listSources();
  const out = [];
  for (const source of sources) {
    if (!source.enabled) continue;
    const parsed = getParsed(source.id);
    if (parsed?.parses?.length) out.push(...parsed.parses);
  }
  return out;
}
function emptyStat() {
  return { ok: 0, fail: 0, lastOk: 0, lastMs: 0 };
}
async function listParses() {
  const stats = await readStore(STATS, {});
  const custom = await readStore(CUSTOM, []);
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (item, origin) => {
    const url = (item.url ?? "").trim();
    if (!url || seen.has(url)) return;
    seen.add(url);
    const name = (item.name ?? "").trim();
    out.push({
      name: name || url,
      type: Number(item.type ?? 1),
      url,
      ext: item.ext,
      origin,
      flags: flagsOf(item),
      stat: stats[url] ?? emptyStat()
    });
  };
  for (const item of await configParses()) push(item, "config");
  for (const item of Array.isArray(custom) ? custom : []) push(item, "custom");
  return out;
}
async function addParse(input) {
  const url = (input.url ?? "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("解析接口地址要以 http(s):// 开头");
  const all = await listParses();
  if (all.some((p) => p.url === url)) throw new Error("这条解析接口已经有了");
  const custom = await readStore(CUSTOM, []);
  const flags = (input.flags ?? []).map((f) => f.trim()).filter(Boolean);
  custom.push({
    name: (input.name ?? "").trim() || url,
    type: Number(input.type ?? 1),
    url,
    ext: flags.length ? { flag: flags } : void 0
  });
  writeStore(CUSTOM, custom);
  return listParses();
}
async function removeParse(url) {
  const custom = await readStore(CUSTOM, []);
  writeStore(
    CUSTOM,
    custom.filter((item) => (item.url ?? "").trim() !== url.trim())
  );
  return listParses();
}
async function resetParseStats() {
  writeStore(STATS, {});
  return listParses();
}
function scoreOf(stat) {
  const rate = (stat.ok + 1) / (stat.ok + stat.fail + 2);
  const speed = stat.lastMs > 0 ? Math.max(0, 1 - Math.min(stat.lastMs, 8e3) / 8e3) : 0.5;
  return rate * 2 + speed;
}
function orderParses(list, flag2, prefer) {
  const tier = (p) => {
    if (prefer && (p.name === prefer || p.url === prefer)) return 0;
    const flags = p.flags;
    if (flags.length && flag2 && flags.some((f) => f.toLowerCase() === flag2.toLowerCase())) return 1;
    if (!flags.length) return 2;
    return 3;
  };
  const kind = (p) => p.type === 0 ? 1 : 0;
  return [...list].sort((a, b) => {
    const t = tier(a) - tier(b);
    if (t !== 0) return t;
    const k = kind(a) - kind(b);
    if (k !== 0) return k;
    return scoreOf(b.stat) - scoreOf(a.stat);
  });
}
function headersOf(item) {
  const ext = item.ext;
  const out = {};
  if (ext?.header && typeof ext.header === "object") {
    for (const [k, v] of Object.entries(ext.header)) {
      if (typeof v === "string") out[k] = v;
    }
  }
  if (!out.Referer) out.Referer = item.url;
  return out;
}
const MAX_HOPS = 3;
async function walk(start, headers, label, strict = false) {
  const started = Date.now();
  let current = start;
  try {
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const api = current;
      const res = await request(api, { timeout: PARSE_TIMEOUT, header: headers });
      const ms = Date.now() - started;
      if (res.finalUrl && res.finalUrl !== api && isDirectMedia(res.finalUrl)) {
        return { name: label, ok: true, ms, url: res.finalUrl };
      }
      const text = decodeResponse(res);
      const found = extractUrl(text, { requireMedia: strict });
      if (found && found !== api) return { name: label, ok: true, ms, url: found };
      const next = extractRedirect(text, res.finalUrl || api);
      if (!next || next === api) break;
      current = next;
    }
    return {
      name: label,
      ok: false,
      ms: Date.now() - started,
      error: current === start ? "没有拿到可识别的播放地址" : "跟着跳转找了几跳，还是没拿到播放地址"
    };
  } catch (err) {
    return { name: label, ok: false, ms: Date.now() - started, error: err.message };
  }
}
const DIRECT_LABEL = "直接从播放页里取";
async function tryDirect(target) {
  const headers = {};
  try {
    headers.Referer = `${new URL(target).origin}/`;
  } catch {
  }
  return walk(target, headers, DIRECT_LABEL, true);
}
async function tryParse(item, target) {
  return walk(buildParseUrl(item.url, target), headersOf(item), item.name);
}
async function recordStat(url, attempt) {
  const stats = await readStore(STATS, {});
  const cur = stats[url] ?? emptyStat();
  stats[url] = attempt.ok ? { ok: cur.ok + 1, fail: cur.fail, lastOk: Date.now(), lastMs: attempt.ms } : {
    ok: cur.ok,
    fail: cur.fail + 1,
    lastOk: cur.lastOk,
    lastMs: cur.lastMs,
    lastError: attempt.error
  };
  writeStore(STATS, stats);
}
async function resolvePlayUrl(rawUrl, options = {}) {
  const url = (rawUrl ?? "").trim();
  if (!url) throw new Error("没有播放地址");
  if (isDirectMedia(url)) {
    return { ok: true, url, direct: true, ms: 0, attempts: [] };
  }
  const list = await listParses();
  const started = Date.now();
  const attempts = [];
  const direct = await tryDirect(url);
  attempts.push(direct);
  if (direct.ok && direct.url) {
    return {
      ok: true,
      url: direct.url,
      direct: false,
      parseName: direct.name,
      ms: Date.now() - started,
      attempts
    };
  }
  if (!list.length) {
    return {
      ok: false,
      url: "",
      direct: false,
      ms: Date.now() - started,
      attempts,
      error: "这个地址是网页而不是直链，播放页里也没找到播放地址，而配置里一条解析接口都没有"
    };
  }
  const ordered = orderParses(list, options.flag, options.prefer);
  for (const item of ordered) {
    if (Date.now() - started > PARSE_BUDGET) {
      attempts.push({ name: item.name, ok: false, ms: 0, error: "整体超时，没轮到这条" });
      continue;
    }
    const attempt = await tryParse(item, url);
    attempts.push(attempt);
    await recordStat(item.url, attempt);
    if (attempt.ok && attempt.url) {
      return {
        ok: true,
        url: attempt.url,
        direct: false,
        parseName: attempt.name,
        ms: Date.now() - started,
        attempts
      };
    }
  }
  const reason = attempts.find((a) => a.error)?.error ?? "未知原因";
  return {
    ok: false,
    url: "",
    direct: false,
    ms: Date.now() - started,
    attempts,
    error: `${attempts.length} 条路子都没能换出地址（${reason}）`
  };
}
async function testParse(parseUrl, target) {
  const use = (target ?? "").trim() || SAMPLE_TARGET;
  const list = await listParses();
  const item = list.find((p) => p.url === parseUrl);
  if (!item) throw new Error("没有这条解析接口");
  const attempt = await tryParse(item, use);
  await recordStat(item.url, attempt);
  return {
    ok: attempt.ok,
    ms: attempt.ms,
    target: use,
    url: attempt.url,
    error: attempt.error
  };
}
const BUNDLED_FLAG = "bundled-sources";
const BUNDLED_VER_FLAG = "bundled-sources-ver";
const BUNDLED_VER = 4;
const PUBLIC_CMS = {
  id: "public-cms",
  name: "公开可用源（苹果CMS 高画质精选）",
  desc: "精选 15 个实测高画质标准苹果CMS v10 接口（1080P/高码率优先排序）+ 1 个公开 IPv4 直播源。",
  siteCount: 15,
  liveCount: 1,
  config: {
    format: "tvbox-desktop/1",
    name: "公开可用源（苹果CMS 高画质精选）",
    note: "标准苹果CMS v10 公开采集接口集合，按实测 1080P/高码率与连通性排序。",
    sites: [
      { key: "zdzy", name: "最大资源", type: "cms", api: "https://api.zuidapi.com/api.php/provide/vod", searchable: 1 },
      { key: "ukzy", name: "U酷资源", type: "cms", api: "https://api.ukuapi88.com/api.php/provide/vod", searchable: 1 },
      { key: "wjzy", name: "无尽资源", type: "cms", api: "https://api.wujinapi.me/api.php/provide/vod", searchable: 1 },
      { key: "ffzy", name: "非凡资源", type: "cms", api: "https://api.ffzyapi.com/api.php/provide/vod", searchable: 1 },
      { key: "hhzy", name: "豪华资源", type: "cms", api: "https://hhzyapi.com/api.php/provide/vod", searchable: 1 },
      { key: "jczy", name: "金鹰资源", type: "cms", api: "https://jyzyapi.com/provide/vod/from/jinyingm3u8", searchable: 1 },
      { key: "guangsu", name: "光速资源", type: "cms", api: "https://api.guangsuapi.com/api.php/provide/vod", searchable: 1 },
      { key: "modu", name: "魔都资源", type: "cms", api: "https://www.mdzyapi.com/api.php/provide/vod", searchable: 1 },
      { key: "suoni", name: "索尼资源", type: "cms", api: "https://suoniapi.com/api.php/provide/vod", searchable: 1 },
      { key: "hnzy", name: "红牛资源", type: "cms", api: "https://www.hongniuzy2.com/api.php/provide/vod", searchable: 1 },
      { key: "bfzy", name: "暴风资源", type: "cms", api: "https://bfzyapi.com/api.php/provide/vod", searchable: 1 },
      { key: "dyttzy", name: "电影天堂资源", type: "cms", api: "https://caiji.dyttzyapi.com/api.php/provide/vod", searchable: 1 },
      { key: "jszy", name: "极速资源", type: "cms", api: "https://jszyapi.com/api.php/provide/vod", searchable: 1 },
      { key: "tyys", name: "天涯资源", type: "cms", api: "https://tyyszy.com/api.php/provide/vod", searchable: 1 },
      { key: "subo", name: "素博资源", type: "cms", api: "https://subocaiji.com/api.php/provide/vod", searchable: 1 }
    ],
    // 只留 IPv4 那一条。实测 Gather.m3u 的 123 条线路里 108 条（88%）拉不起来，
    // 而且它和 iptv4.txt 一个重名的频道都没有（补不上线路），留着只会让频道列表
    // 里多出一堆点开就失败的卡。
    lives: [
      {
        name: "公开直播源·IPv4（txt）",
        type: 0,
        url: "https://live.zbds.top/tv/iptv4.txt"
      }
    ],
    tvboxDesktop: {
      home: {
        sections: [
          { title: "最近更新", site: "zdzy" },
          { title: "电影 · 动作片", site: "wjzy", typeId: 6 },
          { title: "电视剧 · 国产剧", site: "ukzy", typeId: 13 },
          { title: "动漫 · 最近更新", site: "wjzy", typeId: 4 },
          { title: "热播精选", site: "hhzy" }
        ]
      }
    }
  }
};
const SOURCE_PRESETS = [PUBLIC_CMS];
function listPresets() {
  return SOURCE_PRESETS.map(({ id, name, desc, siteCount, liveCount }) => ({
    id,
    name,
    desc,
    siteCount,
    liveCount
  }));
}
async function addPreset(id) {
  const preset = SOURCE_PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error("没有这个内置订阅");
  const dir = node_path.join(electron.app.getPath("userData"), "presets");
  node_fs.mkdirSync(dir, { recursive: true });
  const file = node_path.join(dir, `${preset.id}.json`);
  node_fs.writeFileSync(file, JSON.stringify(preset.config, null, 2), "utf8");
  const existing = await listSources();
  const already = existing.find((s) => s.url === file);
  if (already) throw new Error("这个内置订阅已经添加过了");
  return addSource({ name: preset.name, url: file, kind: "file" });
}
async function ensureBundledSources() {
  if (SOURCE_PRESETS.length === 0) return false;
  const preset = SOURCE_PRESETS[0];
  const alreadyBundled = await readStore(BUNDLED_FLAG, false);
  const bundledVer = Number(await readStore(BUNDLED_VER_FLAG, 0)) || 0;
  if (alreadyBundled) {
    if (bundledVer >= BUNDLED_VER) return false;
    try {
      const existing = await listSources();
      const target = existing.find((s) => String(s.url || "").includes(preset.id));
      if (target) {
        if (target.url.startsWith("store://")) {
          writeStore(target.url.slice(8), JSON.stringify(preset.config));
        } else if (typeof node_fs !== "undefined") {
          node_fs.mkdirSync(node_path.dirname(target.url), { recursive: true });
          node_fs.writeFileSync(target.url, JSON.stringify(preset.config, null, 2), "utf8");
        }
        await writeStore(BUNDLED_VER_FLAG, BUNDLED_VER);
        await syncSource(target.id);
        return true;
      }
      await writeStore(BUNDLED_VER_FLAG, BUNDLED_VER);
    } catch (err) {
      console.error("[presets] 升级内置订阅失败：", err);
    }
    return false;
  }
  const existing = await listSources();
  if (existing.length) {
    await writeStore(BUNDLED_FLAG, true);
    await writeStore(BUNDLED_VER_FLAG, BUNDLED_VER);
    return false;
  }
  try {
    const source = await addPreset(preset.id);
    await writeStore(BUNDLED_FLAG, true);
    await writeStore(BUNDLED_VER_FLAG, BUNDLED_VER);
    await syncSource(source.id);
    return true;
  } catch (err) {
    console.error("[presets] 首启写入内置订阅失败：", err);
    return false;
  }
}
const streamProbeCache = /* @__PURE__ */ new Map();
async function probeStreamQuality(rawUrl, referer = "") {
  const url = String(rawUrl || "").trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false };
  const hit = streamProbeCache.get(url);
  if (hit && Date.now() - hit.at < 10 * 60 * 1e3) return hit.data;
  const headers = { "User-Agent": DEFAULT_UA };
  if (referer) headers.Referer = referer;
  try {
    const t0 = Date.now();
    const text = await fetchText(url, { timeout: 4, header: headers });
    const ms = Date.now() - t0;
    let width = 0, height = 0, bwKbps = 0, mediaUrl = url, mediaText = text;
    if (/#EXT-X-STREAM-INF/i.test(text)) {
      const ls = text.split(/\r?\n/);
      let bestUri = "";
      for (let i = 0; i < ls.length; i++) {
        if (ls[i].startsWith("#EXT-X-STREAM-INF")) {
          const rm = /RESOLUTION=(\d+)x(\d+)/i.exec(ls[i]);
          const bm = /BANDWIDTH=(\d+)/i.exec(ls[i]);
          const curBw = bm ? Math.round(Number(bm[1]) / 1e3) : 0;
          const curH = rm ? Number(rm[2]) : 0;
          const curW = rm ? Number(rm[1]) : 0;
          if (curH > height || curH === height && curBw >= bwKbps) {
            width = curW;
            height = curH;
            bwKbps = curBw;
            const nx = (ls[i + 1] || "").trim();
            if (nx && !nx.startsWith("#")) bestUri = nx;
          }
        }
      }
      if (bestUri) {
        try {
          mediaUrl = new URL(bestUri, url).toString();
          mediaText = await fetchText(mediaUrl, { timeout: 3.5, header: headers });
        } catch {
        }
      }
    }
    const ls = String(mediaText || "").split(/\r?\n/);
    const discCount = ls.filter((l) => l.trim() === "#EXT-X-DISCONTINUITY").length;
    const segs = ls.filter((l) => l.trim() && !l.trim().startsWith("#"));
    const durs = ls.filter((l) => l.startsWith("#EXTINF:")).map((l) => Number.parseFloat(l.slice(8)) || 0);
    let estKbps = bwKbps;
    if (!estKbps && segs.length >= 4) {
      const mid = Math.floor(segs.length / 2);
      try {
        const segUrl = new URL(segs[mid], mediaUrl).toString();
        const hr = await request(segUrl, { method: "HEAD", timeout: 3, header: headers });
        const cl = Number(hr?.headers?.["content-length"] || 0);
        const d = durs[mid] || 5;
        if (cl > 0 && d > 0) estKbps = Math.round(cl * 8 / d / 1e3);
      } catch {
      }
    }
    const effH = Math.max(height, width >= 3800 ? 2160 : width >= 2500 ? 1440 : width >= 1900 ? 1080 : width >= 1260 ? 720 : 0);
    const label = effH >= 2160 ? "4K" : effH >= 1440 ? "2K" : effH >= 1000 ? "1080P" : effH >= 700 ? "720P" : estKbps >= 2200 ? "1080P~" : estKbps >= 1100 ? "720P~" : estKbps > 0 ? "标清" : "";
    const out = {
      ok: true,
      ms,
      width,
      height,
      kbps: estKbps,
      label,
      discCount,
      adSuspect: discCount >= 2
    };
    streamProbeCache.set(url, { at: Date.now(), data: out });
    if (streamProbeCache.size > 120) {
      const firstKey = streamProbeCache.keys().next().value;
      if (firstKey) streamProbeCache.delete(firstKey);
    }
    return out;
  } catch {
    return { ok: false };
  }
}
function resolveDataDir() {
  if (!electron.app.isPackaged) {
    return node_path.join(electron.app.getAppPath(), "data");
  }
  const exeDir = node_path.dirname(electron.app.getPath("exe"));
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR) || node_fs.existsSync(node_path.join(exeDir, ".portable"));
  if (isPortable) {
    return node_path.join(process.env.PORTABLE_EXECUTABLE_DIR || exeDir, "data");
  }
  return node_path.join(electron.app.getPath("appData"), "TVBox Desktop Data");
}
const DATA_DIR = resolveDataDir();
function migrateLegacyData(legacyDirs) {
  const dirs = Array.isArray(legacyDirs) ? legacyDirs : [legacyDirs];
  for (const legacy of dirs) {
    if (!legacy || legacy === DATA_DIR) continue;
    for (const name of ["settings", "sources", "sites", "history", "favorites", "play-state", "parses", "bundled-sources", "bundled-sources-ver"]) {
      const from = node_path.join(legacy, `${name}.json`);
      const to = node_path.join(DATA_DIR, `${name}.json`);
      if (node_fs.existsSync(to) || !node_fs.existsSync(from)) continue;
      try {
        node_fs.copyFileSync(from, to);
      } catch {
      }
    }
  }
}
function redirectUserData() {
  const legacy = electron.app.getPath("userData");
  const exeData = electron.app.isPackaged ? node_path.join(node_path.dirname(electron.app.getPath("exe")), "data") : "";
  try {
    node_fs.mkdirSync(DATA_DIR, { recursive: true });
    electron.app.setPath("userData", DATA_DIR);
    electron.app.setPath("sessionData", node_path.join(DATA_DIR, "session"));
  } catch (err) {
    console.error("[data] 无法切到数据目录，继续用默认目录：", err);
    return;
  }
  migrateLegacyData([legacy, exeData]);
}
redirectUserData();
let mainWindow = null;
let lastDesktopBounds = { width: 1440, height: 900 };
function applyWindowThemeOverlay(win, themePref) {
  if (!win || win.isDestroyed()) return;
  const isLight = themePref === "light" || (themePref === "system" && !electron.nativeTheme.shouldUseDarkColors);
  const bg = isLight ? "#f5f5f7" : "#0d0e11";
  const barBg = isLight ? "#f5f5f7" : "#0d0e11";
  const sym = isLight ? "#18191c" : "#9ca3af";
  try {
    win.setBackgroundColor(bg);
    if (typeof win.setTitleBarOverlay === "function") {
      win.setTitleBarOverlay({ color: barBg, symbolColor: sym, height: 52 });
    }
  } catch {
  }
}
async function createWindow() {
  const curSet = await getSettings();
  const saved = curSet.window;
  const initW = saved.width || DEFAULT_SETTINGS.window.width;
  const initH = saved.height || DEFAULT_SETTINGS.window.height;
  if (initW > 768) lastDesktopBounds = { width: initW, height: initH };
  const isLightTheme = curSet.theme === "light" || (curSet.theme === "system" && !electron.nativeTheme.shouldUseDarkColors);
  const isWin = process.platform === "win32";
  mainWindow = new electron.BrowserWindow({
    width: initW,
    height: initH,
    minWidth: 360,
    minHeight: 560,
    show: false,
    backgroundColor: isLightTheme ? "#f5f5f7" : "#0d0e11",
    autoHideMenuBar: true,
    ...isWin ? {
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: isLightTheme ? "#f5f5f7" : "#0d0e11",
        symbolColor: isLightTheme ? "#18191c" : "#9ca3af",
        height: 52
      }
    } : {},
    webPreferences: {
      preload: node_path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // 必须关掉：渲染进程的页面源是 file://，而海报图与 m3u8 分片大多来自
      // 第三方 http(s) 站点，hls.js 用 XHR 拉分片时会被同源策略拦下。
      webSecurity: false
    }
  });
  mainWindow.on("ready-to-show", () => mainWindow?.show());
  let resizeTimer = null;
  mainWindow.on("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isMaximized() || mainWindow.isMinimized()) return;
      const [width, height] = mainWindow.getSize();
      void saveSettings({ window: { width, height } });
    }, 400);
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(String(url || ""))) {
      void electron.shell.openExternal(url);
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    const u = String(targetUrl || "");
    if (/^file:\/\//i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(u)) void electron.shell.openExternal(u);
  });
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(node_path.join(__dirname, "../renderer/index.html"));
  }
}
let remotePushServer = null;
let remotePushPort = 0;
let remotePushToken = "";
function getLanIpv4() {
  const nets = node_os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const ni of list || []) {
      if (ni.family === "IPv4" && !ni.internal && !ni.address.startsWith("169.254.")) return ni.address;
    }
  }
  return "127.0.0.1";
}
function buildRemotePushHtml(token) {
  const safeTok = JSON.stringify(String(token || ""));
  return REMOTE_PUSH_HTML.replace("headers:{'Content-Type':'application/json'}", `headers:{'Content-Type':'application/json','X-TVBox-Token':${safeTok}}`);
}
const REMOTE_PUSH_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/><title>TVBox 虚拟遥控器</title><style>*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#0b0c0f;color:#f4f4f5;padding:16px}.card{max-width:440px;margin:0 auto 12px;background:#14161a;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:16px}h1{font-size:16px;margin:0 0 4px;color:#f4f4f5}p{margin:0 0 10px;color:#9ca3af;font-size:12px}input{width:100%;height:42px;padding:0 12px;border:1px solid rgba(255,255,255,.12);border-radius:10px;background:#0d0e11;color:#f4f4f5;font-size:14px;margin-bottom:8px;outline:none}button{width:100%;height:40px;border:none;border-radius:10px;background:#f4f4f5;color:#0b0c0f;font-size:14px;font-weight:600;cursor:pointer}.row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px}.btn-dark{background:#1e2128;color:#f4f4f5;border:1px solid rgba(255,255,255,.1)}.btn-gold{background:rgba(226,184,121,.16);color:#e2b879;border:1px solid rgba(226,184,121,.45)}.msg{margin-top:8px;font-size:12px;color:#e2b879;min-height:16px}</style></head><body><div class="card"><h1>虚拟遥控器</h1><p>实时控制当前 TVBox 播放进度与切集</p><div class="row"><button class="btn-dark" onclick="mc('rw')">⏪ -10s</button><button class="btn-gold" onclick="mc('playpause')">⏯ 暂停/播</button><button class="btn-dark" onclick="mc('ff')">+10s ⏩</button></div><div class="row"><button class="btn-dark" onclick="mc('prev')">⏮ 上一集</button><button class="btn-dark" onclick="mc('fs')">⛶ 全屏</button><button class="btn-dark" onclick="mc('next')">下一集 ⏭</button></div><div class="row"><button class="btn-dark" onclick="mc('voldown')">🔉 音量-</button><button class="btn-dark" onclick="mc('skip')">⚡ 跳过+15s</button><button class="btn-dark" onclick="mc('volup')">🔊 音量+</button></div><div id="m0" class="msg"></div></div><div class="card"><h1>语音 / 文字搜片</h1><p>输入片名，立即在大屏或电脑端搜索</p><input id="wd" placeholder="例如：流浪地球 / 法医秦明" onkeydown="if(event.key==='Enter')ss()"/><button onclick="ss()">立即搜索</button><div id="m1" class="msg"></div></div><div class="card"><h1>推送在线视频源</h1><p>粘贴 JSON 订阅地址</p><input id="sn" placeholder="名称（可选）"/><input id="su" placeholder="https://.../sources.json"/><button class="btn-dark" onclick="sr()">推送并同步</button><div id="m2" class="msg"></div></div><script>async function p(d){const r=await fetch('/remote/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});if(!r.ok)throw new Error('HTTP '+r.status)}async function mc(action){try{await p({type:'media',action});document.getElementById('m0').textContent='已发送：'+action}catch(e){document.getElementById('m0').textContent=e.message}}async function ss(){const wd=document.getElementById('wd').value.trim();if(!wd)return;try{await p({type:'search',wd});document.getElementById('m1').textContent='已推送搜索：'+wd}catch(e){document.getElementById('m1').textContent=e.message}}async function sr(){const url=document.getElementById('su').value.trim(),name=document.getElementById('sn').value.trim();if(!/^https?:\\/\\//i.test(url))return;try{await p({type:'source',url,name});document.getElementById('m2').textContent='已推送订阅源'}catch(e){document.getElementById('m2').textContent=e.message}}</script></body></html>`;
let lanPartyRoom = null;
function ensureLanPartyRoom() {
  if (!lanPartyRoom) {
    lanPartyRoom = {
      code: node_crypto.randomBytes(3).toString("hex").toUpperCase(),
      state: { title: "", epName: "", siteKey: "", vodId: "", lineIndex: 0, epIndex: 0, url: "", time: 0, paused: true, updatedAt: Date.now() },
      messages: []
    };
  }
  return lanPartyRoom;
}
async function startRemotePushServer() {
  if (remotePushServer && remotePushPort > 0) {
    return { url: `http://${getLanIpv4()}:${remotePushPort}/?token=${remotePushToken}`, port: remotePushPort, token: remotePushToken };
  }
  remotePushToken = node_crypto.randomBytes(6).toString("hex");
  await new Promise((resolve, reject) => {
    const srv = node_http.createServer((req, res) => {
      const parsedU = new URL(req.url || "/", "http://127.0.0.1");
      const reqTok = String(req.headers["x-tvbox-token"] || parsedU.searchParams.get("token") || "");
      if (parsedU.pathname === "/_party/state" && req.method === "GET") {
        if (!remotePushToken || reqTok !== remotePushToken) {
          res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
          res.end('{"ok":false,"error":"未授权"}');
          return;
        }
        const code = String(parsedU.searchParams.get("code") || "").trim().toUpperCase();
        if (!lanPartyRoom || (code && lanPartyRoom.code !== code)) {
          res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
          res.end('{"ok":false,"error":"房间不存在或已关闭"}');
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, code: lanPartyRoom.code, state: lanPartyRoom.state, messages: lanPartyRoom.messages.slice(-30) }));
        return;
      }
      if (parsedU.pathname === "/_party/chat" && req.method === "POST") {
        if (!remotePushToken || reqTok !== remotePushToken) {
          res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
          res.end('{"ok":false}');
          return;
        }
        let body = "";
        req.on("data", (c) => { body += c; if (body.length > 4096) req.destroy(); });
        req.on("end", () => {
          try {
            const msg = JSON.parse(body || "{}");
            const code = String(msg.code || parsedU.searchParams.get("code") || "").trim().toUpperCase();
            if (!lanPartyRoom || (code && lanPartyRoom.code !== code)) {
              res.writeHead(404); res.end('{"ok":false}'); return;
            }
            const text = String(msg.text || "").trim().slice(0, 120);
            if (text) {
              const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sender: String(msg.sender || "伙伴").slice(0, 20), text, ts: Date.now() };
              lanPartyRoom.messages.push(entry);
              if (lanPartyRoom.messages.length > 40) lanPartyRoom.messages.splice(0, lanPartyRoom.messages.length - 40);
            }
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end('{"ok":true}');
          } catch {
            res.writeHead(400); res.end('{"ok":false}');
          }
        });
        return;
      }
      if (req.method === "POST" && parsedU.pathname === "/remote/push") {
        if (!remotePushToken || reqTok !== remotePushToken) {
          res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
          res.end('{"ok":false,"error":"未授权访问，请重新扫码或携带配对码"}');
          return;
        }
        let body = "";
        req.on("data", (c) => {
          body += c;
          if (body.length > 16384) req.destroy();
        });
        req.on("end", () => {
          try {
            const cmd = JSON.parse(body || "{}");
            const allowedTypes = new Set(["search", "source", "play", "media"]);
            if (!cmd || !allowedTypes.has(cmd.type)) {
              res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
              res.end('{"ok":false,"error":"不支持的指令"}');
              return;
            }
            if (cmd.type === "source" && !/^https?:\/\//i.test(String(cmd.url || ""))) {
              res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
              res.end('{"ok":false,"error":"仅支持 http/https 源地址"}');
              return;
            }
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send(IPC.remoteCommand, cmd);
            }
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end('{"ok":true}');
          } catch {
            res.writeHead(400);
            res.end('{"ok":false}');
          }
        });
        return;
      }
      if (!remotePushToken || reqTok !== remotePushToken) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("TVBox Remote: 配对凭证无效，请扫描应用内二维码访问。");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" });
      res.end(buildRemotePushHtml(remotePushToken));
    });
    srv.on("error", reject);
    srv.listen(0, "0.0.0.0", () => {
      const addr = srv.address();
      remotePushServer = srv;
      remotePushPort = addr && typeof addr === "object" ? addr.port : 0;
      resolve();
    });
  });
  return { url: `http://${getLanIpv4()}:${remotePushPort}/?token=${remotePushToken}`, port: remotePushPort, token: remotePushToken };
}
function stopRemotePushServer() {
  try {
    remotePushServer?.close();
  } catch {
  }
  remotePushServer = null;
  remotePushPort = 0;
  remotePushToken = "";
  return { ok: true };
}
const UPDATE_REPO = "Anuanshu1/tvbox-desktop";
const GITHUB_MIRROR_PREFIXES = [
  { prefix: "https://gh-proxy.com/", label: "加速节点1" },
  { prefix: "https://ghfast.top/", label: "加速节点2" },
  { prefix: "https://mirror.ghproxy.com/", label: "加速节点3" }
];
const UPDATE_CHECK_URLS = [
  `https://github.com/${UPDATE_REPO}/releases/download/latest/version.json`,
  `https://gh-proxy.com/https://github.com/${UPDATE_REPO}/releases/download/latest/version.json`,
  `https://ghfast.top/https://github.com/${UPDATE_REPO}/releases/download/latest/version.json`,
  `https://api.github.com/repos/${UPDATE_REPO}/releases/tags/latest`,
  `https://raw.githubusercontent.com/${UPDATE_REPO}/main/version.json`,
  `https://cdn.jsdelivr.net/gh/${UPDATE_REPO}@main/version.json`
];
function buildMirrorCandidates(rawUrl) {
  const u = String(rawUrl || "").trim();
  if (!/^https:\/\/(github\.com|raw\.githubusercontent\.com)\//i.test(u)) {
    return [{ url: u, label: "官方源" }];
  }
  return [
    { url: u, label: "官方源" },
    ...GITHUB_MIRROR_PREFIXES.map((m) => ({ url: `${m.prefix}${u}`, label: m.label }))
  ];
}
function formatSpeedText(bytesPerSec) {
  const bps = Number(bytesPerSec) || 0;
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
  return bps > 0 ? `${Math.round(bps)} B/s` : "";
}
async function raceMirrorCandidates(candidates) {
  if (candidates.length <= 1) return candidates;
  const controllers = candidates.map(() => new AbortController());
  const ranked = [];
  await new Promise((resolve) => {
    let settled = false;
    let remaining = candidates.length;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      for (const c of controllers) {
        try {
          c.abort();
        } catch {
        }
      }
      resolve();
    };
    const guard = setTimeout(finish, 4500);
    candidates.forEach((cand, idx) => {
      const t0 = Date.now();
      chromiumRequest(cand.url, {
        method: "GET",
        headers: {
          "User-Agent": "TVBox-Desktop-Updater",
          Range: "bytes=0-16383"
        },
        timeoutMs: 4200,
        signal: controllers[idx].signal
      }).then((res) => {
        const ct = String(res?.headers?.["content-type"] || "").toLowerCase();
        if (res?.ok && res.buffer && res.buffer.length > 0 && !ct.includes("text/html")) {
          ranked.push({ cand, ms: Date.now() - t0 });
          if (ranked.length === 1) finish();
        }
      }).catch(() => void 0).finally(() => {
        remaining--;
        if (remaining <= 0) finish();
      });
    });
  });
  if (!ranked.length) return candidates;
  const winner = ranked[0].cand;
  return [winner, ...candidates.filter((c) => c.url !== winner.url)];
}
async function downloadFastFromMirrors(rawUrl, { taskLabel = "更新包", validate, onProgress } = {}) {
  const baseCandidates = buildMirrorCandidates(rawUrl);
  onProgress?.({ stage: "downloading", percent: 2, text: `正在测速选择最快线路下载${taskLabel}…` });
  const ordered = await raceMirrorCandidates(baseCandidates);
  let lastErr = "";
  for (let i = 0; i < ordered.length; i++) {
    const { url, label } = ordered[i];
    try {
      const startedAt = Date.now();
      let lastEmit = 0;
      const res = await chromiumRequest(url, {
        method: "GET",
        headers: { "User-Agent": "TVBox-Desktop-Updater" },
        timeoutMs: 0,
        idleTimeoutMs: 35e3,
        onProgress: ({ received, total }) => {
          const now = Date.now();
          if (now - lastEmit < 220 && (!total || received < total)) return;
          lastEmit = now;
          const elapsed = Math.max(0.25, (now - startedAt) / 1e3);
          const spd = formatSpeedText(received / elapsed);
          const gotMb = (received / 1048576).toFixed(received < 1048576 ? 2 : 1);
          const spdPart = spd ? ` · ${spd}` : "";
          if (total > 0) {
            const pct = Math.min(99, Math.round(received * 100 / total));
            const totalMb = (total / 1048576).toFixed(total < 1048576 ? 2 : 1);
            onProgress?.({ stage: "downloading", percent: pct, text: `正在下载${taskLabel}… ${pct}% (${gotMb}/${totalMb} MB${spdPart} · ${label})` });
          } else {
            onProgress?.({ stage: "downloading", percent: 15, text: `正在下载${taskLabel}… ${gotMb} MB${spdPart} · ${label}` });
          }
        }
      });
      if (!res.ok || !res.buffer || !res.buffer.length) {
        lastErr = `${label}: HTTP ${res.status || 0}`;
        continue;
      }
      const checked = validate ? validate(res.buffer) : res.buffer;
      return { buffer: checked, rawLength: res.buffer.length, label, url };
    } catch (err) {
      lastErr = `${label}: ${err?.message || String(err)}`;
    }
  }
  throw new Error(`所有线路下载${taskLabel}失败（${lastErr || "网络超时"}）`);
}
function canApplyHotAsarUpdate(electronMajor) {
  if (process.platform !== "win32") return { ok: false, reason: "non-win32" };
  if (electronMajor) {
    const curMajor = String(process.versions.electron || "").split(".")[0];
    if (curMajor && String(electronMajor) !== curMajor) {
      return { ok: false, reason: `electron-major-changed:${curMajor}->${electronMajor}` };
    }
  }
  const resDir = process.resourcesPath || "";
  const targetAsar = resDir ? node_path.join(resDir, "app.asar") : "";
  if (!targetAsar || !node_fs.existsSync(targetAsar)) {
    return { ok: false, reason: "no-app-asar" };
  }
  const probePath = node_path.join(resDir, `.tvbox-write-test-${Date.now()}`);
  try {
    node_fs.writeFileSync(probePath, "ok");
    node_fs.unlinkSync(probePath);
    return { ok: true, targetAsar };
  } catch {
    return { ok: false, reason: "readonly-install-dir" };
  }
}
function spawnHotAsarSwapAndRestart(stagingAsar, targetAsar, exePath) {
  const esc = (s) => String(s).replace(/'/g, "''");
  const psScript = [
    `$targetPid = ${process.pid}`,
    `$src = '${esc(stagingAsar)}'`,
    `$dst = '${esc(targetAsar)}'`,
    `$bak = '${esc(targetAsar + ".bak")}'`,
    `$exe = '${esc(exePath)}'`,
    `try { Wait-Process -Id $targetPid -Timeout 15 -ErrorAction SilentlyContinue } catch {}`,
    `Start-Sleep -Milliseconds 350`,
    `$swapped = $false`,
    `try { Copy-Item -LiteralPath $dst -Destination $bak -Force -ErrorAction SilentlyContinue } catch {}`,
    `for ($i = 0; $i -lt 16; $i++) {`,
    `  try {`,
    `    Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop`,
    `    $swapped = $true`,
    `    break`,
    `  } catch {`,
    `    Start-Sleep -Milliseconds 300`,
    `  }`,
    `}`,
    `if (-not $swapped -and (Test-Path -LiteralPath $bak)) {`,
    `  try { Copy-Item -LiteralPath $bak -Destination $dst -Force -ErrorAction SilentlyContinue } catch {}`,
    `}`,
    `Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue`,
    `if (Test-Path -LiteralPath $exe) { Start-Process -FilePath $exe }`
  ].join("\n");
  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const child = node_child_process.spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
    { detached: true, stdio: "ignore", windowsHide: true }
  );
  child.unref();
}
function cmpSemverMain(a, b) {
  const pa = String(a || "0").replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || "0").replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
function readBuildInfoMain() {
  try {
    const p = typeof __dirname !== "undefined" ? node_path.join(__dirname, "../build-info.json") : "";
    if (p && typeof node_fs !== "undefined" && node_fs.existsSync(p)) {
      return JSON.parse(node_fs.readFileSync(p, "utf8"));
    }
  } catch {
  }
  return {};
}
async function checkForUpdate(curVer, curBuildId) {
  const ts = Date.now();
  let lastErr = "";
  for (const base of UPDATE_CHECK_URLS) {
    try {
      const url = base.includes("api.github.com") ? base : `${base}?t=${ts}`;
      const res = await chromiumRequest(url, {
        method: "GET",
        headers: { "User-Agent": "TVBox-Desktop-Updater", Accept: "application/json" },
        timeoutMs: 7e3
      });
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      const data = JSON.parse(res.buffer.toString("utf8"));
      if (base.includes("api.github.com")) {
        const assets = Array.isArray(data.assets) ? data.assets : [];
        const setupAsset = assets.find((a) => /Setup.*\.exe$/i.test(a.name || ""));
        const portAsset = assets.find((a) => /Portable.*\.exe$/i.test(a.name || ""));
        const apkAsset = assets.find((a) => /\.apk$/i.test(a.name || ""));
        const asarAsset = assets.find((a) => /\.asar\.gz$/i.test(a.name || ""));
        const verMatch = /v?(\d+\.\d+\.\d+)/.exec(setupAsset?.name || apkAsset?.name || data.tag_name || "");
        const ver = verMatch ? verMatch[1] : curVer;
        const shaMatch = /([0-9a-f]{7,40})/i.exec(data.body || "");
        const buildId = shaMatch ? shaMatch[1].slice(0, 7) : "";
        const hasNew = cmpSemverMain(ver, curVer) > 0 || Boolean(buildId && curBuildId && buildId !== curBuildId);
        return {
          ok: true,
          hasNew,
          curVer,
          curBuildId,
          version: ver,
          buildId,
          notes: String(data.body || "").slice(0, 260),
          winSetupUrl: setupAsset?.browser_download_url || "",
          winPortableUrl: portAsset?.browser_download_url || "",
          asarUrl: asarAsset?.browser_download_url || "",
          asarSha256: "",
          asarSize: Number(asarAsset?.size) || 0,
          electronMajor: "",
          apkUrl: apkAsset?.browser_download_url || "",
          releaseUrl: data.html_url || `https://github.com/${UPDATE_REPO}/releases/tag/latest`
        };
      }
      const ver = String(data.version || curVer).replace(/^v/i, "");
      const buildId = String(data.buildId || "").slice(0, 7);
      const hasNew = cmpSemverMain(ver, curVer) > 0 || Boolean(buildId && curBuildId && buildId !== curBuildId);
      const releaseUrl = data.latestReleaseUrl || `https://github.com/${UPDATE_REPO}/releases/tag/latest`;
      return {
        ok: true,
        hasNew,
        curVer,
        curBuildId,
        version: ver,
        buildId,
        buildTime: data.buildTime || "",
        notes: String(data.notes || ""),
        winSetupUrl: data.winSetupUrl || `https://github.com/${UPDATE_REPO}/releases/download/latest/TVBox-Desktop-Setup-v${ver}.exe`,
        winPortableUrl: data.winPortableUrl || `https://github.com/${UPDATE_REPO}/releases/download/latest/TVBox-Desktop-Portable-v${ver}.exe`,
        asarUrl: data.asarUrl || "",
        asarSha256: String(data.asarSha256 || "").trim().toLowerCase(),
        asarSize: Number(data.asarSize) || 0,
        electronMajor: String(data.electronMajor || ""),
        apkUrl: data.apkUrl || `https://github.com/${UPDATE_REPO}/releases/download/latest/${data.apkAssetName || `TVBox-v${ver}.apk`}`,
        releaseUrl
      };
    } catch (err) {
      lastErr = err?.message || String(err);
    }
  }
  throw new Error(`检查更新失败：${lastErr || "网络不可达"}`);
}
async function downloadAndInstallUpdate(input) {
  const opts = typeof input === "string" ? { url: input } : (input && typeof input === "object" ? input : {});
  const exeUrl = String(opts.winSetupUrl || opts.url || "").trim();
  const asarUrl = String(opts.asarUrl || "").trim();
  const asarSha256 = String(opts.asarSha256 || "").trim().toLowerCase();
  const electronMajor = String(opts.electronMajor || "").trim();
  const isOfficialGithub = (u) => /^https:\/\/(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//i.test(String(u || ""));
  const sendProg = (p) => {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.updateProgress, p);
      }
    } catch {
    }
  };
  // 优先走 ~1MB 增量热更新（app.asar.gz + SHA-256 校验 + 自动回滚），失败/只读/换底座时自动回退完整安装器
  if (asarUrl && isOfficialGithub(asarUrl) && /^[0-9a-f]{64}$/.test(asarSha256)) {
    const hotCheck = canApplyHotAsarUpdate(electronMajor);
    if (hotCheck.ok) {
      try {
        const dl = await downloadFastFromMirrors(asarUrl, {
          taskLabel: "增量热更包",
          onProgress: sendProg,
          validate: (gzBuf) => {
            if (gzBuf.length < 100 * 1024 || gzBuf[0] !== 31 || gzBuf[1] !== 139) {
              throw new Error("热更包格式无效");
            }
            const rawAsar = node_zlib.gunzipSync(gzBuf);
            if (rawAsar.length < 200 * 1024 || rawAsar[0] !== 4 || rawAsar[1] !== 0 || rawAsar[2] !== 0 || rawAsar[3] !== 0) {
              throw new Error("解压后的 app.asar 文件头无效");
            }
            const digest = node_crypto.createHash("sha256").update(rawAsar).digest("hex");
            if (digest !== asarSha256) {
              throw new Error(`SHA-256 校验不匹配（${digest.slice(0, 8)}）`);
            }
            return rawAsar;
          }
        });
        const stagingAsar = node_path.join(node_os.tmpdir(), `tvbox-hot-update-${Date.now()}.asar`);
        node_fs.writeFileSync(stagingAsar, dl.buffer);
        sendProg({ stage: "launching", percent: 100, text: "校验通过，正在自动替换并重启…" });
        spawnHotAsarSwapAndRestart(stagingAsar, hotCheck.targetAsar, process.execPath);
        setTimeout(() => {
          electron.app.quit();
        }, 450);
        return { ok: true, mode: "hot-asar", path: stagingAsar, size: dl.rawLength };
      } catch (hotErr) {
        if (!exeUrl || !isOfficialGithub(exeUrl)) throw hotErr;
        sendProg({ stage: "downloading", percent: 0, text: `增量热更未就绪（${hotErr?.message || "切换兜底"}），自动切换完整安装器…` });
      }
    }
  }
  if (!isOfficialGithub(exeUrl)) {
    throw new Error("无效的官方更新下载地址");
  }
  const dlExe = await downloadFastFromMirrors(exeUrl, {
    taskLabel: "完整安装包",
    onProgress: sendProg,
    validate: (buf) => {
      if (buf.length < 5 * 1024 * 1024) {
        throw new Error(`安装包大小异常（${buf.length} 字节）`);
      }
      if (buf[0] !== 77 || buf[1] !== 90) {
        throw new Error("下载的文件不是有效的 Windows 安装程序");
      }
      return buf;
    }
  });
  const targetExe = node_path.join(node_os.tmpdir(), `TVBox-Desktop-Setup-${Date.now()}.exe`);
  node_fs.writeFileSync(targetExe, dlExe.buffer);
  sendProg({ stage: "launching", percent: 100, text: "下载完成，正在启动安装器…" });
  const child = node_child_process.spawn(targetExe, [], { detached: true, stdio: "ignore" });
  child.unref();
  setTimeout(() => {
    electron.app.quit();
  }, 600);
  return { ok: true, mode: "installer", path: targetExe, size: dlExe.buffer.length };
}
let v14 = null;
function registerIpc() {
  v14 = createV14Features({
    electron,
    getMainWindow: () => mainWindow,
    chromiumRequest,
    getSettings,
    saveSettings,
    ensureHlsAccelServer,
    allowedLocalRoots,
    getLanIpv4,
    IPC
  });
  const buildInfo = readBuildInfoMain();
  electron.ipcMain.handle(IPC.appInfo, () => {
    return {
      version: electron.app.getVersion(),
      buildId: String(buildInfo.buildId || "").slice(0, 7),
      buildTime: String(buildInfo.buildTime || ""),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`,
      userData: electron.app.getPath("userData")
    };
  });
  electron.ipcMain.handle(IPC.updateCheck, () => checkForUpdate(electron.app.getVersion(), String(buildInfo.buildId || "").slice(0, 7)));
  electron.ipcMain.handle(IPC.updateInstall, (_e, url) => downloadAndInstallUpdate(url));
  electron.ipcMain.handle(IPC.streamProbe, (_e, url, referer) => probeStreamQuality(url, referer));
  electron.ipcMain.handle(IPC.openExternal, async (_e, url) => {
    if (!/^https?:\/\//i.test(url)) throw new Error("仅支持打开 http/https 链接");
    await electron.shell.openExternal(url);
  });
  electron.ipcMain.handle(IPC.appToggleMobile, () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { mobile: false };
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    const [curW, curH] = mainWindow.getSize();
    if (curW > 768) {
      lastDesktopBounds = { width: curW, height: curH };
      mainWindow.setSize(412, 860, true);
      mainWindow.center();
      return { mobile: true };
    }
    const targetW = lastDesktopBounds.width > 768 ? lastDesktopBounds.width : 1440;
    const targetH = lastDesktopBounds.height > 560 ? lastDesktopBounds.height : 900;
    mainWindow.setSize(targetW, targetH, true);
    mainWindow.center();
    return { mobile: false };
  });
  electron.ipcMain.handle(IPC.settingsGet, () => getSettings());
  electron.ipcMain.handle(IPC.settingsSet, async (_e, patch) => {
    const next = await saveSettings(patch);
    if (patch && "proxy" in patch) {
      await ensureReachableProxy(true);
    }
    if (patch && "testMode" in patch) {
      clearCategoryCache();
      clearHomeCache();
    }
    if (patch && "theme" in patch) {
      applyWindowThemeOverlay(mainWindow, next.theme);
    }
    return next;
  });
  electron.ipcMain.handle(IPC.proxyStatus, () => getProxyStatus());
  electron.ipcMain.handle(IPC.sourcesList, () => listSources());
  electron.ipcMain.handle(IPC.sourcesAdd, async (_e, input) => {
    const result = await addSource(input);
    clearLiveCache();
    clearCategoryCache();
    clearHomeCache();
    return result;
  });
  electron.ipcMain.handle(IPC.sourcesUpdate, async (_e, id, patch) => {
    const result = await updateSource(id, patch);
    clearLiveCache();
    clearCategoryCache();
    clearHomeCache();
    return result;
  });
  electron.ipcMain.handle(IPC.sourcesRemove, async (_e, id) => {
    await removeSource(id);
    clearLiveCache();
    clearCategoryCache();
    clearHomeCache();
  });
  electron.ipcMain.handle(IPC.sourcesSync, async (_e, id) => {
    const result = await syncSource(id);
    clearLiveCache();
    clearCategoryCache();
    clearHomeCache();
    return result;
  });
  electron.ipcMain.handle(IPC.sourcesSyncAll, async () => {
    const result = await syncAll();
    clearLiveCache();
    clearCategoryCache();
    clearHomeCache();
    return result;
  });
  electron.ipcMain.handle(IPC.sourcesPickFile, async () => {
    if (!mainWindow) return null;
    const result = await electron.dialog.showOpenDialog(mainWindow, {
      title: "选择配置文件",
      filters: [{ name: "JSON 配置", extensions: ["json"] }],
      properties: ["openFile"]
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  electron.ipcMain.handle(IPC.sourcesPresets, () => listPresets());
  electron.ipcMain.handle(IPC.sourcesAddPreset, (_e, id) => addPreset(id));
  electron.ipcMain.handle(IPC.sitesList, () => getSites());
  electron.ipcMain.handle(
    IPC.sitesSetEnabled,
    (_e, key, enabled) => setSiteEnabled(key, enabled)
  );
  electron.ipcMain.handle(
    IPC.sitesSetAllEnabled,
    (_e, keys, enabled) => setSitesEnabled(keys, enabled)
  );
  electron.ipcMain.handle(IPC.sitesTest, (_e, key) => testSite(key));
  electron.ipcMain.handle(
    IPC.searchRun,
    async (_e, wd, options) => {
      return searchAll(wd, options ?? {}, (result, done, total) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC.searchProgress, { wd, done, total, result });
        }
      });
    }
  );
  electron.ipcMain.handle(IPC.searchCancel, () => {
    cancelSearch();
  });
  electron.ipcMain.handle(
    IPC.detailGet,
    (_e, siteKey, vodId) => getVodDetail(siteKey, vodId)
  );
  electron.ipcMain.handle(IPC.categoryList, () => listCategories());
  electron.ipcMain.handle(
    IPC.categoryBrowse,
    (_e, bucket, sub, page) => browseCategory(bucket, sub, page)
  );
  electron.ipcMain.handle(IPC.liveLoad, (_e, force) => loadLive(Boolean(force)));
  electron.ipcMain.handle(IPC.liveResolve, (_e, url) => resolveRoomUrl(url));
  electron.ipcMain.handle(IPC.liveHealth, () => getHealth());
  electron.ipcMain.handle(
    IPC.liveProbe,
    (_e, urls, options) => probeLines(Array.isArray(urls) ? urls : [], options ?? {})
  );
  electron.ipcMain.handle(IPC.liveClearHealth, () => clearHealth());
  electron.ipcMain.handle(IPC.liveEpg, (_e, ch) => getEpgForChannel(ch));
  electron.ipcMain.handle(IPC.webdavPut, (_e, jsonText) => webdavPut(jsonText));
  electron.ipcMain.handle(IPC.webdavGet, () => webdavGet());
  electron.ipcMain.handle(IPC.remoteStart, () => startRemotePushServer());
  electron.ipcMain.handle(IPC.remoteStop, () => stopRemotePushServer());
  electron.ipcMain.handle(IPC.libraryGet, () => getLibrary());
  electron.ipcMain.handle(
    IPC.libraryToggleFavorite,
    (_e, input) => toggleFavorite(input)
  );
  electron.ipcMain.handle(IPC.libraryRemoveFavorite, (_e, key) => removeFavorite(key));
  electron.ipcMain.handle(IPC.libraryClearFavorites, () => clearFavorites());
  electron.ipcMain.handle(
    IPC.libraryRecord,
    (_e, input) => recordHistory(input)
  );
  electron.ipcMain.handle(IPC.libraryRemoveHistory, (_e, key) => removeHistoryGroup(key));
  electron.ipcMain.handle(IPC.libraryClearHistory, () => clearHistory());
  electron.ipcMain.handle(IPC.playerDetect, () => detectPlayers());
  electron.ipcMain.handle(IPC.playerOpen, (_e, url, title) => openInPlayer(url, title));
  electron.ipcMain.handle(IPC.playerAccelOrigin, async () => {
    const port = await ensureHlsAccelServer();
    return port > 0 ? `http://127.0.0.1:${port}` : "";
  });
  electron.ipcMain.handle(IPC.parseList, () => listParses());
  electron.ipcMain.handle(
    IPC.parseResolve,
    (_e, url, options) => resolvePlayUrl(url, options)
  );
  electron.ipcMain.handle(IPC.parseTest, (_e, url, target) => testParse(url, target));
  electron.ipcMain.handle(
    IPC.parseAdd,
    (_e, input) => addParse(input)
  );
  electron.ipcMain.handle(IPC.parseRemove, (_e, url) => removeParse(url));
  electron.ipcMain.handle(IPC.parseResetStats, () => resetParseStats());
  electron.ipcMain.handle(IPC.homeSections, (_e, force) => listHomeSections(force === true));
  electron.ipcMain.handle(IPC.localPickFolder, () => pickLocalFolder());
  electron.ipcMain.handle(IPC.localListFolders, () => listLocalFolders());
  electron.ipcMain.handle(IPC.localScanFolder, (_e, target) => scanLocalFolder(target));
  electron.ipcMain.handle(IPC.localRemoveFolder, (_e, id) => removeLocalFolder(id));
  electron.ipcMain.handle(IPC.aiSummary, (_e, input) => summarizeEpisode(input));
  electron.ipcMain.handle(
    IPC.aiSummaryVisual,
    (_e, input, frames) => summarizeEpisodeVisual(input, frames)
  );
  electron.ipcMain.handle(IPC.downloadsList, () => v14.listDownloads());
  electron.ipcMain.handle(IPC.downloadsStart, (_e, input) => v14.startDownload(input));
  electron.ipcMain.handle(IPC.downloadsCancel, (_e, id) => v14.cancelDownload(id));
  electron.ipcMain.handle(IPC.downloadsRemove, (_e, id, delFile) => v14.removeDownload(id, Boolean(delFile)));
  electron.ipcMain.handle(IPC.downloadsOpenFolder, (_e, filePath) => v14.openDownloadsFolder(filePath));
  electron.ipcMain.handle(IPC.subtitlesSearch, (_e, query) => v14.searchOnlineSubtitles(query));
  electron.ipcMain.handle(IPC.subtitlesFetch, (_e, url) => v14.fetchOnlineSubtitleVtt(url));
  electron.ipcMain.handle(IPC.danmakuLoad, (_e, title, epIdx) => v14.loadDanmaku(title, epIdx));
  electron.ipcMain.handle(IPC.tmdbMeta, (_e, title, year, kind) => v14.fetchTmdbMeta(title, year, kind));
  electron.ipcMain.handle(IPC.castDiscover, () => v14.discoverDlnaDevices());
  electron.ipcMain.handle(IPC.castDlna, (_e, ctrlUrl, mediaUrl, title) => v14.castToDlna(ctrlUrl, mediaUrl, title));
  electron.ipcMain.handle(IPC.castHandoff, (_e, targetUrl, payload) => v14.handoffToLanTvbox(targetUrl, payload));
  electron.ipcMain.handle(IPC.appToggleMini, (_e, force) => v14.toggleMiniMode(force));
  electron.ipcMain.handle(IPC.playerSaveScreenshot, (_e, dataUrl, fileName) => v14.saveScreenshotPng(dataUrl, fileName));
  electron.ipcMain.handle(IPC.downloadsStats, () => v14.getDownloadStorageStats());
  electron.ipcMain.handle(IPC.downloadsClearCache, () => v14.clearDownloadTempCache());
  electron.ipcMain.handle(IPC.downloadsExport, (_e, id) => v14.exportDownload(id));
  electron.ipcMain.handle(IPC.discoverDoubanHot, (_e, kind, start, limit) => v14.fetchDoubanHot(kind, start, limit));
  electron.ipcMain.handle(IPC.mediaLibList, () => v14.listMediaLibs());
  electron.ipcMain.handle(IPC.mediaLibSave, (_e, list) => v14.saveMediaLibs(list));
  electron.ipcMain.handle(IPC.mediaLibBrowse, (_e, id, dirPath) => v14.browseMediaLib(id, dirPath));
  electron.ipcMain.handle(IPC.partyCreate, async () => {
    const info = await startRemotePushServer();
    const room = ensureLanPartyRoom();
    const joinUrl = `${info.url}&party=${encodeURIComponent(room.code)}`;
    return { ok: true, code: room.code, joinUrl, token: info.token };
  });
  electron.ipcMain.handle(IPC.partyUpdate, (_e, state) => {
    const room = ensureLanPartyRoom();
    room.state = { ...room.state, ...(state || {}), updatedAt: Date.now() };
    return { ok: true, code: room.code, messages: room.messages.slice(-30) };
  });
  electron.ipcMain.handle(IPC.partyPoll, (_e, targetUrl, code) => v14.pollLanParty(targetUrl, code));
  electron.ipcMain.handle(IPC.partyChat, (_e, targetUrl, code, sender, text) => {
    if (!targetUrl && lanPartyRoom) {
      const t = String(text || "").trim().slice(0, 120);
      if (t) {
        lanPartyRoom.messages.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sender: String(sender || "房主").slice(0, 20), text: t, ts: Date.now() });
        if (lanPartyRoom.messages.length > 40) lanPartyRoom.messages.splice(0, lanPartyRoom.messages.length - 40);
      }
      return { ok: true };
    }
    return v14.sendLanPartyChat(targetUrl, code, sender, text);
  });
  electron.ipcMain.handle(IPC.partyLeave, () => {
    lanPartyRoom = null;
    return { ok: true };
  });
}
process.on("uncaughtException", (err) => {
  console.error("[main] uncaughtException:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[main] unhandledRejection:", reason);
});
const gotLock = electron.app.requestSingleInstanceLock();
if (!gotLock) {
  electron.app.quit();
} else {
  electron.app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  void electron.app.whenReady().then(async () => {
    electron.app.setAppUserModelId("com.tvbox.desktop");
    await ensureReachableProxy(true);
    await ensureHlsAccelServer();
    attachHeaderHook(electron.session.defaultSession);
    registerIpc();
    await hydrate();
    await readLocalFoldersRaw();
    await ensureBundledSources();
    await createWindow();
    v14?.setupDesktopTrayAndHotkeys();
    electron.app.on("activate", () => {
      if (electron.BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  });
}
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") electron.app.quit();
});
electron.app.on("before-quit", () => {
  void flushStore();
  try {
    smartProxyServer?.close();
  } catch {
  }
  try {
    hlsAccelServer?.close();
  } catch {
  }
  stopRemotePushServer();
  v14?.cleanupDesktopPro();
});
