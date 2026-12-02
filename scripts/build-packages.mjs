// Building all publishable @gdrjs/* packages in dependency order (a package needs the .d.ts of its dependencies).
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgs = new Map();
for (const d of readdirSync(join(root, 'packages'))) {
  const f = join(root, 'packages', d, 'package.json');
  if (!existsSync(f)) continue;
  const j = JSON.parse(readFileSync(f, 'utf8'));
  if (j.private || !j.scripts?.build) continue;
  pkgs.set(j.name, { dir: join(root, 'packages', d), deps: Object.keys(j.dependencies ?? {}).filter((n) => n.startsWith('@gdrjs/')) });
}
const only = process.argv.slice(2);
const done = new Set(), order = [];
const visit = (n, stack = []) => {
  if (done.has(n) || !pkgs.has(n)) return;
  if (stack.includes(n)) throw new Error('dependency cycle: ' + [...stack, n].join(' → '));
  for (const d of pkgs.get(n).deps) visit(d, [...stack, n]);
  done.add(n); order.push(n);
};
for (const n of only.length ? only : [...pkgs.keys()].sort()) visit(n);
for (const n of order) execSync('npm run build', { cwd: pkgs.get(n).dir, stdio: 'inherit' });
console.log(`packages built: ${order.length}`);
