# @gdrjs/all

Every engine in one list (`allEngines`) with `@gdrjs/core` re-exported: the one import an application needs.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript readers for GoldSrc, Source 1 and Source 2 demos, without
dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/all
# Deno / JSR
deno add jsr:@gdrjs/all
```

## Usage

```ts
import { allEngines, parseDemo, unpackDemo } from '@gdrjs/all';

const bytes = new Uint8Array(await (await fetch('match.dem.gz')).arrayBuffer());
const { data } = await unpackDemo(bytes, 'match.dem.gz'); // .dem, .zip, .gz, .bz2
const replay = parseDemo(data, allEngines, { sampleRate: 8, onProgress: (done, total) => {} });
```

## Packages

| Package | What |
|---|---|
| [`@gdrjs/core`](https://github.com/shibisty/gdr/tree/main/packages/core) | replay model, registry, readers |
| [`@gdrjs/goldsrc`](https://github.com/shibisty/gdr/tree/main/packages/goldsrc) | GoldSrc (Half-Life 1 engine) demos, `HLDEMO` protocols 47/48 |
| [`@gdrjs/source1`](https://github.com/shibisty/gdr/tree/main/packages/source1) | Source engine demos, `HL2DEMO` |
| [`@gdrjs/source2`](https://github.com/shibisty/gdr/tree/main/packages/source2) | Source 2 demos, `PBDEMS2` |
| [`@gdrjs/all`](https://github.com/shibisty/gdr/tree/main/packages/all) | Every engine in one list (`allEngines`) with `@gdrjs/core` re-exported |

Documentation: [the root README](https://github.com/shibisty/gdr#readme) and [the API on JSR](https://jsr.io/@gdrjs/all/doc). License: MIT.
