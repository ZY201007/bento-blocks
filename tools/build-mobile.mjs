// Build a single self-contained HTML file that runs offline in a mobile browser.
// Usage: node tools/build-mobile.mjs
import { build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const out = path.join(root, 'dist-mobile');
const target = path.join(root, 'bento-blocks-mobile.html');

await build({
  root,
  base: './',
  configFile: false,
  build: {
    outDir: out,
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 5000,
  },
});

const assetsDir = path.join(out, 'assets');
const leftovers = fs.readdirSync(assetsDir).filter((f) => /\.(jpe?g|png|webp|gif|svg|woff2?)$/i.test(f));
if (leftovers.length) throw new Error(`Assets were not inlined: ${leftovers.join(', ')}`);

let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');

// Inline favicon so file:// produces no 404s.
const favicon = fs.readFileSync(path.join(root, 'public/favicon.svg'), 'utf8');
const faviconUri = `data:image/svg+xml,${encodeURIComponent(favicon)}`;
html = html.replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${faviconUri}" type="image/svg+xml" />`);

// Drop external analytics in the offline build (no network required).
html = html.replace(/<script async src="https:\/\/cdn\.jsdelivr\.net[^>]*><\/script>\s*/, '');

const scriptMatch = html.match(/<script type="module" crossorigin src="([^"]+)"><\/script>/);
const styleMatch = html.match(/<link rel="stylesheet" crossorigin href="([^"]+)">/);
if (!scriptMatch || !styleMatch) throw new Error('Unexpected Vite HTML output');

const js = fs.readFileSync(path.join(out, scriptMatch[1]), 'utf8').replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync(path.join(out, styleMatch[1]), 'utf8');

// Function replacers prevent `$&` / `$'` in the bundle from being interpreted as replacement patterns.
// Inline scripts are NOT deferred, so place the bundle right before </body> to guarantee DOM exists.
html = html.replace(scriptMatch[0], () => '');
html = html.replace(styleMatch[0], () => `<style>\n${css}\n</style>`);
html = html.replace('</body>', () => `<script>\n${js}\n</script>\n</body>`);

fs.writeFileSync(target, html);
fs.rmSync(out, { recursive: true, force: true });
console.log(`wrote ${target} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB)`);
