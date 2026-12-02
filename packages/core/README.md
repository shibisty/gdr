# @gdrjs/core

The core: the replay model, the engine registry, archive unpacking and the low-level readers (bits, bytes, protobuf, snappy, bzip2) the engines share.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript readers for GoldSrc, Source 1 and Source 2 demos, without
dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/core
```

## Usage

```ts
import { parseDemo, unpackDemo, frameAt, inventoryAt, PF } from '@gdrjs/core';
import { allEngines } from '@gdrjs/all';

const { data } = await unpackDemo(bytes, 'match.dem.bz2');
const replay = parseDemo(data, allEngines, { sampleRate: 8 });

// where everyone is 90 seconds in
const i = frameAt(replay.frames, 90);
for (const p of replay.players) {
  const tr = replay.tracks[p.id]!;
  if (tr.flags[i]! & PF.Alive) console.log(p.name, tr.x[i], tr.y[i], tr.z[i], tr.hp[i]);
}
```

## Packages

| Package | What |
|---|---|
| [`@gdrjs/core`](https://github.com/shibisty/gdr/tree/main/packages/core) | replay model, registry, readers |
| [`@gdrjs/goldsrc`](https://github.com/shibisty/gdr/tree/main/packages/goldsrc) | GoldSrc (Half-Life 1 engine) demos, `HLDEMO` protocols 47/48 |
| [`@gdrjs/source1`](https://github.com/shibisty/gdr/tree/main/packages/source1) | Source engine demos, `HL2DEMO` |
| [`@gdrjs/source2`](https://github.com/shibisty/gdr/tree/main/packages/source2) | Source 2 demos, `PBDEMS2` |
| [`@gdrjs/all`](https://github.com/shibisty/gdr/tree/main/packages/all) | Every engine in one list (`allEngines`) with `@gdrjs/core` re-exported |

Documentation: [the root README](https://github.com/shibisty/gdr#readme) and [the API on JSR](https://jsr.io/@gdrjs/core/doc). License: MIT.
