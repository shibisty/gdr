# @gdrjs/quake

Quake (1996) demos, `.dem`: NetQuake protocol 15 (the original game, its mission packs and the demos of the 2021 re-release), FitzQuake 666 and RMQ 999. Names, frags and colours, positions, the recording player's health, armour and weapon, deaths from obituaries, CTF flags, chat, pickups, monsters and secrets.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/quake @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/quake
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { quakeEngine } from '@gdrjs/quake';

const replay = parseDemo(bytes, [quakeEngine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
