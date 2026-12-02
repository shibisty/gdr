// Publishing metadata in every public package.json: author, license, links to the repository, keywords, files, access.
// The repository address comes from the root package.json ("repository"); run after adding a package or moving the repo.
//   node scripts/package-meta.mjs          write
//   node scripts/package-meta.mjs --check  fail if a package.json is out of date
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const check = process.argv.includes('--check');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const repo = rootPkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, ''); // https://github.com/<owner>/<name>
const stale = [];
const KEYS = ['demo', 'dem', 'replay', 'parser', 'counter-strike', 'cs2', 'csgo', 'goldsrc', 'source-engine', 'hltv', 'gotv'];

for (const dir of readdirSync(join(root, 'packages')).sort()) {
  const file = join(root, 'packages', dir, 'package.json');
  if (!existsSync(file)) continue;
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  if (pkg.private) continue;
  const own = (pkg.keywords ?? []).filter((k) => !KEYS.includes(k) && k !== 'gdr');
  // a fixed key order keeps the files readable and the diff small
  const out = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    keywords: ['gdr', ...KEYS, ...own],
    license: rootPkg.license,
    author: rootPkg.author,
    homepage: `${repo}/tree/main/packages/${dir}#readme`,
    repository: { type: 'git', url: `git+${repo}.git`, directory: `packages/${dir}` },
    bugs: { url: `${repo}/issues` },
    funding: rootPkg.funding,
    type: 'module',
    sideEffects: false,
    engines: { node: rootPkg.engines.node },
    exports: pkg.exports,
    main: pkg.main,
    types: pkg.types,
    files: ['dist', 'README.md', 'LICENSE'],
    scripts: pkg.scripts,
    dependencies: pkg.dependencies,
    devDependencies: pkg.devDependencies,
    publishConfig: { access: 'public' },
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  const text = JSON.stringify(out, null, 2) + '\n';
  if (readFileSync(file, 'utf8') === text) continue;
  if (check) stale.push(file); else writeFileSync(file, text);
}
if (stale.length) { console.error('package.json out of date, run `npm run meta`:\n  ' + stale.join('\n  ')); process.exit(1); }
console.log(check ? 'package metadata checked' : 'package metadata written');
