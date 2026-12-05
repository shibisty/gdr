/**
 * id Tech 3 demos: Quake III Arena and Team Arena (`.dm_66`, `.dm_67`, `.dm_68`) and Quake Live (`.dm_73`, `.dm_90`,
 * `.dm_91`). The engine layer reads the Huffman-coded server messages, the gamestate (configstrings, baselines) and the
 * snapshots (playerState and entity deltas by the protocol's field tables). Game modules give the meaning of event,
 * weapon and means-of-death numbers: `@gdrjs/quake3`, `@gdrjs/quakelive`.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { quake3Game } from '@gdrjs/quake3';
 * import { quakeLiveGame } from '@gdrjs/quakelive';
 * import { createIdTech3Engine } from '@gdrjs/idtech3';
 *
 * const replay = parseDemo(bytes, [createIdTech3Engine([quake3Game, quakeLiveGame])]);
 * ```
 * @module
 */

import type { DemoEngine, DemoInfo } from '@gdrjs/core';
import { IdTech3Parser, SVC, type IdTech3Game } from './parser';
import { Q3Msg } from './msg';

export { IdTech3Parser, SVC, ET, parseInfoString, stripColors, baseInfo, type IdTech3Game, type State } from './parser';
export { Q3Msg } from './msg';
export { Q3_EVENTS, QL_EVENTS, Q3_ITEMS, QL_ITEMS, FIRE_SOUND, IMPACT_SOUND, EVENT_SOUND, itemName, type EvKind } from './sounds';
export { fieldsFor, ENTITY_Q3, ENTITY_QL73, ENTITY_QL90, ENTITY_QL91, PLAYER_Q3, PLAYER_QL90, PLAYER_QL91, type NetField } from './fields';
export { HUFF_CODES } from './huffman';

/** the first block: sequence, length, then (Huffman-coded) the reliable acknowledge and svc_gamestate */
function sniff(head: Uint8Array): number {
  if (head.length < 16) return 0;
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const len = dv.getInt32(4, true);
  if (len <= 4 || len > 0x40000) return 0;
  try {
    const m = new Q3Msg(head, 8, Math.min(head.length, 8 + len));
    m.i32();
    return m.u8() === SVC.gamestate ? 0.9 : 0;
  } catch { return 0; }
}

export function createIdTech3Engine(games: readonly IdTech3Game[]): DemoEngine {
  return {
    id: 'idtech3',
    title: 'id Tech 3 (Quake III, Quake Live)',
    signature: '.dm_68 / .dm_73 / .dm_90 / .dm_91',
    sniff,
    readInfo(data): DemoInfo {
      // the gamestate of the first message has the server info: parse just that block
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const len = dv.getInt32(4, true);
      const p = new IdTech3Parser(data.subarray(0, 8 + len), games);
      const rep = p.run();
      return { ...rep.info, duration: 0 };
    },
    parse: (data, opts = {}) => new IdTech3Parser(data, games, 0, opts).run(opts),
  };
}

/** the engine alone: positions and names; kills need a game module */
export const idtech3Engine: DemoEngine = createIdTech3Engine([]);
export default idtech3Engine;
