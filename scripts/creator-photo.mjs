// Makes the creator's small round photo for the logo (apps/web/public/creator.jpg, 128×128).
//
//   npm run creator-photo -- path/to/photo.jpg              crops around the face automatically
//   npm run creator-photo -- path/to/photo.jpg 470,40,360    or give the square: left,top,size (pixels)
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [input, box] = process.argv.slice(2);
if (!input || !existsSync(input)) {
  console.error('Usage: npm run creator-photo -- PHOTO.jpg [left,top,size]');
  process.exit(1);
}
const out = join(root, 'apps', 'web', 'public', 'creator.jpg');
const img = sharp(input).rotate(); // respect the phone's orientation
const meta = await img.metadata();
let pipeline = img;
if (box) {
  const [left, top, size] = box.split(',').map(Number);
  pipeline = img.extract({ left, top, width: size, height: size });
} else {
  // a square around the upper middle of the picture, where a selfie's face usually is
  const size = Math.round(Math.min(meta.width, meta.height) * 0.36);
  const left = Math.round(meta.width / 2 - size / 2);
  const top = Math.round(Math.max(0, meta.height * 0.06));
  pipeline = img.extract({ left, top, width: size, height: size });
}
await pipeline.resize(128, 128, { fit: 'cover', position: 'attention' }).jpeg({ quality: 86, mozjpeg: true }).toFile(out);
console.log(`Saved ${out}. Rebuild the site (or push) to show it in the logo.`);
