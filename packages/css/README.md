# @gdrjs/css

Counter-Strike: Source on Source 1 (`HL2DEMO`, 2004 – today): players, rounds, grenades from projectiles, blindness.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/css @gdrjs/core @gdrjs/source1 @gdrjs/cstrike @gdrjs/csgo
# Deno / JSR
deno add jsr:@gdrjs/css
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { cssEngine } from '@gdrjs/css';

const replay = parseDemo(bytes, [cssEngine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
