// One version for the whole library: node scripts/set-version.mjs 0.2.0
// Sets it in the root and every package (public and private), points @gdrjs/* dependencies at ^<version>,
// then regenerates package metadata and deno.json. Commit, then `npm run release` and `npm run jsr:publish`.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCOPE, root } from './lib.mjs';

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v ?? '')) { console.error('usage: node scripts/set-version.mjs <x.y.z>'); process.exit(1); }
const files = [join(root, 'package.json'), ...readdirSync(join(root, 'packages')).map((d) => join(root, 'packages', d, 'package.json')).filter(existsSync)];
for (const f of files) {
  const j = JSON.parse(readFileSync(f, 'utf8'));
  j.version = v;
  for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const d of Object.keys(j[k] ?? {})) if (d.startsWith(`@${SCOPE}/`)) j[k][d] = `^${v}`;
  writeFileSync(f, JSON.stringify(j, null, 2) + '\n');
}
execFileSync(process.execPath, [join(root, 'scripts/package-meta.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [join(root, 'scripts/jsr-config.mjs')], { stdio: 'inherit' });
console.log(`version ${v} in ${files.length} package.json files; run npm install to refresh the lock file`);
