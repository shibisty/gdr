// HL2DEMO header (1072 bytes) and frame commands.

import { ByteReader, DemoError, type DemoInfo } from '@gdrjs/core';

export const HEADER_SIZE = 1072;

export interface S1Header {
  demoProtocol: number;
  netProtocol: number;
  server: string;
  client: string;
  map: string;
  gameDir: string;
  time: number;
  ticks: number;
  frames: number;
  signonLength: number;
}

export function readHeader(data: Uint8Array): S1Header {
  if (data.length < HEADER_SIZE) throw new DemoError('HL2DEMO: file is too short', 'format');
  const r = new ByteReader(data);
  if (r.fixedString(8) !== 'HL2DEMO') throw new DemoError('not an HL2DEMO file', 'format');
  return {
    demoProtocol: r.i32(), netProtocol: r.i32(),
    server: r.fixedString(260), client: r.fixedString(260), map: r.fixedString(260), gameDir: r.fixedString(260),
    time: r.f32(), ticks: r.i32(), frames: r.i32(), signonLength: r.i32(),
  };
}

export const S1_GAMES: Record<string, string> = {
  csgo: 'csgo', cstrike: 'css', tf: 'tf2', hl2: 'hl2', episodic: 'hl2ep1', ep2: 'hl2ep2', portal: 'portal', portal2: 'portal2',
  left4dead: 'l4d', left4dead2: 'l4d2', dod: 'dods', hl2mp: 'hl2dm', garrysmod: 'gmod', insurgency: 'insurgency', nmrih: 'nmrih',
};

export function headerInfo(h: S1Header): DemoInfo {
  const dir = h.gameDir.toLowerCase();
  return {
    engine: 'source1',
    format: 'HL2DEMO',
    game: S1_GAMES[dir] ?? dir,
    gameDir: h.gameDir,
    map: h.map,
    server: h.server,
    client: h.client,
    demoProtocol: h.demoProtocol,
    netProtocol: h.netProtocol,
    duration: h.time > 0 && h.time < 1e6 ? h.time : 0,
    ticks: h.ticks,
    frames: h.frames,
    tickRate: h.time > 0 ? Math.round(h.ticks / h.time) : 0,
    hltv: /^(GOTV|SourceTV)/i.test(h.client) || undefined,
  };
}
