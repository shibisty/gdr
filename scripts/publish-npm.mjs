// Publishing @gdrjs/* to npm: in dependency order, public packages only; versions already in the registry are skipped,
// so after a failure the script can simply be run again. Other arguments go to `npm publish` (--dry-run, --otp=…, --tag next).
// Before: `npm login` (an account that is a member of the gdrjs organization) — `npm run release` builds and checks first.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isWin, packages } from './lib.mjs';

const args = process.argv.slice(2), dry = args.includes('--dry-run');
const npm = isWin ? 'npm.cmd' : 'npm';
const run = (a) => spawnSync(npm, a, { encoding: 'utf8', shell: isWin });

if (!dry) {
  const who = run(['whoami']);
  if (who.status !== 0) { console.error('npm: not logged in — run `npm login` first'); process.exit(1); }
  console.log(`npm user: ${who.stdout.trim()}`);
}
const published = (name, version) => { const r = run(['view', `${name}@${version}`, 'version']); return r.status === 0 && r.stdout.trim() === version; };
let done = 0, skipped = 0;
const list = packages();
for (const p of list) {
  if (!existsSync(join(p.dir, 'dist', 'index.js'))) { console.error(`${p.name}: no dist — run npm run build`); process.exit(1); }
  if (!dry && published(p.name, p.version)) { console.log(`${p.name}@${p.version}: already on npm — skipped`); skipped++; continue; }
  console.log(`\n=== ${p.name}@${p.version}${dry ? ' (dry run)' : ''}`);
  execFileSync(npm, ['publish', ...args], { cwd: p.dir, stdio: 'inherit', shell: isWin });
  done++;
}
console.log(`\ndone: published ${done}, skipped ${skipped}, packages ${list.length}${dry ? ' (dry run: nothing was sent)' : ''}`);
if (!dry && done) console.log('note: the registry shows new versions after a minute or two (npm view / install may say ETARGET until then)');
