// Refresh sw.js: the precache list (every file the app loads) and VERSION, a
// hash of those files' contents. Run after changing any app file: npm run sw
import { readFileSync, writeFileSync } from 'node:fs';
import { swManifest } from './sw-manifest.mjs';

const { files, version } = swManifest();
const list = ['./', ...files].map((f) => `  '${f}',`).join('\n');
let src = readFileSync('sw.js', 'utf8');
src = src.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`);
src = src.replace(/const PRECACHE = \[[^\]]*\];/, `const PRECACHE = [\n${list}\n];`);
writeFileSync('sw.js', src);
console.log(`sw.js: ${files.length} files, ${version}`);
