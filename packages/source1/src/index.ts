/**
 * Source engine demos, `HL2DEMO`: CS:GO (protobuf messages) and the older branches without protobuf (CS:S from 2008 on,
 * TF2, HL2, Portal, L4D): send tables, entities, string tables (LZSS / snappy), game events, user messages.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { source1Engine } from '@gdrjs/source1';
 *
 * const replay = parseDemo(bytes, [source1Engine]);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { genericSourceGame } from './games/generic';
import { createSource1Engine } from './engine';

export { createSource1Engine } from './engine';
export { Source1Parser, parsePlayerInfoCsgo, parsePlayerInfoOld, DemoCmd, SVC_CSGO, type Source1Game, type Entity, type PlayerInfo } from './parser';
export { readHeader, headerInfo, type S1Header } from './header';
export { PropType, SPROP, flattenClasses, type SendProp, type SendTable, type ServerClass, type FlatProp } from './sendtables';
export { registerPlayer, slotPlayer, userPlayer, vec } from './players';
export { genericSourceGame } from './games/generic';

/** the engine with the generic layer only (positions, health, teams, deaths of any Source game); CS layers: `@gdrjs/csgo`, `@gdrjs/css` */
export const source1Engine: DemoEngine = createSource1Engine([genericSourceGame]);
export default source1Engine;
