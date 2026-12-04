// Map file versions: the CRC the engine computes for a BSP (CRC_MapFile) and how to compare it with a demo.

import type { DemoInfo } from './replay';

let table: Uint32Array | undefined;
function crcTable(): Uint32Array {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

/** CRC32 update without the final inversion (start with 0xffffffff, as CRC32_Init does) */
export function crc32Update(crc: number, data: Uint8Array): number {
  const t = crcTable();
  let c = crc >>> 0;
  for (let i = 0; i < data.length; i++) c = t[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return c >>> 0;
}

/**
 * The map CRC as GoldSrc and Source keep it (CRC_MapFile): CRC32 over every lump of the BSP except the entity lump
 * (lump 0), without the final inversion. GoldSrc BSP 29/30 (15 lumps) goes in lump order; Source VBSP (64 lumps) goes in
 * the order the lumps lie in the file (CS:GO — checked on a Legacy 1.38.8.1 demo; in lump order the value differs).
 * bspMapCrcs also gives the lump-order value of a VBSP, for engine branches that may still use it.
 */
export function bspMapCrc(bsp: Uint8Array): number {
  return bspMapCrcs(bsp)[0]!;
}

export function bspMapCrcs(bsp: Uint8Array): number[] {
  const dv = new DataView(bsp.buffer, bsp.byteOffset, bsp.byteLength);
  const vbsp = bsp[0] === 0x56 && bsp[1] === 0x42 && bsp[2] === 0x53 && bsp[3] === 0x50;
  const n = vbsp ? 64 : 15, base = vbsp ? 8 : 4, stride = vbsp ? 16 : 8;
  const lumps: [number, number][] = [];
  for (let l = 1; l < n; l++) {
    const ofs = dv.getInt32(base + l * stride, true), len = dv.getInt32(base + l * stride + 4, true);
    if (len > 0 && ofs >= 0 && ofs + len <= bsp.length) lumps.push([ofs, len]);
  }
  const crcOf = (ls: [number, number][]) => { let c = 0xffffffff; for (const [o, l] of ls) c = crc32Update(c, bsp.subarray(o, o + l)); return c >>> 0; };
  const inLumpOrder = crcOf(lumps);
  if (!vbsp) return [inLumpOrder];
  const inFileOrder = crcOf([...lumps].sort((a, b) => a[0] - b[0]));
  return inFileOrder === inLumpOrder ? [inFileOrder] : [inFileOrder, inLumpOrder];
}

const MUNGE3 = [0x20, 0x07, 0x13, 0x61, 0x03, 0x45, 0x17, 0x72, 0x0a, 0x2d, 0x48, 0x0c, 0x4a, 0x12, 0xa9, 0xb5];

/** GoldSrc COM_UnMunge3 of one 32-bit value with sequence byte `seq` */
function unmunge3(v: number, seq: number): number {
  let c = (v ^ seq) >>> 0;
  let b0 = c & 0xff, b1 = (c >>> 8) & 0xff, b2 = (c >>> 16) & 0xff, b3 = c >>> 24;
  b0 ^= 0xa5 | (0 << 0) | 0 | MUNGE3[0]!;
  b1 ^= (0xa5 | (1 << 1) | 1 | MUNGE3[1]!) & 0xff;
  b2 ^= (0xa5 | (2 << 2) | 2 | MUNGE3[2]!) & 0xff;
  b3 ^= (0xa5 | (3 << 3) | 3 | MUNGE3[3]!) & 0xff;
  c = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0; // byte swap
  return (c ^ ~seq) >>> 0;
}

/** Does the map file with this CRC (bspMapCrc) match the map the demo was played on? false when the demo has no CRC */
export function mapCrcMatches(info: Pick<DemoInfo, 'mapCrc' | 'mapCrcMunged'>, crc: number): boolean {
  crc >>>= 0;
  if (info.mapCrc !== undefined) return info.mapCrc === crc || info.mapCrc === (~crc >>> 0);
  if (info.mapCrcMunged !== undefined) {
    for (let seq = 0; seq < 256; seq++) if (unmunge3(info.mapCrcMunged, seq) === crc) return true;
  }
  return false;
}

/** Does the demo carry anything that identifies the map file? */
export function hasMapId(info: Pick<DemoInfo, 'mapCrc' | 'mapCrcMunged' | 'mapMd5'>): boolean {
  return info.mapCrc !== undefined || info.mapCrcMunged !== undefined || !!info.mapMd5;
}
