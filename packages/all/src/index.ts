/**
 * Every gdr engine in one list (`allEngines`: GoldSrc, Source 1, Source 2), with everything from `@gdrjs/core`
 * re-exported, so one import is enough.
 *
 * @example
 * ```ts
 * import { allEngines, parseDemo, unpackDemo } from '@gdrjs/all';
 *
 * const { data } = await unpackDemo(bytes, 'match.dem.gz');
 * const replay = parseDemo(data, allEngines);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { cs16Game } from '@gdrjs/cs16';
import { csgoGame } from '@gdrjs/csgo';
import { cssGame } from '@gdrjs/css';
import { cs2Game } from '@gdrjs/cs2';
import { createGoldSrcEngine } from '@gdrjs/goldsrc';
import { createSource1Engine, genericSourceGame } from '@gdrjs/source1';
import { createSource2Engine } from '@gdrjs/source2';
import { quakeEngine } from '@gdrjs/quake';
import { quakeWorldEngine } from '@gdrjs/quakeworld';
import { quake2Engine } from '@gdrjs/quake2';
import { createIdTech3Engine } from '@gdrjs/idtech3';
import { quake3Games } from '@gdrjs/quake3';
import { quakeLiveGame } from '@gdrjs/quakelive';

/** one engine per demo format with every game layer it can carry (the game is picked by the demo's game folder) */
export const goldsrcEngine: DemoEngine = createGoldSrcEngine([cs16Game]);
export const source1Engine: DemoEngine = createSource1Engine([csgoGame, cssGame, genericSourceGame]);
export const source2Engine: DemoEngine = createSource2Engine([cs2Game]);
export { quakeEngine, quakeWorldEngine, quake2Engine };
/** Quake III Arena, Team Arena and Quake Live share the id Tech 3 format: one engine, the game is picked by protocol and server info */
export const idtech3Engine: DemoEngine = createIdTech3Engine([...quake3Games, quakeLiveGame]);
export const allEngines: readonly DemoEngine[] = [goldsrcEngine, source1Engine, source2Engine, quakeEngine, quakeWorldEngine, quake2Engine, idtech3Engine];
export * from '@gdrjs/core';
export * from '@gdrjs/cstrike';
