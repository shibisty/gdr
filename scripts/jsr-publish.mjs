// Publishing @gdrjs/* to JSR, one package at a time from its own folder (from the root `deno publish` would publish the
// whole workspace at once — npm workspaces count too), in dependency order. Stops at the first error.
// For each package it prints the state on jsr.io (not created / created without versions / published) and, after
// publishing, waits up to 30 s for the version to appear. Versions already on JSR are skipped.
//   node scripts/jsr-publish.mjs                 publish (deno asks to confirm in the browser, or use a token / CI OIDC)
//   node scripts/jsr-publish.mjs -- --dry-run    check only
//   node scripts/jsr-publish.mjs --only core,all
// Arguments after `--` go to `deno publish`. JSR lets a scope create at most 20 new packages a week (gdr has 5).
import { spawnSync } from 'node:child_process';
import { SCOPE, isWin, packages } from './lib.mjs';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = sep < 0 ? argv : argv.slice(0, sep), pass = sep < 0 ? [] : argv.slice(sep + 1);
const dry = pass.includes('--dry-run');
const onlyArg = own.find((a) => a.startsWith('--only'));
const only = onlyArg ? (onlyArg.includes('=') ? onlyArg.split('=')[1] : own[own.indexOf(onlyArg) + 1]).split(',') : null;

async function versions(short) {
  try {
    const r = await fetch(`https://jsr.io/@${SCOPE}/${short}/meta.json`, { headers: { accept: 'application/json' } });
    if (r.status === 404) return { state: 'not created', list: [] };
    if (!r.ok) return { state: `unknown (HTTP ${r.status})`, list: null };
    const j = await r.json();
    const list = Object.keys(j.versions ?? {});
    return { state: list.length ? `published: ${list.slice(-3).join(', ')}` : 'created, no versions', list };
  } catch (e) { return { state: `unknown (${e.message})`, list: null }; }
}

const list = packages().filter((p) => !only || only.includes(p.short));
let done = 0, skipped = 0;
for (const p of list) {
  const v = await versions(p.short);
  console.log(`\n=== @${SCOPE}/${p.short}@${p.version} — on jsr.io: ${v.state}`);
  if (v.list?.includes(p.version) && !dry) { console.log('already published — skipped'); skipped++; continue; }
  const r = spawnSync(isWin ? 'npx.cmd' : 'npx', ['deno', 'publish', ...pass], { cwd: p.dir, stdio: 'inherit', shell: isWin });
  if (r.status !== 0) { console.error(`\n@${SCOPE}/${p.short}: deno publish failed (exit ${r.status}) — stopped`); process.exit(1); }
  if (dry) { done++; continue; }
  // the registry shows the version after a moment
  let ok = false;
  for (let i = 0; i < 15 && !ok; i++) { await new Promise((res) => setTimeout(res, 2000)); ok = !!(await versions(p.short)).list?.includes(p.version); }
  if (!ok) { console.error(`@${SCOPE}/${p.short}@${p.version} is not on jsr.io after 30 s — check https://jsr.io/@${SCOPE}/${p.short}`); process.exit(1); }
  done++;
}
console.log(`\ndone: ${dry ? 'checked' : 'published'} ${done}, skipped ${skipped}, packages ${list.length}`);
if (!dry && done) console.log('then (once): JSR_TOKEN=… npm run jsr:meta — description, README source, runtimes and the GitHub link on jsr.io');
