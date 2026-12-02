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
import { csgoGame } from './games/csgo';
import { cssGame } from './games/css';
import { genericSourceGame } from './games/generic';
import { createSource1Engine } from './engine';

export { createSource1Engine } from './engine';
export { Source1Parser, parsePlayerInfoCsgo, parsePlayerInfoOld, DemoCmd, SVC_CSGO, type Source1Game, type Entity, type PlayerInfo } from './parser';
export { readHeader, headerInfo, type S1Header } from './header';
export { PropType, SPROP, flattenClasses, type SendProp, type SendTable, type ServerClass, type FlatProp } from './sendtables';
export { csgoGame } from './games/csgo';
export { cssGame } from './games/css';
export { genericSourceGame } from './games/generic';

export const source1Games = [csgoGame, cssGame, genericSourceGame];
export const source1Engine: DemoEngine = createSource1Engine(source1Games);
export default source1Engine;
