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
import { goldsrcEngine } from '@gdrjs/goldsrc';
import { source1Engine } from '@gdrjs/source1';
import { source2Engine } from '@gdrjs/source2';

export { goldsrcEngine, source1Engine, source2Engine };
export const allEngines: readonly DemoEngine[] = [goldsrcEngine, source1Engine, source2Engine];
export * from '@gdrjs/core';
