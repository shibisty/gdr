# @gdrjs/csgo

Counter-Strike: Global Offensive on Source 1 (`HL2DEMO`, protobuf): players, teams, rounds, money, inventory, grenades, shots, blindness, stance.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/csgo @gdrjs/core @gdrjs/source1 @gdrjs/cstrike
# Deno / JSR
deno add jsr:@gdrjs/csgo
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { csgoEngine } from '@gdrjs/csgo';

const replay = parseDemo(bytes, [csgoEngine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
