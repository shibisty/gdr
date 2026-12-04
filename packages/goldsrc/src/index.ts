/**
 * GoldSrc (Half-Life 1 engine) demos, `HLDEMO` (protocols 47 and 48): frames, svc messages, delta compression from
 * delta.lst, entities, user messages, events and sounds. The Counter-Strike 1.6 / Condition Zero game layer turns them
 * into kills, rounds, teams, the bomb, grenades and weapons on the ground; other mods get positions and the header.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { goldsrcEngine } from '@gdrjs/goldsrc';
 *
 * const replay = parseDemo(bytes, [goldsrcEngine]);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { createGoldSrcEngine } from './engine';

export { createGoldSrcEngine } from './engine';
export { GoldSrcParser, parseInfo, SVC, type Slot, type GoldSrcGame, type UserMessageDef } from './parser';
export { readHeader, readDirectory, headerInfo, FrameType, type HlHeader, type HlDirEntry } from './demo';
export { readDelta, readDeltaDescription, META_DELTA, type DeltaField, type DeltaTable, type DeltaState } from './delta';

/** all GoldSrc games known to the library */
/** the engine alone: demo header, players and positions of any GoldSrc game; game layers (`@gdrjs/cs16`) add the rest */
export const goldsrcEngine: DemoEngine = createGoldSrcEngine([]);
export default goldsrcEngine;
