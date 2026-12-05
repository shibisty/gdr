/**
 * QuakeWorld demos: `.mvd` (recorded by the server, every player's view: mvdsv, KTX) and `.qwd` (recorded by a client).
 * Protocol 28 with the FTE and MVD extensions of modern servers. Players with names and teams, positions and view
 * angles of everyone, health, armour and weapons (MVD stats of every player), frags, deaths from the KTX / KTPro
 * death messages, CTF flags, chat.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { quakeWorldEngine } from '@gdrjs/quakeworld';
 *
 * const replay = parseDemo(bytes, [quakeWorldEngine]);
 * ```
 * @module
 */

import type { DemoEngine, DemoInfo } from '@gdrjs/core';
import { QuakeWorldParser } from './parser';

export { QuakeWorldParser, DEM, SVC, qwText, baseInfo } from './parser';
export { QW_OBITUARIES } from './obituary';

/** MVD: u8 time, a command (dem_all / dem_read…), a length and svc_serverdata first */
export function isMvd(head: Uint8Array): boolean {
  if (head.length < 8) return false;
  const c = head[1]! & 7;
  if (c < 1 || c > 6 || c === 2) return false;
  const len = new DataView(head.buffer, head.byteOffset).getInt32(2, true);
  return len > 0 && len < 1 << 20 && head[6] === 11;
}

/** QWD: f32 time, then dem_cmd / dem_read / dem_set */
function isQwd(head: Uint8Array): boolean {
  if (head.length < 9) return false;
  const dv = new DataView(head.buffer, head.byteOffset);
  const t = dv.getFloat32(0, true), c = head[4]!;
  if (!Number.isFinite(t) || t < 0 || t > 1e6 || c > 2) return false;
  if (c === 1) { const len = dv.getInt32(5, true); return len > 0 && len < 1 << 16; }
  return true;
}

function sniff(head: Uint8Array): number {
  if (isMvd(head)) return 0.95;
  return isQwd(head) ? 0.35 : 0;
}

export const quakeWorldEngine: DemoEngine = {
  id: 'quakeworld',
  title: 'QuakeWorld',
  signature: '.mvd / .qwd',
  sniff,
  readInfo(data): DemoInfo {
    // the first few kilobytes hold the server data, the model list and the server info
    const p = new QuakeWorldParser(data.subarray(0, Math.min(data.length, 1 << 16)), isMvd(data));
    const rep = p.run();
    return { ...rep.info, duration: 0 };
  },
  parse: (data, opts = {}) => new QuakeWorldParser(data, isMvd(data), opts).run(opts),
};
export default quakeWorldEngine;
