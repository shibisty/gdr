# @gdrjs/cs2

Counter-Strike 2 on Source 2 (`PBDEMS2`): players, rounds, money, inventory, grenades, shots, blindness, stance.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/cs2 @gdrjs/core @gdrjs/source2 @gdrjs/cstrike
# Deno / JSR
deno add jsr:@gdrjs/cs2
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { cs2Engine } from '@gdrjs/cs2';

const replay = parseDemo(bytes, [cs2Engine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
