const AD_URL_RE = /(\/adjump\/|\/ad[0-9_-]*\/|[_/-]adv?[_/-]|guanggao|m3u8ad|promo[_-]?ts|\/gg\/|\/ads?\/|macau|aomen|bocai|caipiao|qipai)/i;

function urlBucket(uri) {
  try {
    const u = new URL(uri, 'http://local.invalid/');
    const segDir = u.pathname.replace(/\/[^/]*$/, '/');
    return `${u.host}${segDir}`;
  } catch {
    return String(uri || '').replace(/\/[^/]*$/, '/');
  }
}

function segShape(uri) {
  const raw = String(uri || '').split('?')[0];
  const base = raw.slice(raw.lastIndexOf('/') + 1);
  // Normalize digits into # and alpha runs into A to capture naming pattern
  const prefix = base.replace(/[0-9]+/g, '#').replace(/[a-zA-Z]{4,}/g, 'W');
  return `${prefix}:${base.length >= 12 ? 'L' : 'S'}`;
}

function blockFingerprint(b) {
  if (!b.segments.length) return '';
  const first = b.segments[0];
  const last = b.segments[b.segments.length - 1];
  return `${b.segments.length}|${Math.round(b.duration)}|${first}|${last}`;
}

/**
 * Multi-signal VOD M3U8 ad detector & stripper.
 * Signals:
 *  1. Known ad path/domain keywords
 *  2. Foreign host/dir bucket (including pre-roll B0 before first DISCONTINUITY)
 *  3. Repeated identical short segment blocks across discontinuities (e.g., 17.6s ad spliced 2-4x)
 *  4. #EXT-X-KEY encryption/URI mismatch vs dominant content
 *  5. Filename naming-pattern break on a short discontinuity block
 *  6. Short sandwiched discontinuity block (aggressive/balanced)
 * Never touches live playlists (missing #EXT-X-ENDLIST) and never removes >30% of total duration.
 *
 * @param {string} m3u8Text
 * @param {{ mode?: 'conservative' | 'balanced' | 'aggressive' }} [opts]
 */
