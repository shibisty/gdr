// Building one @gdrjs/* package: per-file ES modules (Vite, preserveModules; other @gdrjs/* are external) and type declarations (tsc).
// Entry points come from the exports field (the "gdr-source" condition). Run from the package folder or pass it as an argument.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { build } from 'vite';

const dir = resolve(process.argv[2] ?? process.cwd());
const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const src = join(dir, 'src');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []));
const entries = {};
for (const v of Object.values(pkg.exports)) {
  const s = typeof v === 'object' ? v['gdr-source'] : null;
  if (!s) continue;
  if (s.includes('*')) for (const f of walk(src)) entries[relative(src, f).slice(0, -3)] = f;
  else entries[relative(src, join(dir, s)).slice(0, -3)] = join(dir, s);
}
rmSync(join(dir, 'dist'), { recursive: true, force: true });
await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir: join(dir, 'dist'),
    emptyOutDir: false,
    target: 'es2022',
    sourcemap: true,
    minify: false,
    lib: { formats: ['es'], entry: entries },
    rollupOptions: {
      external: (id) => id.startsWith('@gdrjs/') || id.startsWith('node:'),
      output: { preserveModules: true, preserveModulesRoot: src, entryFileNames: '[name].js' },
    },
  },
});
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', join(dir, 'tsconfig.build.json')], { stdio: 'inherit' });

// The sources import without extensions ("bundler" resolution). The JS is fine (Vite writes the paths), but the
// declarations keep './bits': TypeScript users with moduleResolution node16/nodenext would get TS2835. Add the extension.
const dts = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? dts(join(d, e.name)) : e.name.endsWith('.d.ts') ? [join(d, e.name)] : []));
let fixed = 0;
for (const f of dts(join(dir, 'dist'))) {
  const text = readFileSync(f, 'utf8');
  const out = text.replace(/(\b(?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+?)(['"])/g, (m, a, spec, b) => {
    if (/\.(js|mjs|cjs|json)$/.test(spec)) return m;
    const base = resolve(dirname(f), spec);
    if (existsSync(base + '.d.ts')) return a + spec + '.js' + b;
    if (existsSync(join(base, 'index.d.ts'))) return a + spec + '/index.js' + b;
    return m;
  });
  if (out !== text) { writeFileSync(f, out); fixed++; }
}
if (fixed) console.log(`${pkg.name}: .js extensions added in ${fixed} declaration files`);
console.log(`${pkg.name}: entry points ${Object.keys(entries).length}`);
