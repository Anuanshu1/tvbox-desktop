import tls from 'node:tls';

const sites = [
  ['ffzy', '非凡资源', 'https://api.ffzyapi.com/api.php/provide/vod'],
  ['lzi', '量子资源', 'https://cj.lziapi.com/api.php/provide/vod'],
  ['dyttzy', '电影天堂', 'https://caiji.dyttzyapi.com/api.php/provide/vod'],
  ['guangsu', '光速资源', 'https://api.guangsuapi.com/api.php/provide/vod'],
  ['subo', '素博资源', 'https://subocaiji.com/api.php/provide/vod'],
  ['bfzy', '暴风资源', 'https://bfzyapi.com/api.php/provide/vod'],
  ['hnzy', '红牛资源', 'https://www.hongniuzy2.com/api.php/provide/vod'],
  ['wjzy', '无尽资源', 'https://api.wujinapi.me/api.php/provide/vod'],
  ['hhzy', '豪华资源', 'https://hhzyapi.com/api.php/provide/vod'],
  ['ikun', 'iKun资源', 'https://ikunzyapi.com/api.php/provide/vod'],
  ['zdzy', '最大资源', 'https://api.zuidapi.com/api.php/provide/vod'],
  ['mdzy', '魔都资源', 'https://www.mdzyapi.com/api.php/provide/vod'],
  ['wwzy', '旺旺资源', 'https://api.wwzy.tv/api.php/provide/vod'],
  ['snzy', '索尼资源', 'https://suonizy.net/api.php/provide/vod'],
  ['hyzy', '虎牙资源', 'https://www.huyaapi.com/api.php/provide/vod'],
  ['sdzy', '闪电资源', 'https://sdzyapi.com/api.php/provide/vod'],
  ['xlzy', '新浪资源', 'https://api.xinlangapi.com/xinlangapi.php/provide/vod']
];

async function dohIp(host) {
  try {
    const r = await fetch('https://1.12.12.12/dns-query?name=' + encodeURIComponent(host) + '&type=A', {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(3000)
    });
    const j = await r.json();
    return (j.Answer || []).filter(a => a.type === 1).map(a => a.data);
  } catch {
    return [];
  }
}

function tlsGet(ip, host, path) {
  return new Promise((res, rej) => {
    const s = tls.connect({ host: ip, port: 443, servername: host, timeout: 4500 }, () => {
      s.write('GET ' + path + ' HTTP/1.1\r\nHost: ' + host + '\r\nUser-Agent: Mozilla/5.0\r\nConnection: close\r\n\r\n');
    });
    const chunks = [];
    s.on('data', d => chunks.push(d));
    s.on('end', () => {
      const txt = Buffer.concat(chunks).toString('utf8');
      const idx = txt.indexOf('\r\n\r\n');
      res(idx >= 0 ? txt.slice(idx + 4) : txt);
    });
    s.on('timeout', () => { s.destroy(); rej(new Error('doh-timeout')); });
    s.on('error', e => rej(e));
  });
}

await Promise.all(sites.map(async ([k, n, u]) => {
  const t0 = Date.now();
  try {
    const r = await fetch(u + '?ac=detail&pg=1', { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    if (r.ok && j.list?.length) {
      console.log('OK     ', k.padEnd(8), n.padEnd(8), (Date.now() - t0 + 'ms').padEnd(7), 'items=' + j.list.length);
      return;
    }
  } catch {}
  try {
    const pu = new URL(u + '?ac=detail&pg=1');
    const ips = await dohIp(pu.host);
    for (const ip of ips.slice(0, 2)) {
      try {
        const body = await tlsGet(ip, pu.host, pu.pathname + pu.search);
        const start = body.indexOf('{');
        const end = body.lastIndexOf('}');
        const j = start >= 0 && end > start ? JSON.parse(body.slice(start, end + 1)) : null;
        if (j?.list?.length) {
          console.log('OK-DOH ', k.padEnd(8), n.padEnd(8), (Date.now() - t0 + 'ms').padEnd(7), 'ip=' + ip, 'items=' + j.list.length);
          return;
        }
      } catch {}
    }
    console.log('FAIL   ', k.padEnd(8), n.padEnd(8), (Date.now() - t0 + 'ms').padEnd(7), 'doh=' + ips.slice(0, 2).join(','));
  } catch (e) {
    console.log('FAIL   ', k.padEnd(8), n.padEnd(8), (Date.now() - t0 + 'ms').padEnd(7), e.message);
  }
}));
