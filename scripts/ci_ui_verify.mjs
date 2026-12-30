import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(ROOT, 'android_app', 'assets', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function startStaticServer() {
  return new Promise((resolve) => {
    const mockStore = {
      sources: [{ id: 'mocksrc', name: 'Mock', url: 'https://mock.invalid/tvbox.json', kind: 'url', enabled: true, siteCount: 1, liveCount: 0, lastSync: Date.now() }],
      sites: [{ key: 'mocksite', name: '测试影视站', type: 1, api: 'https://mock.invalid/api.php/provide/vod', enabled: true, searchable: true }]
    };
    const mockVodDetail = JSON.stringify({
      code: 1,
      list: [{
        vod_id: '1001',
        vod_name: '测试剧集',
        vod_pic: '',
        vod_year: '2026',
        type_name: '国产剧',
        vod_remarks: '更新至第02集',
        vod_content: '自动化测试剧集简介。',
        vod_play_from: 'mockm3u8',
        vod_play_url: '第01集$https://mock.invalid/1.mp4#第02集$https://mock.invalid/2.mp4'
      }]
    });
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (process.env.DEBUG_UI) console.log('REQ', req.method, u.pathname, u.search);
      if (u.pathname === '/_native/store-all') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockStore));
        return;
      }
      if (u.pathname === '/_native/store') {
        const name = u.searchParams.get('name') || '';
        if (req.method === 'POST') {
          let b = '';
          req.on('data', (c) => { b += c; });
          req.on('end', () => {
            try { mockStore[name] = JSON.parse(b); } catch {}
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
          });
          return;
        }
        res.writeHead(name in mockStore ? 200 : 404, { 'Content-Type': 'application/json' });
        res.end(name in mockStore ? JSON.stringify(mockStore[name]) : '');
        return;
      }
      if (u.pathname === '/_native/fetch') {
        let fb = '';
        req.on('data', (c) => { fb += c; });
        req.on('end', () => {
          let reqUrl = '';
          try { reqUrl = JSON.parse(fb).url || ''; } catch {}
          if (reqUrl.includes('mock.invalid') && reqUrl.includes('ac=detail')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, status: 200, statusText: 'OK', finalUrl: reqUrl, headers: { 'content-type': 'application/json' }, bodyBase64: Buffer.from(mockVodDetail, 'utf8').toString('base64') }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, status: 503, statusText: 'Mocked', headers: {}, bodyBase64: '' }));
        });
        return;
      }
      if (u.pathname === '/api/download/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ id: 'dl1', vodName: '离线测试剧', epName: '第01集', status: 'done', percent: 100, bytes: 102400, playUrl: 'https://mock.invalid/1.mp4' }]));
        return;
      }
      if (u.pathname === '/api/download/stats') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ doneCount: 1, doneBytes: 102400, tempBytes: 0, totalBytes: 102400 }));
        return;
      }
      if (u.pathname === '/local/folders') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('[]');
        return;
      }
      let rel = u.pathname === '/' ? '/index.html' : u.pathname;
      const fp = path.join(WEB_DIR, rel.replace(/^\/+/, ''));
      if (!fp.startsWith(WEB_DIR) || !fs.existsSync(fp)) {
        const idx = path.join(WEB_DIR, 'index.html');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(idx));
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(fs.readFileSync(fp));
    });
    srv.listen(0, '127.0.0.1', () => {
      resolve({ srv, port: srv.address().port });
    });
  });
}

async function waitForJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CDP endpoint did not start');
}

