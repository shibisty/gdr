# @gdrjs/cstrike

Counter-Strike helpers shared by the CS game modules: weapon names and kinds, item definitions, round end reasons and the Source game events.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, Quake Live), without dependencies and without `eval` — in browsers, workers, MV3 extensions, Node, Deno and Bun.

## Install

```sh
npm install @gdrjs/cstrike @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/cstrike
```

## Usage

```ts
import { weaponKind } from '@gdrjs/cstrike';

weaponKind('ak47'); // 'rifle'
```

`@gdrjs/all` has every engine and game in `allEngines`.

## License

MIT
