// HLDEMO container: header, directory and frames (Half-Life 1 engine demos: HL, CS 1.6, CZ, DoD, TFC...).

import { ByteReader, DemoError, type DemoInfo } from '@gdrjs/core';

export const HEADER_SIZE = 544;
export const NETMSG_INFO_SIZE = 436;

export interface HlHeader {
  demoProtocol: number;
  netProtocol: number;
  map: string;
  gameDir: string;
  mapCrc: number;
  dirOffset: number;
}

export interface HlDirEntry {
  type: number;
  title: string;
  flags: number;
  cdTrack: number;
  time: number;
  frames: number;
  offset: number;
  length: number;
}

export const FrameType = {
  NetMsgStart: 0, NetMsg: 1, DemoStart: 2, ConsoleCommand: 3, ClientData: 4, NextSection: 5,
  Event: 6, WeaponAnim: 7, Sound: 8, DemoBuffer: 9,
} as const;

export function readHeader(data: Uint8Array): HlHeader {
  const r = new ByteReader(data);
  if (data.length < HEADER_SIZE) throw new DemoError('HLDEMO: file is too short', 'format');
  const magic = r.fixedString(8);
  if (magic !== 'HLDEMO') throw new DemoError('not an HLDEMO file', 'format');
  return {
    demoProtocol: r.i32(),
    netProtocol: r.i32(),
    map: r.fixedString(260),
    gameDir: r.fixedString(260),
    mapCrc: r.u32(),
    dirOffset: r.u32(),
  };
}

export function readDirectory(data: Uint8Array, h: HlHeader): HlDirEntry[] | null {
  if (h.dirOffset < HEADER_SIZE || h.dirOffset + 4 > data.length) return null;
  const r = new ByteReader(data, h.dirOffset);
  const n = r.i32();
  if (n < 1 || n > 1024 || h.dirOffset + 4 + n * 92 > data.length) return null;
  const out: HlDirEntry[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ type: r.i32(), title: r.fixedString(64), flags: r.i32(), cdTrack: r.i32(), time: r.f32(), frames: r.i32(), offset: r.i32(), length: r.i32() });
  }
  if (out.some((e) => e.offset < HEADER_SIZE || e.offset > data.length)) return null;
  return out;
}

export const GAMES: Record<string, string> = {
  cstrike: 'cs16', czero: 'czero', valve: 'hl1', dod: 'dod', tfc: 'tfc', gearbox: 'opfor', bshift: 'bshift', ricochet: 'ricochet', dmc: 'dmc',
};

export function headerInfo(data: Uint8Array): DemoInfo {
  const h = readHeader(data);
  const dir = readDirectory(data, h);
  const play = dir?.find((e) => e.type === 1) ?? dir?.[dir.length - 1];
  const duration = dir ? dir.reduce((s, e) => s + Math.max(0, e.time), 0) : 0;
  const frames = dir ? dir.reduce((s, e) => s + Math.max(0, e.frames), 0) : 0;
  return {
    engine: 'goldsrc',
    format: 'HLDEMO',
    game: GAMES[h.gameDir.toLowerCase()] ?? h.gameDir,
    gameDir: h.gameDir,
    map: h.map,
    server: '',
    client: '',
    demoProtocol: h.demoProtocol,
    netProtocol: h.netProtocol,
    duration,
    ticks: frames,
    frames,
    tickRate: duration > 0 && play ? Math.round(play.frames / Math.max(play.time, 1e-3)) : 0,
    ...(h.mapCrc ? { mapCrc: h.mapCrc >>> 0 } : {}),
    extra: { directory: dir ? dir.map((e) => e.title || String(e.type)).join(', ') : 'broken' },
  };
}

