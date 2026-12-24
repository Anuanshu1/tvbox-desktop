export function compareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function srtToVtt(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const body = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return /^WEBVTT/i.test(body.trim()) ? body : `WEBVTT\n\n${body}`;
}

export function versionToCode(ver) {
  const parts = String(ver || '1.0.0').replace(/^v/i, '').split('.').map((n) => Math.max(0, Number.parseInt(n, 10) || 0));
  return (parts[0] || 0) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
}
