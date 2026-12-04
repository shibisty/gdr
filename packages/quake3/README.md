# @gdrjs/quake3

Quake III Arena and Team Arena demos (`.dm_66`, `.dm_67`, `.dm_68`): kills by means of death, shots, weapons, teams and team scores.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/quake3 @gdrjs/core @gdrjs/idtech3
# Deno / JSR
deno add jsr:@gdrjs/quake3
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { quake3Engine } from '@gdrjs/quake3';

const replay = parseDemo(bytes, [quake3Engine]);
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
