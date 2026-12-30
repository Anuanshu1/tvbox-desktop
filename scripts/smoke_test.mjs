import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assert = (cond, msg) => {
  if (!cond) {
    console.error('SMOKE_FAIL:', msg);
    process.exit(1);
  }
};

// 1. Validate JSON configs
for (const rel of ['sources.json', 'version.json', 'electron-builder.json', 'android_tools/package.json', 'asar_build/package.json']) {
  const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  JSON.parse(txt);
}
const sources = JSON.parse(fs.readFileSync(path.join(ROOT, 'sources.json'), 'utf8'));
assert(Array.isArray(sources.sites) && sources.sites.length >= 8, 'sources.json should have >= 8 sites');
const asarPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'asar_build/package.json'), 'utf8'));
assert(Object.keys(asarPkg.dependencies || {}).length <= 3, 'asar_build/package.json should stay slim (only runtime deps)');

// 2. Verify main process hardening & fixes
const main = fs.readFileSync(path.join(ROOT, 'asar_build/out/main/index.js'), 'utf8');
assert(main.includes('requestSingleInstanceLock'), 'missing single-instance lock');
assert(main.includes('uncaughtException'), 'missing uncaughtException handler');
assert(main.includes('getEpgForChannel'), 'missing EPG handler');
assert(main.includes('webdavPut') && main.includes('webdavGet'), 'missing WebDAV handlers');
assert(main.includes('startRemotePushServer'), 'missing LAN QR remote push server');
assert(main.includes('browseSiteCooldown'), 'missing browseSiteCooldown');
assert(main.includes('homeFailCooldown'), 'missing homeFailCooldown');
assert(main.includes('searchFailCooldown'), 'missing searchFailCooldown');
assert(main.includes('HIDDEN_CAT_RE'), 'missing category filter');
assert(main.includes('testMode: false'), 'testMode must default to false');

// 3. Verify renderer features
const ren = fs.readFileSync(path.join(ROOT, 'asar_build/out/renderer/assets/index-gjyGiPB_.js'), 'utf8');
assert(ren.includes('PlaybackPrefSection'), 'missing PlaybackPrefSection');
assert(ren.includes('UpdateAndBackupSection'), 'missing UpdateAndBackupSection');
assert(ren.includes('auto-next-banner'), 'missing auto-next overlay');
assert(ren.includes('tvboxSrtToVtt'), 'missing tvboxSrtToVtt');
assert(ren.includes('requestPictureInPicture'), 'missing PiP support');
assert(ren.includes('isHiddenCatName'), 'missing renderer category filter');
assert(ren.includes('stripM3u8AdsLocal'), 'missing M3U8 ad filter');
assert(ren.includes('__tvboxFailover'), 'missing playback auto-failover');
assert(ren.includes('tvbox-live-favs'), 'missing live channel favorites');
assert(ren.includes('live-epg-bar'), 'missing live EPG UI');
assert(ren.includes('qr-push-box'), 'missing LAN QR push UI');
assert(main.includes('checkForUpdate'), 'missing checkForUpdate');
assert(main.includes('downloadAndInstallUpdate'), 'missing downloadAndInstallUpdate');
assert(main.includes('probeStreamQuality'), 'missing probeStreamQuality');
assert(main.includes('adFilterLevel: "balanced"'), 'missing adFilterLevel default');
assert(main.includes('titleBarOverlay'), 'missing native Windows frameless titleBarOverlay');
assert(main.includes('watermarkMask: "off"'), 'missing watermarkMask default');
assert(main.includes('idleTimeoutMs'), 'missing idleTimeoutMs in chromiumRequestOnce/updater');
assert(main.includes('PORTABLE_EXECUTABLE_DIR') && main.includes('TVBox Desktop Data'), 'missing safe userData separation for NSIS upgrades');
assert(!ren.includes('window.confirm('), 'native window.confirm causes Electron Windows focus-lock bug');
assert(ren.includes('ConfirmModal'), 'missing in-app ConfirmModal');
assert(ren.includes('update-banner'), 'missing auto update banner');
assert(ren.includes('isComposing'), 'missing IME composition guard in TopBar');
assert(ren.includes('AppErrorBoundary'), 'missing AppErrorBoundary');
assert(ren.includes('__tvboxImgHostStats'), 'missing Poster CDN runtime host cooldown');
assert(ren.includes('player-diag-drawer'), 'missing collapsible player diag drawer');
assert(ren.includes('detail-hero-ambient'), 'missing ambient detail hero');
assert(ren.includes('tvbox:ad-filtered'), 'missing runtime ad filter event');
assert(ren.includes('HIGH_QUALITY_SITES'), 'missing quality-aware source scoring');
assert(ren.includes('WM_PRESETS') && ren.includes('tvbox-wm-layer'), 'missing watermark blur mask');
assert(ren.includes('settings-advanced'), 'missing collapsible advanced settings');
assert(ren.includes('topbar-nav-pill') && ren.includes('cinema-hero'), 'missing v1.3.0 editorial cinema UI');
assert(ren.includes('readyThreshold') && ren.includes('searchOrderRef'), 'missing 5-source progressive non-blocking search');
assert(!ren.includes('点击切换画质增强'), 'duplicate enhance selector on resolution badge must stay removed');
assert(!ren.includes('tvbox-in-vol-gain'), 'duplicate volume gain select on bar must stay removed');
const css = fs.readFileSync(path.join(ROOT, 'asar_build/out/renderer/assets/index-Bif4ebnn.css'), 'utf8');
assert(css.includes(":root[data-theme='dark']"), 'missing dark theme tokens');
assert(css.includes('.player-layout.is-wide'), 'missing theater widescreen layout');
assert(css.includes('.tvbox-wm-patch.wm-br'), 'missing watermark blur patch CSS');
assert(css.includes(":root[data-theme='dark'] .skeleton"), 'missing dark mode skeleton CSS');
assert(ren.includes('entering') || ren.includes('进入测试模式') || ren.includes('退出测试模式'), 'missing testMode toggle');

