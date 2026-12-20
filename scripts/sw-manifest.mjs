// What the service worker must precache, and a version hash of it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOP = ['index.html', 'gallery.html', 'styles.css', 'gallery.json'];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
}

export function swManifest() {
  const src = walk(join(ROOT, 'src')).map((p) => relative(ROOT, p).split(sep).join('/')).sort();
  const files = [...TOP, ...src];
  const h = createHash('sha256');
  for (const f of files) h.update(f).update('\0').update(readFileSync(join(ROOT, f))).update('\0');
  return { files, version: `sparkloom-${h.digest('hex').slice(0, 10)}` };
}
