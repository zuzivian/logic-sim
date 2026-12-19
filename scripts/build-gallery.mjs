// Regenerate gallery.json from src/core/gallery.js: node scripts/build-gallery.mjs
import { writeFileSync } from 'node:fs';
import { buildGallery } from '../src/core/gallery.js';

const data = await buildGallery();
writeFileSync(new URL('../gallery.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
console.log(`gallery.json: ${data.items.length} circuits`);
