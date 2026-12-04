# @gdrjs/cs16

Counter-Strike 1.6 and Condition Zero on GoldSrc (`HLDEMO`): kills, rounds, money, the bomb, grenades, weapons on the ground, shots, stance; player-recorded (POV) demos too.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/cs16 @gdrjs/core @gdrjs/goldsrc @gdrjs/cstrike
# Deno / JSR
deno add jsr:@gdrjs/cs16
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { cs16Engine } from '@gdrjs/cs16';

const replay = parseDemo(bytes, [cs16Engine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
