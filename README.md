# gdr — Game Demo Reader

Readers for **GoldSrc**, **Source 1** and **Source 2** demo files in TypeScript: no dependencies, no `eval`, no code
generation — they run in browsers, Web Workers, MV3 browser extensions, Node, Deno and Bun. A demo becomes a **replay**:
players, per-tick tracks (position, view angles, health, armor, money, weapon, stance), events (kills, damage, bomb,
grenades, flash blindness, shots, chat), rounds with winners and reasons, thrown grenades with their paths, weapons on the
ground, inventories and footsteps.

Published as `@gdrjs/*` on [npm](https://www.npmjs.com/org/gdrjs) and [JSR](https://jsr.io/@gdrjs).

| Package | What is inside | Game layers |
|---|---|---|
| [`@gdrjs/core`](packages/core) | replay model, engine registry, zip/gz/bz2 unpacking, bit/byte readers, protobuf, snappy, bzip2 | — |
| [`@gdrjs/goldsrc`](packages/goldsrc) | `HLDEMO`: frames, svc messages, delta compression (delta.lst), entities, user messages, events | `@gdrjs/goldsrc/cs16` |
| [`@gdrjs/source1`](packages/source1) | `HL2DEMO`: CS:GO (protobuf) and the older branches (CS:S, TF2, HL2, Portal, L4D): send tables, entities, string tables, game events | `@gdrjs/source1/csgo`, `@gdrjs/source1/css` |
| [`@gdrjs/source2`](packages/source2) | `PBDEMS2`: snappy, flattened serializers, Huffman field paths, quantized floats, entities, events | `@gdrjs/source2/cs2` |
| [`@gdrjs/all`](packages/all) | every engine in one list, `allEngines`, with `@gdrjs/core` re-exported | — |

## Install

```sh
npm install @gdrjs/all
deno add jsr:@gdrjs/all
```

Only one engine is needed? Install it with `@gdrjs/core` (for example `@gdrjs/source2` for CS2) — smaller bundles.

## Usage

```ts
import { allEngines, parseDemo, unpackDemo } from '@gdrjs/all';

const { data } = await unpackDemo(bytes, 'match.dem.bz2'); // .dem, .zip, .gz, .bz2
const replay = parseDemo(data, allEngines, { sampleRate: 8, onProgress: (done, total) => {} });

replay.info;      // game, map, server, duration, tick rate, protocols
replay.players;   // names, SteamIDs, teams
replay.frames;    // sample times (sampleRate per second)
replay.tracks;    // per player and sample: x/y/z, yaw/pitch, hp, armor, money, weapon, PF flags (alive, bomb, ducking, in the air…)
replay.events;    // kills, damage, rounds, bomb, grenades, blindness, shots, chat
replay.rounds;    // start, end, winner, reason, score
replay.grenades;  // thrown grenades with their flight paths and effect times
replay.items;     // weapons on the ground
replay.inventory; // per player: inventory changes (CS:GO, CS2, CS:S)
replay.steps;     // footsteps, jumps and landings (time, player, kind), derived from movement
```

Large demos are best parsed in a Web Worker: `parseDemo` is synchronous, reports progress and can be stopped with an
`AbortSignal`.

## Tested on real demos

| Demo | Result |
|---|---|
| CS 1.6 HLTV, 2006 (de_nuke, protocol 47, zipped) | 10 players, 103 kills, 17 rounds, positions, bomb, grenades |
| CS 1.6 HLTV, 2008 (de_inferno, 47 min) | 204 kills, 32 rounds with the score |
| Half-Life POV (boot_camp, protocol 48) | header, player, position |
| CS:GO GOTV (de_mirage) | 10 players + bots, 96 kills, 10 rounds, teams, weapons, money, blindness |
| CS:GO FACEIT 2018 (de_inferno, 260 MB, 128 tick) | 30 rounds, 226 kills, ~20 s |
| CS2 SourceTV (de_mirage) | 10 players, 73 kills, 10 rounds, positions, weapons, inventory |
| CS:S SourceTV, 2008 (de_dust2, net protocol 7, 1 h 35 min) | 16 players, 408 kills, 65 rounds, ~6 s |
| TF2 (2024+) and Portal SteamPipe | entities without errors, player position |

## Development

```sh
npm install
npm test            # unit tests + real demos from ../demo or $GDR_SAMPLES (missing files are skipped)
npm run typecheck
npm run build       # dist of every package: per-file ES modules + .d.ts
npm run peek -- <file.dem> [--rate 8] [--events 20] [--json out.json]
```

Inside the monorepo (and in apps that link it from source) the `gdr-source` export condition points at the TypeScript
sources, so nothing needs to be built first.

## Publishing

One version for all packages; npm gets the built `dist`, JSR gets the TypeScript sources (`deno.json` files are
generated from `package.json`).

```sh
npm run version:set -- 0.2.0   # every package.json, @gdrjs/* ranges, metadata, deno.json
npm install                    # refresh the lock file

# npm (organization gdrjs; `npm login` first)
npm run release:dry            # build, metadata check, pack check, npm publish --dry-run
npm run release                # typecheck, tests, build, checks, publish (add -- --otp=123456 with 2FA)

# JSR (scope @gdrjs)
npm run jsr:dry                # deno publish --dry-run per package
npm run jsr:publish            # typecheck, tests, publish per package in dependency order (deno asks to confirm in the browser)
JSR_TOKEN=… npm run jsr:meta   # once: description, README source, runtimes, GitHub link on jsr.io

npm run publish:all            # npm, then JSR
```

- `npm run pack:check` installs the packed tarballs in a temporary folder and checks that every export loads in Node and
  type-checks with `moduleResolution` `nodenext` and `bundler`.
- Versions already in a registry are skipped, so a failed run can simply be started again.
- GitHub Actions (`.github/workflows/publish.yml`, on a `v*` tag or by hand): npm with provenance (secret `NPM_TOKEN`),
  JSR through OIDC (each package linked to the repository on jsr.io — `npm run jsr:meta` does it).

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), plans — [docs/ROADMAP.md](docs/ROADMAP.md) (in Russian).

Format references used (the code is written from scratch): py-goldsrc-demo / hldemo-rs (HLDEMO frames), demoinfo (CS:GO),
Python-demoparser (CS:GO protobuf), demoparser (CS2), UntitledParser (old Source branches).

## License

MIT
