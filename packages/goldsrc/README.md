# @gdrjs/goldsrc

GoldSrc (Half-Life 1 engine) demos, `HLDEMO` protocols 47/48: Counter-Strike 1.6 and Condition Zero in full (kills, rounds, money, the bomb, grenades, weapons on the ground, shots, stance); positions and the header for Half-Life and other mods.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript readers for GoldSrc, Source 1 and Source 2 demos, without
dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/goldsrc @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/goldsrc jsr:@gdrjs/core
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { goldsrcEngine } from '@gdrjs/goldsrc';

const replay = parseDemo(bytes, [goldsrcEngine]);
```

The engine alone gives players, positions and the header; the Counter-Strike game modules are `@gdrjs/cs16` (or take `allEngines` from `@gdrjs/all`).

## Packages

| Package | What |
|---|---|
| [`@gdrjs/core`](https://github.com/shibisty/gdr/tree/main/packages/core) | replay model, registry, readers |
| [`@gdrjs/goldsrc`](https://github.com/shibisty/gdr/tree/main/packages/goldsrc) | GoldSrc (Half-Life 1 engine) demos, `HLDEMO` protocols 47/48 |
| [`@gdrjs/source1`](https://github.com/shibisty/gdr/tree/main/packages/source1) | Source engine demos, `HL2DEMO` |
| [`@gdrjs/source2`](https://github.com/shibisty/gdr/tree/main/packages/source2) | Source 2 demos, `PBDEMS2` |
| [`@gdrjs/all`](https://github.com/shibisty/gdr/tree/main/packages/all) | Every engine in one list (`allEngines`) with `@gdrjs/core` re-exported |

Documentation: [the root README](https://github.com/shibisty/gdr#readme) and [the API on JSR](https://jsr.io/@gdrjs/goldsrc/doc). License: MIT.