// 4. Verify Android hardening
const java = fs.readFileSync(path.join(ROOT, 'android_app/src/com/tvbox/desktop/LocalServer.java'), 'utf8');
assert(java.includes('streamStats.remove(sid)'), 'missing streamStats cleanup');
assert(java.includes('guessVideoMimeType(nameParam'), 'missing nameParam MIME fix');
assert(!java.includes('Access-Control-Allow-Origin: *'), 'wildcard CORS should be removed');
assert(java.includes('instanceof Inet4Address'), 'Android DNS check must not flag 5G IPv6 as poisoned IPv4');
assert(!java.includes('java.net.preferIPv4Stack'), 'preferIPv4Stack breaks 5G/IPv6 Android networks');
const manifest = fs.readFileSync(path.join(ROOT, 'android_app/AndroidManifest.xml'), 'utf8');
assert(manifest.includes('android:allowBackup="false"'), 'allowBackup should be false');
const buildAnd = fs.readFileSync(path.join(ROOT, 'build_android_backend.mjs'), 'utf8');
assert(buildAnd.includes('function makeAbortError'), 'build_android_backend.mjs must define makeAbortError to prevent Android timeout hangs');
assert(buildAnd.includes('gh-proxy.com'), 'Android updater must include mirror acceleration fallback');
assert(main.includes('downloadFastFromMirrors') && main.includes('spawnHotAsarSwapAndRestart'), 'Windows updater must support mirror-accelerated hot app.asar updates');
const v14 = fs.readFileSync(path.join(ROOT, 'asar_build/out/main/v14_features.js'), 'utf8');
assert(v14.includes('filterM3u8ForDownload') && v14.includes('discoverDlnaDevices') && v14.includes('setupDesktopTrayAndHotkeys'), 'v14_features.js missing core v1.4.0 features');
const andTools = fs.readFileSync(path.join(ROOT, 'android_app/src/com/tvbox/desktop/AndroidMediaTools.java'), 'utf8');
assert(andTools.includes('startDownload') && andTools.includes('discoverDlnaJson'), 'AndroidMediaTools.java missing offline downloader or DLNA');
assert(ren.includes('longPressSpeed') && ren.includes('tvbox-hold-speed-badge') && ren.includes('runChaseUpdateRadar'), 'renderer missing v1.4.0 gesture/long-press/radar features');

