# @gdrjs/quakeworld

QuakeWorld demos: `.mvd` (multi-view demos recorded by mvdsv servers: every player's position, view, health, armour and weapon) and `.qwd` (client demos). Protocol 28 with the FTE and MVD extensions. Frags from the scoreboard, deaths from the KTX / KTPro death messages and the players' death state (team kills), red / blue teams in CTF, flag events, chat.

Checked against the servers' own statistics (ktxstats): frags and deaths of duel, 4on4 and CTF demos match.

Part of **[gdr — Game Demo Reader](https://github.com/shibisty/gdr)**: TypeScript demo readers for the Valve engines (GoldSrc, Source 1, Source 2) and id Tech (Quake 1–3, QuakeWorld, Quake Live), without dependencies and without `eval`.

## Install

```sh
npm install @gdrjs/quakeworld @gdrjs/core
# Deno / JSR
deno add jsr:@gdrjs/quakeworld
```

## Usage

```ts
import { parseDemo } from '@gdrjs/core';
import { quakeWorldEngine } from '@gdrjs/quakeworld';

const replay = parseDemo(bytes, [quakeWorldEngine]);
```

## License

MIT
