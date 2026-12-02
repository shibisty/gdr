// What users get from npm: packs every public package, unpacks the tarballs into a temporary node_modules and checks
//   1) every export loads in plain Node (no TypeScript sources, no workspace links);
//   2) the declarations type-check for a consumer with moduleResolution nodenext and bundler (no skipLibCheck).
// Run after `npm run build`; part of `npm run release`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isWin, packages, root } from './lib.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'gdr-pack-'));
const npm = isWin ? 'npm.cmd' : 'npm';
const list = packages();
const specs = [];
try {
  for (const p of list) {
    const out = execFileSync(npm, ['pack', '--json', '--pack-destination', tmp], { cwd: p.dir, encoding: 'utf8', shell: isWin });
    const file = JSON.parse(out)[0].filename;
    const dest = join(tmp, 'node_modules', ...p.name.split('/'));
    mkdirSync(dest, { recursive: true });
    execFileSync('tar', ['-xzf', join(tmp, file), '-C', dest, '--strip-components=1']);
    const pkg = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'));
    for (const key of Object.keys(pkg.exports)) specs.push(key === '.' ? p.name : `${p.name}/${key.slice(2)}`);
  }
  // 1) runtime: import each export from the unpacked packages
  writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
  const lines = specs.map((s, i) => `import * as m${i} from '${s}'; if (!Object.keys(m${i}).length) throw new Error('${s}: no exports');`);
  writeFileSync(join(tmp, 'run.mjs'), lines.join('\n') + `\nconsole.log('runtime: ${specs.length} exports load');\n`);
  execFileSync(process.execPath, [join(tmp, 'run.mjs')], { cwd: tmp, stdio: 'inherit' });
  // 2) types, as a user project sees them
  writeFileSync(join(tmp, 'use.ts'), specs.map((s, i) => `import * as m${i} from '${s}';\nexport const k${i}: string[] = Object.keys(m${i});`).join('\n') + '\n');
  const tsc = createRequire(join(root, 'package.json')).resolve('typescript/bin/tsc');
  for (const [mod, res] of [['nodenext', 'nodenext'], ['esnext', 'bundler']]) {
    // no @types at all: the packages must not need Node's types
    writeFileSync(join(tmp, 'tsconfig.json'), JSON.stringify({ compilerOptions: { noEmit: true, strict: true, target: 'es2022', lib: ['es2022', 'dom'], types: [], module: mod, moduleResolution: res }, files: ['use.ts'] }));
    execFileSync(process.execPath, [tsc, '-p', join(tmp, 'tsconfig.json')], { cwd: tmp, stdio: 'inherit' });
    console.log(`types: ok with moduleResolution ${res}`);
  }
  console.log(`pack check passed: ${list.length} packages`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
