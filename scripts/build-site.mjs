// Builds the website and the admin console into one static site: apps/web/out, with the admin
// console at /admin. This is what Vercel serves, next to the /api backend.
//
//   npm run build:site
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchApk } from './fetch-apk.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (args) => {
  const r = spawnSync('npm', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// the newest Android APK goes into the website before it is built (the download page reads it)
const haveApk = await fetchApk();

run(['run', 'build', '-w', '@sahu/web']);
run(['run', 'build', '-w', '@sahu/admin']);

// Every deploy gets its own service-worker version. A browser only looks for a new version of an
// installed app (PWA) when sw.js itself changes, so without this the "new version available"
// notice never appears and an installed app keeps showing the old pages.
const swFile = join(root, 'apps', 'web', 'out', 'sw.js');
const build = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || Date.now().toString(36);
const sw = readFileSync(swFile, 'utf8');
const stamped = sw.replace(/const VERSION = '([^']*)';/, (_, v) => `const VERSION = '${v}-${build}';`);
if (stamped === sw) {
  console.error('sw.js: VERSION line not found, installed apps would not be told about this update.');
  process.exit(1);
}
writeFileSync(swFile, stamped);
console.log(`Service worker version: ${/const VERSION = '([^']*)'/.exec(stamped)[1]}`);

// The Android app asks for /app-version.json at start-up and offers the download when the build
// number here is higher than its own. It comes from apps/mobile/pubspec.yaml ("version: 1.1.0+2"),
// so bumping that version and publishing the new APK is all a release needs.
const pubspecFile = join(root, 'apps', 'mobile', 'pubspec.yaml');
if (!existsSync(pubspecFile)) console.warn('apps/mobile/pubspec.yaml not found: app-version.json falls back to 1.0.0 (build 1).');
const pubspec = existsSync(pubspecFile) ? readFileSync(pubspecFile, 'utf8') : '';
const [, appVersion = '1.0.0', appBuild = '1'] = /^version:\s*([\d.]+)\+(\d+)/m.exec(pubspec) ?? [];
const siteUrl =
  (process.env.NEXT_PUBLIC_SITE_URL || '').trim().replace(/^﻿/, '').replace(/\/$/, '') ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'https://sahu-music.vercel.app');
const notesFile = join(root, 'apps', 'mobile', 'UPDATE_NOTES.txt');
const apkUrl = (process.env.NEXT_PUBLIC_APK_URL || '').trim();
const site = siteUrl.startsWith('https://') ? siteUrl : 'https://sahu-music.vercel.app';
// The published APK is the arm64-v8a split (scripts/build-apk.mjs), whose Android version code,
// and so the build number the installed app reports, is 2000 + build. Apps up to 1.2.0 compare
// the raw numbers, so the file carries that same code; newer apps ignore the 2000 either way.
const ARM64_VERSION_OFFSET = 2000;
writeFileSync(
  join(root, 'apps', 'web', 'out', 'app-version.json'),
  JSON.stringify({
    android: {
      version: appVersion,
      build: ARM64_VERSION_OFFSET + Number(appBuild),
      // the APK on this website first; then the operator's link; else the download page explains
      url: haveApk
        ? `${site}/downloads/sahu-music.apk`
        : /^https:\/\//.test(apkUrl)
          ? apkUrl
          : `${site}/download/`,
      // shown in the app's update dialog (apps/mobile/UPDATE_NOTES.txt, optional)
      notes: existsSync(notesFile) ? readFileSync(notesFile, 'utf8').trim().slice(0, 600) : '',
    },
  }) + '\n',
);
console.log(`App version file: Android ${appVersion} (build ${appBuild})`);

const from = join(root, 'apps', 'admin', 'out');
const to = join(root, 'apps', 'web', 'out', 'admin');
if (!existsSync(join(from, 'index.html'))) {
  console.error('Admin build output is missing.');
  process.exit(1);
}
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
console.log('Site ready in apps/web/out (admin console at /admin).');
