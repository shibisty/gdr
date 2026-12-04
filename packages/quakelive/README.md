# @gdrjs/quakelive

Quake Live demos (`.dm_73`, `.dm_90`, `.dm_91`): kills by means of death, shots, weapons, health and armour, teams, scores and the Quake Live game types.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/quakelive @gdrjs/core @gdrjs/idtech3
# Deno / JSR
deno add jsr:@gdrjs/quakelive
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { quakeLiveEngine } from '@gdrjs/quakelive';

const replay = parseDemo(bytes, [quakeLiveEngine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
