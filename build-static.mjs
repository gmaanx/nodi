// Collects only the files the browser needs into dist/ for static hosting.
import { cp, mkdir, rm } from 'node:fs/promises';

const files = ['index.html', 'styles.css', 'app.js', 'bill.js', 'domain.js', 'ink.js', 'ops.js', 'sync.js', 'toast.js', 'web.js', 'icon.svg', 'manifest.webmanifest', 'vendor/qrcode.js'];
await rm('dist', { recursive: true, force: true });
await mkdir('dist/vendor', { recursive: true });
for (const file of files) await cp(file, `dist/${file}`);
console.log(`dist/: ${files.length} files`);
