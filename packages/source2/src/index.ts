/**
 * Source 2 demos, `PBDEMS2`: snappy-compressed protobuf packets, flattened serializers, Huffman field paths, quantized
 * floats, entities and game events. Counter-Strike 2 is the game layer.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { source2Engine } from '@gdrjs/source2';
 *
 * const replay = parseDemo(bytes, [source2Engine]);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { createSource2Engine } from './engine';

export { createSource2Engine } from './engine';
export { Source2Parser, readS2Info, type Source2Game, type S2Entity, type S2Class, type S2PlayerInfo } from './parser';
export { buildSerializers, parseType, quantizedFloat, valueDecoder, type Field, type Serializer, type FieldType } from './fields';
export { FieldPath, readFieldPaths, readOp } from './fieldpath';
export { MSG, SAY_TEXT2 } from './proto';

/** the engine alone (header, entities); the CS2 layer is `@gdrjs/cs2` */
export const source2Engine: DemoEngine = createSource2Engine([]);
export default source2Engine;
