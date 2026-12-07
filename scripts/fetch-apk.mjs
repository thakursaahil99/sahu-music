// Puts the newest Android APK into the website, so the download button and the app's update
// notice serve it from the site itself (/downloads/sahu-music.apk) instead of sending people to
// GitHub. Run by scripts/build-site.mjs on every deploy.
//
// The APK is not committed to git (it is a large binary). It is taken from the newest GitHub
// release of this repository (asset "sahu-music.apk", published after "npm run apk").
// An APK already in apps/web/public/downloads (copied there by "npm run apk") is kept as it is.
//
//   APK_SOURCE_URL  optional: another https address to take the APK from
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'apps', 'web', 'public', 'downloads', 'sahu-music.apk');

export async function fetchApk() {
  if (existsSync(target)) {
    console.log(`APK: using the one already in the website (${(statSync(target).size / 1048576).toFixed(1)} MB).`);
    return true;
  }
  const owner = process.env.VERCEL_GIT_REPO_OWNER || 'thakursaahil99';
  const repo = process.env.VERCEL_GIT_REPO_SLUG || 'sahu-music';
  const source = (process.env.APK_SOURCE_URL || '').trim() || `https://github.com/${owner}/${repo}/releases/latest/download/sahu-music.apk`;
  if (!/^https:\/\//.test(source)) {
    console.warn('APK: APK_SOURCE_URL must be an https address; skipped.');
    return false;
  }
  try {
    const res = await fetch(source, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    // an APK is a zip file: it starts with "PK"; anything else (an error page) is not used
    if (bytes.length < 5 * 1048576 || bytes.length > 95 * 1048576 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error(`not an APK (${bytes.length} bytes)`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(`${target}.part`, bytes);
    renameSync(`${target}.part`, target);
    console.log(`APK: ${(bytes.length / 1048576).toFixed(1)} MB from ${source} → /downloads/sahu-music.apk`);
    return true;
  } catch (e) {
    console.warn(`APK: could not get it from ${source} (${e instanceof Error ? e.message : e}). The download button uses NEXT_PUBLIC_APK_URL instead, if set.`);
    return false;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await fetchApk();
}
