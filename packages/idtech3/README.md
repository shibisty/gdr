# @gdrjs/idtech3

id Tech 3 demo engine: the Huffman-coded server messages, gamestate and snapshots of Quake III Arena / Team Arena (`.dm_66`–`.dm_68`) and Quake Live (`.dm_73`, `.dm_90`, `.dm_91`). Game modules (`@gdrjs/quake3`, `@gdrjs/quakelive`) give the meaning of events, weapons and means of death.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/idtech3 @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/idtech3
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { createIdTech3Engine } from '@gdrjs/idtech3';
import { quake3Games } from '@gdrjs/quake3';
import { quakeLiveGame } from '@gdrjs/quakelive';

const replay = parseDemo(bytes, [createIdTech3Engine([...quake3Games, quakeLiveGame])]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