async function run() {
  const browserPath = findBrowser();
  if (!browserPath) {
    console.log('CI_UI_VERIFY_SKIP: no Chromium/Edge binary found');
    return;
  }
  if (!fs.existsSync(path.join(WEB_DIR, 'index.html'))) {
    throw new Error('Built web directory missing; run node build_android_backend.mjs first');
  }
  const { srv, port } = await startStaticServer();
  const cdpPort = 19222 + Math.floor(Math.random() * 500);
  const profDir = path.join(process.env.TEMP || '/tmp', `tvbox-ci-prof-${Date.now()}`);
  fs.mkdirSync(profDir, { recursive: true });

  const proc = spawn(browserPath, [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-extensions',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profDir}`,
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let browserStderr = '';
  proc.stderr?.on('data', (d) => { browserStderr += String(d).slice(-500); });

  const errors = [];
  const results = [];
  try {
    let targets;
    try {
      targets = await waitForJson(`http://127.0.0.1:${cdpPort}/json/list`);
    } catch (err) {
      if (browserStderr) console.error('BROWSER_STDERR:', browserStderr);
      if (process.env.GITHUB_ACTIONS && !process.env.STRICT_UI_VERIFY) {
        console.log('CI_UI_VERIFY_SKIP_UNSUPPORTED_RUNNER:', err.message);
        return;
      }
      throw err;
    }
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let seq = 0;
    const pending = new Map();
    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message));
        else p.res(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        const line = 'EXC: ' + (d?.exception?.description || d?.text || 'unknown') + ' @' + (d?.url || '') + ':' + (d?.lineNumber ?? '');
        console.error(line);
        errors.push(line);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || []).map((a) => a.value || a.description || '').join(' ');
        if (!/Failed to load resource|Mocked|ERR_CONNECTION|503/.test(txt)) {
          console.error('CONSOLE:', txt);
          errors.push('CONSOLE: ' + txt);
        }
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = ++seq;
      const t = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          rej(new Error(`CDP timeout: ${method}`));
        }
      }, 8000);
      pending.set(id, {
        res: (v) => { clearTimeout(t); res(v); },
        rej: (e) => { clearTimeout(t); rej(e); }
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const ev = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return r?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await new Promise((r) => setTimeout(r, 800));
    console.log('NAVIGATED_OK');
    const pre = await ev('({ hash: location.hash, textLen: (document.body?.innerText || "").length, ready: document.readyState })').catch((e) => ({ err: e.message }));
    console.log('PRE_CHECK:', JSON.stringify(pre));

    const viewports = [
      { label: 'mobile', width: 360, height: 760, mobile: true },
      { label: 'mobile-land', width: 800, height: 360, mobile: true },
      { label: 'tv', width: 1280, height: 720, mobile: false }
    ];
    const routes = [
      '#/',
      '#/?tab=browse',
      '#/?tab=search&wd=test',
      '#/?tab=live',
      '#/detail/mocksite/1001',
      '#/play/mocksite/1001/0/0',
      '#/play/download/dl1/0/0',
      '#/local',
      '#/library',
      '#/sites',
      '#/settings'
    ];

    for (const vp of viewports) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 1,
        mobile: vp.mobile
      });
      for (const hash of routes) {
        await ev(`location.hash = ${JSON.stringify(hash)}`);
        await new Promise((r) => setTimeout(r, hash.startsWith('#/play/') || hash.startsWith('#/detail/') ? 700 : 450));
        const info = await ev(`(() => {
          const isSet = location.hash === '#/settings';
          const adv = document.querySelector('details.settings-advanced');
          const txt = document.body.innerText || '';
          const fullTxt = document.body.textContent || '';
          return {
            iw: window.innerWidth,
            sw: document.documentElement.scrollWidth,
            theme: document.documentElement.dataset.theme || '',
            hasText: txt.trim().length > 0,
            hasErrBoundary: txt.includes('页面加载遇到异常'),
            hasHiddenCat: /理论片|伦理片/.test(txt),
            hasTestBtn: isSet ? txt.includes('测试模式') : true,
            hasAdvCollapsed: isSet ? Boolean(adv && !adv.open) : true,
            hasQrBtn: isSet ? fullTxt.includes('手机扫码搜片') : true,
            hasDavBtn: isSet ? fullTxt.includes('WebDAV') : true
          };
        })()`);
        const overflow = info.sw > info.iw + 2;
        results.push({ vp: vp.label, hash, ...info, overflow });
      }
    }
    ws.close();
  } finally {
    try { proc.kill('SIGKILL'); } catch {}
    try { srv.closeAllConnections?.(); srv.close(); } catch {}
    try { fs.rmSync(profDir, { recursive: true, force: true }); } catch {}
  }

  console.log('CI_UI_RESULTS:', JSON.stringify(results));
  console.log('CI_UI_ERRORS:', errors.length, errors);
  const badOverflow = results.filter((x) => x.overflow);
  const badBlank = results.filter((x) => !x.hasText);
  const badBoundary = results.filter((x) => x.hasErrBoundary);
  const badLeak = results.filter((x) => x.hasHiddenCat);
  const badSettings = results.filter((x) => !x.hasTestBtn || !x.hasQrBtn || !x.hasDavBtn || !x.hasAdvCollapsed);

  if (errors.length || badOverflow.length || badBlank.length || badBoundary.length || badLeak.length || badSettings.length) {
    console.error('UI_VERIFY_FAILED', { errors, badOverflow, badBlank, badBoundary, badLeak, badSettings });
    process.exit(1);
  }
  console.log('CI_UI_VERIFY_ALL_OK');
  process.exit(0);
}

run().catch((err) => {
  console.error('UI_VERIFY_FATAL:', err);
  process.exit(1);
});
