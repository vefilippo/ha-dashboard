// Dev-only: copies the brand assets the panel uses into solution/public/img/.
// Run manually after a brand rebuild: node tools/sync-brand.js
// SVGs lose their <title> so they can be aria-hidden decoration.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'solution', 'public', 'img');
const tana = path.join(root, 'brand', 'final', 'tana', 'svg');
const web = path.join(root, 'brand', 'final', 'exports', 'web');
// brand/final/parent/ is refreshed by hand from the Opossum brand kit.
const parent = path.join(root, 'brand', 'final', 'parent', 'svg');

const SVGS = [
  [tana, 'lockup-opossum-tana-small-on-dark.svg'],
  [tana, 'scene-casetta-on-dark.svg'],
  [tana, 'scene-casetta-ospiti-on-dark.svg'],
  [parent, 'mascot-playing-dead-on-dark.svg'],
  [parent, 'mascot-waiting-on-dark.svg'],
  [web, 'favicon.svg'],
];
const BINARIES = [
  'favicon.ico', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png',
  'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png',
];

export function stripTitles(svg) {
  return svg.replace(/<title\b[^>]*>[\s\S]*?<\/title>\s*/gi, '');
}

function main() {
  fs.mkdirSync(out, { recursive: true });
  for (const [dir, name] of SVGS) {
    fs.writeFileSync(path.join(out, name), stripTitles(fs.readFileSync(path.join(dir, name), 'utf8')));
    console.log(`svg  ${name}`);
  }
  for (const name of BINARIES) {
    fs.copyFileSync(path.join(web, name), path.join(out, name));
    console.log(`copy ${name}`);
  }
}

const isMain = () => {
  if (!process.argv[1]) return false;
  const a = pathToFileURL(path.resolve(process.argv[1])).href;
  return process.platform === 'win32' ? a.toLowerCase() === import.meta.url.toLowerCase() : a === import.meta.url;
};
if (isMain()) main();
