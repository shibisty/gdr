// deno.json for JSR, generated from each package's package.json: the root workspace and one file per public package.
// npm stays the source of truth (name, version, description, license, exports with the `gdr-source` condition).
//   node scripts/jsr-config.mjs          write the files
//   node scripts/jsr-config.mjs --check  fail if any file is out of date (CI, before publishing)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)); // not .pathname: on Windows that gives /C:/…
const check = process.argv.includes('--check');
const stale = [];

function write(file, data) {
  const text = JSON.stringify(data, null, 2) + '\n';
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return;
  if (check) stale.push(file);
  else writeFileSync(file, text);
}

/** package.json exports → JSR exports: the TypeScript sources (`gdr-source`); JSR publishes sources, not dist */
function jsrExports(exp) {
  const out = {};
  for (const [key, val] of Object.entries(exp)) {
    const src = typeof val === 'object' ? val['gdr-source'] : undefined;
    if (src) out[key] = src;
  }
  return out;
}

const members = [];
for (const name of readdirSync(join(root, 'packages')).sort()) {
  const dir = join(root, 'packages', name);
  const pkgFile = join(dir, 'package.json');
  if (!existsSync(pkgFile)) continue;
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  if (pkg.private) continue;
  members.push(`./packages/${name}`);
  // dependencies outside @gdrjs come from npm
  const deps = { ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies };
  const imports = Object.fromEntries(Object.entries(deps).filter(([d]) => !d.startsWith('@gdrjs/')).map(([d, v]) => [d, `npm:${d}@${v}`]));
  write(join(dir, 'deno.json'), {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    license: pkg.license,
    exports: jsrExports(pkg.exports),
    ...(Object.keys(imports).length ? { imports } : {}),
    publish: { include: ['src', 'README.md', 'LICENSE'], exclude: ['src/**/*.test.ts'] },
  });
}

write(join(root, 'deno.json'), {
  // the sources import without extensions (as TypeScript "bundler" resolution allows); `deno publish` rewrites the paths
  unstable: ['sloppy-imports'],
  compilerOptions: { lib: ['dom', 'dom.iterable', 'esnext', 'deno.ns'] },
  // @gdrjs/* from the workspace sources, not from node_modules links to the built dist
  nodeModulesDir: 'none',
  workspace: members,
});

if (stale.length) {
  console.error('deno.json is out of date, run `npm run jsr:config`:\n  ' + stale.join('\n  '));
  process.exit(1);
}
console.log(`${check ? 'checked' : 'wrote'} deno.json for ${members.length} packages`);
