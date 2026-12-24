import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionToCode } from '../src/shared/semver.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawTag = process.argv[2] || process.env.GITHUB_REF_NAME || '';
const match = /^v?(\d+\.\d+\.\d+)$/.exec(rawTag.trim());
if (!match) {
  console.log(`Skipping version sync (ref "${rawTag}" is not a semver tag).`);
  process.exit(0);
}
const ver = match[1];
const code = versionToCode(ver);

// 1. version.json
const vjPath = path.join(ROOT, 'version.json');
const vj = JSON.parse(fs.readFileSync(vjPath, 'utf8'));
vj.version = ver;
vj.apkAssetName = `TVBox-v${ver}.apk`;
fs.writeFileSync(vjPath, JSON.stringify(vj, null, 2) + '\n', 'utf8');

// 2. asar_build/package.json
const pkgPath = path.join(ROOT, 'asar_build', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
pkg.version = ver;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

// 3. android_app/AndroidManifest.xml
const mfPath = path.join(ROOT, 'android_app', 'AndroidManifest.xml');
let mf = fs.readFileSync(mfPath, 'utf8');
mf = mf.replace(/android:versionCode="\d+"/, `android:versionCode="${code}"`);
mf = mf.replace(/android:versionName="[^"]+"/, `android:versionName="${ver}"`);
fs.writeFileSync(mfPath, mf, 'utf8');

console.log(`Synced version to ${ver} (versionCode=${code})`);
