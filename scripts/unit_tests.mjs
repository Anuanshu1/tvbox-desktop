import assert from 'node:assert/strict';
import { isHiddenCat, filterVisibleSubs } from '../src/shared/category-filter.js';
import { stripM3u8Ads } from '../src/shared/m3u8-filter.js';
import { parseXmltv, lookupEpg } from '../src/shared/epg-parser.js';
import { compareSemver, srtToVtt, versionToCode } from '../src/shared/semver.js';

// 1. category-filter
assert.equal(isHiddenCat('理论片'), true);
assert.equal(isHiddenCat('动作片'), false);
assert.deepEqual(
  filterVisibleSubs([{ name: '动作' }, { name: '理论片' }, { name: '科幻' }], false).map((x) => x.name),
  ['动作', '科幻']
);
assert.equal(filterVisibleSubs([{ name: '动作' }, { name: '理论片' }], true).length, 2);

// 2. m3u8-filter: live playlist untouched
const liveM3u8 = '#EXTM3U\n#EXT-X-DISCONTINUITY\n#EXTINF:10,\nhttps://ad.example/ad/1.ts\n';
assert.equal(stripM3u8Ads(liveM3u8).removed, 0);

// 3. m3u8-filter: removes short foreign discontinuity ad block from VOD playlist
const vodM3u8 = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:10',
  '#EXTINF:60,',
  'https://cdn.movie.com/ep1/001.ts',
  '#EXTINF:60,',
  'https://cdn.movie.com/ep1/002.ts',
  '#EXTINF:60,',
  'https://cdn.movie.com/ep1/003.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXTINF:12,',
  'https://ads.evil.com/adjump/001.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXTINF:60,',
  'https://cdn.movie.com/ep1/004.ts',
  '#EXT-X-ENDLIST'
].join('\n');
const filtered = stripM3u8Ads(vodM3u8);
assert.equal(filtered.removed, 1);
assert.equal(filtered.removedSec, 12);
assert.equal(filtered.blocksRemoved, 1);
assert.equal(filtered.text.includes('ads.evil.com'), false);
assert.equal(filtered.text.includes('004.ts'), true);

// 3b. m3u8-filter: removes pre-roll B0 + repeated mid-roll blocks (real ikun/modu pattern)
const repeatedAdM3u8 = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:6',
  '#EXTINF:8.8,',
  '/20261119/VD50zTBF/10069kb/hls/9xUWg2jV.ts',
  '#EXTINF:8.8,',
  '/20261119/VD50zTBF/10069kb/hls/hBBHVOQm.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXTINF:120,',
  'https://kkzycdn.com/20261130/efV4Q1a8/583kb/hls/main1.ts',
  '#EXTINF:120,',
  'https://kkzycdn.com/20261130/efV4Q1a8/583kb/hls/main2.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXTINF:8.8,',
  '/20261119/VD50zTBF/10069kb/hls/9xUWg2jV.ts',
  '#EXTINF:8.8,',
  '/20261119/VD50zTBF/10069kb/hls/hBBHVOQm.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXTINF:120,',
  'https://kkzycdn.com/20261130/efV4Q1a8/583kb/hls/main3.ts',
  '#EXT-X-ENDLIST'
].join('\n');
const repRes = stripM3u8Ads(repeatedAdM3u8, { mode: 'balanced' });
assert.equal(repRes.blocksRemoved, 2);
assert.equal(repRes.removed, 4);
assert.equal(repRes.text.includes('VD50zTBF'), false);
assert.equal(repRes.text.includes('main1.ts'), true);
assert.equal(repRes.text.includes('main3.ts'), true);

// 3c. m3u8-filter: removes unencrypted ad block inside AES-128 encrypted VOD (same host/dir)
const keyMismatchM3u8 = [
  '#EXTM3U',
  '#EXT-X-KEY:METHOD=AES-128,URI="enc.key"',
  '#EXTINF:90,',
  'https://cdn.site.com/hls/1/plist0.ts',
  '#EXTINF:90,',
  'https://cdn.site.com/hls/1/plist1.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXT-X-KEY:METHOD=NONE',
  '#EXTINF:15,',
  'https://cdn.site.com/hls/1/plist999.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXT-X-KEY:METHOD=AES-128,URI="enc.key"',
  '#EXTINF:90,',
  'https://cdn.site.com/hls/1/plist2.ts',
  '#EXT-X-ENDLIST'
].join('\n');
const keyRes = stripM3u8Ads(keyMismatchM3u8, { mode: 'balanced' });
assert.equal(keyRes.blocksRemoved, 1);
assert.equal(keyRes.text.includes('plist999.ts'), false);
assert.equal(keyRes.text.includes('plist2.ts'), true);

