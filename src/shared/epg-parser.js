function parseXmltvTime(raw) {
  // Format: YYYYMMDDHHMMSS +0800 (offset optional)
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/.exec(String(raw || '').trim());
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, off] = m;
  let tz = '+08:00';
  if (off) tz = `${off.slice(0, 3)}:${off.slice(3, 5)}`;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${tz}`;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function unescapeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function normChan(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/(hd|fhd|uhd|4k|高清|超清|频道|台)$/g, '');
}

/**
 * Parses XMLTV text into a Map<normalizedChannelKey, Array<{ start, stop, title }>>.
 */
export function parseXmltv(xmlText) {
  const src = String(xmlText || '');
  const idToNames = new Map();
  const chRe = /<channel\s+[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let cm;
  while ((cm = chRe.exec(src))) {
    const id = cm[1];
    const body = cm[2];
    const names = [normChan(id)];
    const dnRe = /<display-name[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dm;
    while ((dm = dnRe.exec(body))) {
      const n = normChan(unescapeXml(dm[1]));
      if (n) names.push(n);
    }
    idToNames.set(id, [...new Set(names.filter(Boolean))]);
  }

  const byChan = new Map();
  const pRe = /<programme\s+[^>]*start="([^"]+)"[^>]*stop="([^"]+)"[^>]*channel="([^"]+)"[^>]*>([\s\S]*?)<\/programme>/gi;
  let pm;
  while ((pm = pRe.exec(src))) {
    const start = parseXmltvTime(pm[1]);
    const stop = parseXmltvTime(pm[2]);
    if (!start || !stop || stop <= start) continue;
    const chId = pm[3];
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(pm[4]);
    const title = titleMatch ? unescapeXml(titleMatch[1]).trim() : '';
    if (!title) continue;
    const keys = idToNames.get(chId) || [normChan(chId)];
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
  for (const arr of byChan.values()) {
    arr.sort((a, b) => a.start - b.start);
  }
  return byChan;
}

export function lookupEpg(epgMap, channelName, nowMs = Date.now()) {
  if (!epgMap || !channelName) return { current: null, next: null };
  const key = normChan(channelName);
  let list = epgMap.get(key);
  if (!list) {
    for (const [k, v] of epgMap) {
      if (k && (k.includes(key) || key.includes(k))) {
        list = v;
        break;
      }
    }
  }
  if (!list || !list.length) return { current: null, next: null };
  let current = null;
  let next = null;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p.start <= nowMs && nowMs < p.stop) {
      current = p;
      next = list[i + 1] || null;
      break;
    }
    if (p.start > nowMs) {
      next = p;
      break;
    }
  }
  return { current, next };
}
