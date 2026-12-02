// Shared by the publishing scripts: the public packages in dependency order.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url)); // not .pathname: on Windows that gives /C:/…
export const SCOPE = 'gdrjs';
export const isWin = process.platform === 'win32';

/** @returns {{ name: string, short: string, dir: string, version: string, description: string, deps: string[] }[]} */
export function packages() {
  const pkgs = new Map();
  for (const d of readdirSync(join(root, 'packages')).sort()) {
    const f = join(root, 'packages', d, 'package.json');
    if (!existsSync(f)) continue;
    const j = JSON.parse(readFileSync(f, 'utf8'));
    if (j.private) continue;
    pkgs.set(j.name, {
      name: j.name, short: j.name.split('/')[1], dir: join(root, 'packages', d), version: j.version, description: j.description,
      deps: Object.keys(j.dependencies ?? {}).filter((n) => n.startsWith(`@${SCOPE}/`)),
    });
  }
  const order = [], seen = new Set();
  const visit = (n) => { if (seen.has(n) || !pkgs.has(n)) return; seen.add(n); for (const d of pkgs.get(n).deps) visit(d); order.push(pkgs.get(n)); };
  [...pkgs.keys()].forEach(visit);
  return order;
}