// 4. epg-parser
const xml = `
<tv>
  <channel id="cctv1"><display-name>CCTV-1 高清</display-name></channel>
  <programme start="20261224120000 +0800" stop="20261224130000 +0800" channel="cctv1"><title>新闻30分</title></programme>
  <programme start="20261224130000 +0800" stop="20261224140000 +0800" channel="cctv1"><title>今日说法</title></programme>
</tv>`;
const map = parseXmltv(xml);
const now = Date.parse('2026-12-24T12:30:00+08:00');
const hit = lookupEpg(map, 'CCTV-1', now);
assert.equal(hit.current?.title, '新闻30分');
assert.equal(hit.next?.title, '今日说法');

// 5. semver & subtitles
assert.equal(compareSemver('1.2.0', '1.1.9') > 0, true);
assert.equal(compareSemver('v1.0.0', '1.0.0'), 0);
assert.equal(versionToCode('v1.2.3'), 10203);
const vtt = srtToVtt('1\r\n00:00:01,500 --> 00:00:03,000\r\n你好');
assert.equal(vtt.startsWith('WEBVTT'), true);
assert.equal(vtt.includes('00:00:01.500 --> 00:00:03.000'), true);

// 6. v1.4.1 security & offline downloader regression tests
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  filterM3u8ForDownload,
  srtOrAssToVtt,
  assertSafeRemoteUrl,
  isPrivateLanHost
} = require('../asar_build/out/main/v14_features.js');

// 6a. RFC 8216 AES-128 mediaSeq must be preserved after pre-roll ad stripping
const encAdM3u8 = [
  '#EXTM3U',
  '#EXT-X-MEDIA-SEQUENCE:10',
  '#EXT-X-KEY:METHOD=NONE',
  '#EXTINF:8.0,',
  'https://ads.bad.example/pre/ad1.ts',
  '#EXTINF:8.0,',
  'https://ads.bad.example/pre/ad2.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.movie.example/enc.key"',
  '#EXTINF:90.0,',
  'https://cdn.movie.example/hls/seg0.ts',
  '#EXTINF:90.0,',
  'https://cdn.movie.example/hls/seg1.ts',
  '#EXT-X-ENDLIST'
].join('\n');
const dlRes = filterM3u8ForDownload(encAdM3u8, 'https://cdn.movie.example/hls/index.m3u8', 'balanced');
assert.equal(dlRes.adsRemoved, 1);
assert.equal(dlRes.removedSec, 16);
assert.equal(dlRes.segments.length, 2);
// Original sequence numbers were 10,11 (ads), 12,13 (main) — kept segments MUST retain 12 & 13!
assert.equal(dlRes.segments[0].mediaSeq, 12);
assert.equal(dlRes.segments[1].mediaSeq, 13);

// 6b. ASS subtitle conversion
const assSample = `[Script Info]\nTitle: Test\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:01:02.34,0:01:05.67,Default,,0,0,0,,{\\an8}你好\\N世界`;
const assVtt = srtOrAssToVtt(assSample);
assert.equal(assVtt.startsWith('WEBVTT'), true);
assert.equal(assVtt.includes('00:01:02.340 --> 00:01:05.670'), true);
assert.equal(assVtt.includes('你好\n世界'), true);
assert.equal(assVtt.includes('\\an8'), false);

// 6c. SSRF & private LAN host guards
assert.throws(() => assertSafeRemoteUrl('http://127.0.0.1:8080/secret'));
assert.throws(() => assertSafeRemoteUrl('http://localhost/admin'));
assert.throws(() => assertSafeRemoteUrl('http://169.254.169.254/latest/meta-data/'));
assert.throws(() => assertSafeRemoteUrl('http://[::1]:8080/'));
assert.throws(() => assertSafeRemoteUrl('file:///C:/Windows/win.ini'));
assert.equal(assertSafeRemoteUrl('https://cdn.example.com/video.m3u8'), 'https://cdn.example.com/video.m3u8');
assert.equal(isPrivateLanHost('192.168.1.50'), true);
assert.equal(isPrivateLanHost('10.0.0.8'), true);
assert.equal(isPrivateLanHost('172.20.10.2'), true);
assert.equal(isPrivateLanHost('127.0.0.1'), false);
assert.equal(isPrivateLanHost('8.8.8.8'), false);

console.log('UNIT_TESTS_ALL_OK');
