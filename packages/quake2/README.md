# @gdrjs/quake2

Quake II demos, `.dm2`: protocols 26, 31/32 and 34 (v3.0 to 3.20, The Reckoning, Ground Zero) and the 2023 re-release (KEX, protocol 2022). Names from player skins, positions, the recording player's health, armour, weapon and frags, deaths from obituaries (localized death messages in the re-release), shots from muzzle flashes.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/quake2 @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/quake2
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { quake2Engine } from '@gdrjs/quake2';

const replay = parseDemo(bytes, [quake2Engine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
