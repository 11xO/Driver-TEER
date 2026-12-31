import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve('.');
const outDir = resolve(root, 'www');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const entries = [
  'index.html',
  'app.js',
  'styles.css',
  'components-loader.js',
  'sw.js',
  'firebase-messaging-sw.js',
  'manifest.json',
  'badge-96.png',
  'icon-192.png',
  'icon-512.png',
  'logo.png',
  'notification-image.png',
  'notifications',
  'partials',
];

for (const name of entries) {
  const src = resolve(root, name);
  if (!existsSync(src)) continue;
  cpSync(src, resolve(outDir, name), { recursive: true });
}

console.log(`Prepared www/ with ${entries.length} entries for Capacitor Android.`);
