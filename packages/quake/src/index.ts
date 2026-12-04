/**
 * Quake (1996) demos, `.dem`: NetQuake (protocol 15: the original game, its mission packs and the 2021 re-release's
 * bundled demos), FitzQuake (666) and RMQ (999) as written by modern ports. Players with names, frags and colours,
 * positions of everyone in view, the recording player's health, armour and weapon, deaths from the obituary messages,
 * chat, pickups, monsters killed and secrets found.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { quakeEngine } from '@gdrjs/quake';
 *
 * const replay = parseDemo(bytes, [quakeEngine]);
 * console.log(replay.info.map, replay.info.extra?.monsters);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { PROTOCOL, QuakeParser, demoStart, readInfo } from './parser';

export { QuakeParser, PROTOCOL, SVC, demoStart, readInfo, type QuakeEntity } from './parser';
export { obituary, QUAKE_OBITUARIES, type Obituary } from './obituary';

/** a .dem starts with the CD track line ("-1\n", " 2\n"), then a block length and the first server messages */
function sniff(head: Uint8Array): number {
  const s = demoStart(head);
  if (s < 2 || s + 17 > head.length) return 0;
  const len = new DataView(head.buffer, head.byteOffset + s).getInt32(0, true);
  if (len <= 0 || len > 65536) return 0;
  // the first message: svc_print (8) or svc_serverinfo (11) with the protocol number
  const c = head[s + 16];
  if (c === 11) {
    const v = new DataView(head.buffer, head.byteOffset + s + 17).getInt32(0, true);
    return v === PROTOCOL.NetQuake || v === PROTOCOL.Fitz || v === PROTOCOL.RMQ ? 1 : 0;
  }
  return c === 8 ? 0.8 : 0.3;
}

export const quakeEngine: DemoEngine = {
  id: 'quake',
  title: 'Quake',
  signature: '.dem (CD track line)',
  sniff,
  readInfo,
  parse: (data, opts = {}) => new QuakeParser(data, opts).run(opts),
};
export default quakeEngine;
