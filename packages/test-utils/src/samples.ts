// Real demos for smoke tests: $GDR_SAMPLES or ../demo next to the repository (not in git). Tests skip missing files.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const dirs = [process.env.GDR_SAMPLES, join(root, 'samples'), join(root, '../demo'), join(root, '../../references/demo')].filter((d): d is string => !!d && existsSync(d));

function walk(d: string, depth = 0, out: string[] = []): string[] {
  if (depth > 5) return out;
  for (const n of readdirSync(d)) {
    if (n === '.git' || n === 'node_modules') continue;
    const p = join(d, n);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, depth + 1, out); else out.push(p);
  }
  return out;
}

let cache: string[] | null = null;
/** path of a sample whose file name matches (first found), or null */
export function samplePath(name: string | RegExp): string | null {
  cache ??= dirs.flatMap((d) => walk(d));
  const re = typeof name === 'string' ? new RegExp(`(^|[\\\\/])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : name;
  return cache.find((p) => re.test(p)) ?? null;
}

export function readSample(name: string | RegExp): Uint8Array | null {
  const p = samplePath(name);
  return p ? new Uint8Array(readFileSync(p)) : null;
}
