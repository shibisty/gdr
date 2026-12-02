// Package settings on jsr.io that deno.json does not carry: description, README source, supported runtimes, GitHub link.
// Needs a personal token from https://jsr.io/account/tokens: JSR_TOKEN=… node scripts/jsr-meta.mjs [--dry-run] [--only a,b] [--no-github]
// One field per request (the API takes one change at a time). The GitHub link lets CI publish with OIDC (no token).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCOPE, packages, root } from './lib.mjs';

const args = process.argv.slice(2), dry = args.includes('--dry-run');
const onlyArg = args.find((a) => a.startsWith('--only'));
const only = onlyArg ? (onlyArg.includes('=') ? onlyArg.split('=')[1] : args[args.indexOf(onlyArg) + 1]).split(',') : null;
const token = process.env.JSR_TOKEN;
if (!token && !dry) { console.error('JSR_TOKEN is not set (create one at https://jsr.io/account/tokens)'); process.exit(1); }
const repo = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).repository.url.match(/github\.com\/([^/]+)\/([^/.]+)/);

for (const p of packages().filter((x) => !only || only.includes(x.short))) {
  const changes = [
    { description: p.description },
    { readmeSource: 'readme' },
    { runtimeCompat: { browser: true, deno: true, node: true, workerd: true, bun: true } },
    ...(repo && !args.includes('--no-github') ? [{ githubRepository: { owner: repo[1], name: repo[2] } }] : []),
  ];
  for (const c of changes) {
    const url = `https://api.jsr.io/scopes/${SCOPE}/packages/${p.short}`;
    if (dry) { console.log(`PATCH ${url} ${JSON.stringify(c)}`); continue; }
    const r = await fetch(url, { method: 'PATCH', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(c) });
    console.log(`@${SCOPE}/${p.short} ${Object.keys(c)[0]}: ${r.ok ? 'ok' : `HTTP ${r.status} ${await r.text()}`}`);
  }
}