export function stripM3u8Ads(m3u8Text, opts = {}) {
  const mode = opts?.mode || 'balanced';
  const src = String(m3u8Text ?? '');
  if (!src || !/#EXT-X-ENDLIST/i.test(src)) {
    return { text: src, removed: 0, removedSec: 0, blocksRemoved: 0, reasons: [] };
  }
  const hasAnyDisc = src.includes('#EXT-X-DISCONTINUITY');
  if (!hasAnyDisc && !AD_URL_RE.test(src)) {
    return { text: src, removed: 0, removedSec: 0, blocksRemoved: 0, reasons: [] };
  }

  const lines = src.split(/\r?\n/);
  const blocks = [];
  const headerLines = [];
  let cur = null;
  let activeKeyLine = '';

  for (const line of lines) {
    const t = line.trim();
    if (t === '#EXT-X-DISCONTINUITY') {
      if (cur) blocks.push(cur);
      cur = { lines: [line], segments: [], duration: 0, hasDisc: true, keyLine: activeKeyLine, ownKey: '' };
      continue;
    }
    if (!cur) {
      if (t.startsWith('#EXT-X-KEY:')) {
        activeKeyLine = t;
        headerLines.push(line);
        continue;
      }
      if (t.startsWith('#EXTINF:') || (!t.startsWith('#') && t.length > 0)) {
        cur = { lines: [], segments: [], duration: 0, hasDisc: false, keyLine: activeKeyLine, ownKey: '' };
      } else {
        headerLines.push(line);
        continue;
      }
    }
    if (t.startsWith('#EXT-X-KEY:')) {
      activeKeyLine = t;
      cur.keyLine = t;
      cur.ownKey = t;
    }
    cur.lines.push(line);
    if (t.startsWith('#EXTINF:')) {
      const m = /^#EXTINF:([\d.]+)/i.exec(t);
      if (m) cur.duration += Number(m[1]) || 0;
    } else if (t && !t.startsWith('#')) {
      cur.segments.push(t);
    } else if (t === '#EXT-X-ENDLIST') {
      cur.lines.pop();
      blocks.push(cur);
      blocks.push({ lines: [line], segments: [], duration: 0, isFooter: true, keyLine: activeKeyLine, ownKey: '' });
      cur = null;
    }
  }
  if (cur) blocks.push(cur);

  const mediaBlocks = blocks.filter((b) => !b.isFooter && b.segments.length > 0);
  if (mediaBlocks.length < 2) {
    return { text: src, removed: 0, removedSec: 0, blocksRemoved: 0, reasons: [] };
  }

  const bucketDur = new Map();
  const keyDur = new Map();
  const shapeDur = new Map();
  const fpCount = new Map();
  let totalDur = 0;

  for (const b of mediaBlocks) {
    totalDur += b.duration;
    const bk = urlBucket(b.segments[0]);
    bucketDur.set(bk, (bucketDur.get(bk) || 0) + b.duration);
    const kk = b.keyLine || 'NONE';
    keyDur.set(kk, (keyDur.get(kk) || 0) + b.duration);
    const sh = segShape(b.segments[0]);
    shapeDur.set(sh, (shapeDur.get(sh) || 0) + b.duration);
    const fp = blockFingerprint(b);
    if (fp) fpCount.set(fp, (fpCount.get(fp) || 0) + 1);
  }

  if (totalDur <= 60) {
    return { text: src, removed: 0, removedSec: 0, blocksRemoved: 0, reasons: [] };
  }

  const topKey = (map) => {
    let bestK = '';
    let bestV = -1;
    for (const [k, v] of map) {
      if (v > bestV) {
        bestV = v;
        bestK = k;
      }
    }
    return bestK;
  };
  const dominantBucket = topKey(bucketDur);
  const dominantKey = topKey(keyDur);
  const dominantShape = topKey(shapeDur);

  let removedDur = 0;
  let removedSegs = 0;
  let blocksRemoved = 0;
  const reasons = new Set();
  const kept = [];
  let lastKeptKey = '';

  const maxShortDur = mode === 'aggressive' ? 60 : mode === 'conservative' ? 35 : 50;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.isFooter || !b.segments.length) {
      kept.push(...b.lines);
      continue;
    }
    const bucket = urlBucket(b.segments[0]);
    const shape = segShape(b.segments[0]);
    const fp = blockFingerprint(b);
    const repeated = (fpCount.get(fp) || 0) >= 2 && b.duration > 0 && b.duration <= 60;
    const matchesAdPath = b.segments.some((s) => AD_URL_RE.test(s)) && b.duration <= 75;
    const foreignBucket = bucket !== dominantBucket && b.duration > 0 && b.duration <= maxShortDur;
    const keyMismatch =
      dominantKey !== 'NONE' &&
      (b.keyLine || 'NONE') !== dominantKey &&
      b.duration > 0 &&
      b.duration <= maxShortDur;
    const shapeBreak =
      b.hasDisc &&
      shape !== dominantShape &&
      b.duration > 0 &&
      b.duration <= (mode === 'aggressive' ? 50 : 32);
    const isSandwiched =
      b.hasDisc &&
      i + 1 < blocks.length &&
      blocks[i + 1]?.hasDisc &&
      b.duration > 1 &&
      b.duration <= (mode === 'aggressive' ? 45 : 25);

    let hitReason = '';
    if (matchesAdPath) hitReason = 'ad_path';
    else if (repeated) hitReason = 'repeated_block';
    else if (foreignBucket && (b.hasDisc || i === 0)) hitReason = 'foreign_bucket';
    else if (mode !== 'conservative' && keyMismatch && (b.hasDisc || i === 0)) hitReason = 'key_mismatch';
    else if (mode !== 'conservative' && shapeBreak) hitReason = 'shape_break';
    else if (mode === 'aggressive' && isSandwiched) hitReason = 'short_sandwich';

    if (hitReason && removedDur + b.duration <= totalDur * 0.3) {
      removedDur += b.duration;
      removedSegs += b.segments.length;
      blocksRemoved++;
      reasons.add(hitReason);
      continue;
    }

    // Preserve active key continuity if a preceding block was stripped
    if (b.keyLine && b.keyLine !== lastKeptKey && !b.ownKey && b.keyLine.startsWith('#EXT-X-KEY:')) {
      kept.push(b.keyLine);
    }
    kept.push(...b.lines);
    if (b.keyLine) lastKeptKey = b.keyLine;
  }

  if (removedSegs === 0) {
    return { text: src, removed: 0, removedSec: 0, blocksRemoved: 0, reasons: [] };
  }
  return {
    text: [...headerLines, ...kept].join('\n'),
    removed: removedSegs,
    removedSec: Math.round(removedDur),
    blocksRemoved,
    reasons: [...reasons]
  };
}
