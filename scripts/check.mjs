// "npm run build": there's nothing to compile, so this just checks the pieces are in place.
import { existsSync, readFileSync } from 'node:fs';

const required = ['public/index.html', 'public/app.js', 'public/goals.js', 'public/styles.css', 'public/_headers', 'src/worker.js'];
const missing = required.filter((f) => !existsSync(f));
if (missing.length) {
  console.error(`Missing files: ${missing.join(', ')}`);
  process.exit(1);
}

const html = readFileSync('public/index.html', 'utf8');
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html) || /\sstyle="/i.test(html) || /\son[a-z]+="/i.test(html)) {
  console.error('index.html has an inline script, style or event handler, which the Content-Security-Policy blocks.');
  process.exit(1);
}
console.log('Build check passed.');
