/**
 * Quake II demos, `.dm2`: protocol 26 (v3.0–3.05) and 34 (3.14 and later, The Reckoning, Ground Zero, most ports).
 * Players with names from the player skins, positions of everyone in view, the recording player's health, armour,
 * weapon and frags, deaths from the obituary messages, shots from muzzle flashes, chat and pickups.
 * The 2023 re-release records with its own protocol (2022) — not read yet.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { quake2Engine } from '@gdrjs/quake2';
 *
 * const replay = parseDemo(bytes, [quake2Engine]);
 * ```
 * @module
 */

import { DemoError, type DemoEngine } from '@gdrjs/core';
import { Quake2Parser, SVC, readInfo } from './parser';

export { Quake2Parser, SVC, CS, q2string, readInfo, type Q2Entity, type Q2PlayerState } from './parser';
export { QUAKE2_OBITUARIES } from './obituary';

/** the first block starts with svc_serverdata (12) and the protocol number */
function sniff(head: Uint8Array): number {
  if (head.length < 9) return 0;
  const dv = new DataView(head.buffer, head.byteOffset);
  const len = dv.getInt32(0, true);
  if (len <= 0 || len > 0x40000 || head[4] !== SVC.serverdata) return 0;
  const v = dv.getInt32(5, true);
  return v === 34 || v === 26 || v === 31 || v === 32 ? 1 : v === 2022 || v === 2023 ? 0.9 : 0;
}

export const quake2Engine: DemoEngine = {
  id: 'quake2',
  title: 'Quake II',
  signature: '.dm2 (svc_serverdata)',
  sniff,
  readInfo,
  parse: (data, opts = {}) => {
    const v = data.length > 9 ? new DataView(data.buffer, data.byteOffset).getInt32(5, true) : 0;
    if (v === 2022 || v === 2023) throw new DemoError(`Quake II re-release demos (protocol ${v}) are not supported yet`, 'unsupported');
    return new Quake2Parser(data, opts).run(opts);
  },
};
export default quake2Engine;
