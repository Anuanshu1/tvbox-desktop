const AD_URL_RE = /(\/adjump\/|\/ad[0-9_-]*\/|[_/-]adv?[_/-]|guanggao|m3u8ad|promo[_-]?ts)/i;

function urlBucket(uri) {
  try {
    const u = new URL(uri, 'http://local.invalid/');
    const segDir = u.pathname.replace(/\/[^/]*$/, '/');
    return `${u.host}${segDir}`;
  } catch {
    return String(uri || '').replace(/\/[^/]*$/, '/');
  }
}

/**
 * Conservatively strips obvious spliced VOD ad blocks wrapped in #EXT-X-DISCONTINUITY.
 * Never touches live playlists and never removes >30% of total playlist duration.
 */
export function stripM3u8Ads(m3u8Text) {
  const src = String(m3u8Text ?? '');
  if (!src || !src.includes('#EXT-X-DISCONTINUITY')) return { text: src, removed: 0 };
  if (!/#EXT-X-ENDLIST/i.test(src)) return { text: src, removed: 0 };

  const lines = src.split(/\r?\n/);
  const blocks = [];
  let headerLines = [];
  let cur = null;

  for (const line of lines) {
    const t = line.trim();
    if (t === '#EXT-X-DISCONTINUITY') {
      if (cur) blocks.push(cur);
      cur = { lines: [line], segments: [], duration: 0, hasDisc: true };
      continue;
    }
    if (!cur) {
      if (t.startsWith('#EXTINF:') || (!t.startsWith('#') && t.length > 0)) {
        cur = { lines: [], segments: [], duration: 0, hasDisc: false };
      } else {
        headerLines.push(line);
        continue;
      }
    }
    cur.lines.push(line);
    if (t.startsWith('#EXTINF:')) {
      const m = /^#EXTINF:([\d.]+)/i.exec(t);
      if (m) cur.duration += Number(m[1]) || 0;
    } else if (t && !t.startsWith('#')) {
      cur.segments.push(t);
    } else if (t === '#EXT-X-ENDLIST') {
      // keep ENDLIST outside block removal
      cur.lines.pop();
      blocks.push(cur);
      blocks.push({ lines: [line], segments: [], duration: 0, isFooter: true });
      cur = null;
    }
  }
  if (cur) blocks.push(cur);

  // Determine dominant host/dir prefix weighted by duration
  const bucketDur = new Map();
  let totalDur = 0;
  for (const b of blocks) {
    if (!b.segments.length) continue;
    totalDur += b.duration;
    const key = urlBucket(b.segments[0]);
    bucketDur.set(key, (bucketDur.get(key) || 0) + b.duration);
  }
  if (totalDur <= 60 || blocks.filter((b) => b.segments.length).length < 2) {
    return { text: src, removed: 0 };
  }
  let dominantBucket = '';
  let maxDur = 0;
  for (const [k, v] of bucketDur) {
    if (v > maxDur) {
      maxDur = v;
      dominantBucket = k;
    }
  }

  let removedDur = 0;
  let removedSegs = 0;
  const kept = [];
  for (const b of blocks) {
    if (b.isFooter || !b.segments.length) {
      kept.push(...b.lines);
      continue;
    }
    const bucket = urlBucket(b.segments[0]);
    const matchesAdPath = b.segments.some((s) => AD_URL_RE.test(s));
    const foreignShortBlock = b.hasDisc && bucket !== dominantBucket && b.duration > 0 && b.duration <= 45;
    const isAdBlock = (matchesAdPath && b.duration <= 60) || foreignShortBlock;
    if (isAdBlock && removedDur + b.duration <= totalDur * 0.3) {
      removedDur += b.duration;
      removedSegs += b.segments.length;
      continue;
    }
    kept.push(...b.lines);
  }

  if (removedSegs === 0) return { text: src, removed: 0 };
  return { text: [...headerLines, ...kept].join('\n'), removed: removedSegs };
}