// 4b. Verify v1.4.1 security & stability hardening across Electron + Android
assert(!main.includes('"Access-Control-Allow-Origin": "*"'), 'hlsAccelServer must not expose wildcard CORS');
assert(main.includes('realpathSync'), 'isPathUnderRoot must resolve symlinks with realpathSync');
assert(main.includes('will-navigate'), 'BrowserWindow must guard will-navigate');
assert(main.includes('remotePushToken'), 'LAN remote push server must enforce pairing token auth');
assert(v14.includes('assertSafeRemoteUrl') && v14.includes('isPrivateLanHost') && v14.includes('MAX_CONCURRENT_DOWNLOADS'), 'v14_features.js missing SSRF/LAN guards or download queue limit');
assert(!ren.includes('gestOsd.innerHTML'), 'gesture OSD must use textContent instead of innerHTML');
const mainAct = fs.readFileSync(path.join(ROOT, 'android_app/src/com/tvbox/desktop/MainActivity.java'), 'utf8');
assert(mainAct.includes('setAllowFileAccess(false)') && mainAct.includes('BRIGHTNESS_OVERRIDE_NONE'), 'MainActivity.java missing WebView file-access hardening or brightness restore');
assert(java.includes('remoteToken') && java.includes('mediaTools.shutdown()'), 'LocalServer.java missing remoteToken auth or mediaTools shutdown');
assert(andTools.includes('assertSafeRemoteUrl') && andTools.includes('mediaSeq'), 'AndroidMediaTools.java missing SSRF guard or RFC 8216 mediaSeq IV fix');

// 4c. Verify v1.5.0 APK crash fix & full feature suite
assert(!andTools.includes('[/_.-\\\\d]'), 'AndroidMediaTools.java must NOT use invalid ICU regex range [/_.-\\d]');
assert(andTools.includes('exportToMoviesJson') && andTools.includes('postDownloadNotif'), 'AndroidMediaTools.java missing Movies export or download progress notification');
assert(mainAct.includes('setBackgroundAudio') && mainAct.includes('MediaSession'), 'MainActivity.java missing background audio MediaSession support');
assert(java.includes('executeRawPropfind') && java.includes('createPartyRoomJson'), 'LocalServer.java missing raw PROPFIND or Watch Party support');
assert(v14.includes('fetchDoubanHot') && v14.includes('browseMediaLib') && v14.includes('clearDownloadTempCache'), 'v14_features.js missing v1.5.0 Douban/MediaLib/cache APIs');
assert(ren.includes('player-resume-toast') && ren.includes('sleepCustomMin') && ren.includes('applyCasSharpen') && ren.includes('applyVoiceMode') && ren.includes('pin-lock-overlay') && ren.includes('webdavAutoSync') && ren.includes('largeTextMode'), 'renderer missing v1.5.0 features');

// 4d. Static TDZ & Rules-of-Hooks guard across all React components in renderer bundle
{
  const renLines = ren.split('\n');
  const funcs = [];
  for (let i = 16800; i < renLines.length; i++) {
    const m = /^(?:async\s+)?function\s+([A-Z][A-Za-z0-9_$]*)\s*\(/.exec(renLines[i]);
    if (m) funcs.push({ name: m[1], start: i });
  }
  for (let f = 0; f < funcs.length; f++) {
    funcs[f].end = f + 1 < funcs.length ? funcs[f + 1].start : renLines.length;
    const fn = funcs[f];
    const decls = new Map();
    let depth = 0;
    for (let i = fn.start; i < fn.end; i++) {
      const ln = renLines[i];
      if (depth === 1) {
        const dm = /^\s*(?:const|let)\s+(?:\{([^}]+)\}|\[([^\]]+)\]|([A-Za-z0-9_$]+))\s*=/.exec(ln);
        if (dm) {
          if (dm[3]) decls.set(dm[3], i + 1);
          else {
            for (const part of (dm[1] || dm[2] || '').split(',')) {
              const cleaned = part.replace(/=.*$/, '').trim();
              const nm = cleaned.includes(':') ? cleaned.split(':')[1].trim() : cleaned;
              if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(nm)) decls.set(nm, i + 1);
            }
          }
        }
      }
      for (const ch of ln) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
    }
    for (let i = fn.start; i < fn.end; i++) {
      const depM = /\},\s*\[([^\]]+)\]\s*\)/.exec(renLines[i]);
      if (!depM) continue;
      const tokens = depM[1].match(/(?<![.\w$])[A-Za-z_$][A-Za-z0-9_$]*/g) || [];
      for (const tok of tokens) {
        const declLine = decls.get(tok);
        assert(!(declLine && declLine > i + 1), `TDZ bug in ${fn.name}: '${tok}' used in hook deps at L${i + 1} before declaration at L${declLine}`);
      }
    }
  }
}

// 5. Verify README stays clean
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
assert(!/理论片|伦理片/.test(readme), 'README must not mention hidden category');

console.log('SMOKE_TEST_ALL_OK');
