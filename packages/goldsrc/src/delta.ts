// GoldSrc delta compression (delta.lst). The server sends field descriptions with svc_deltadescription,
// each described by the built-in "delta_description_t" table. Values are applied on top of a base state.

import type { BitReader } from '@gdrjs/core';

export const DT_BYTE = 1, DT_SHORT = 2, DT_FLOAT = 4, DT_INTEGER = 8, DT_ANGLE = 16, DT_TIMEWINDOW_8 = 32, DT_TIMEWINDOW_BIG = 64, DT_STRING = 128;
export const DT_SIGNED = 0x80000000;

export interface DeltaField {
  type: number;
  name: string;
  offset: number;
  size: number;
  bits: number;
  pre: number;
  post: number;
}

export type DeltaState = Record<string, number | string>;

export type DeltaTable = DeltaField[];

/** the description of descriptions, hard-coded in the engine */
export const META_DELTA: DeltaTable = [
  { type: DT_INTEGER, name: 'fieldType', offset: 0, size: 4, bits: 32, pre: 1, post: 1 },
  { type: DT_STRING, name: 'fieldName', offset: 4, size: 1, bits: 1, pre: 1, post: 1 },
  { type: DT_INTEGER, name: 'fieldOffset', offset: 36, size: 4, bits: 16, pre: 1, post: 1 },
  { type: DT_INTEGER, name: 'fieldSize', offset: 40, size: 4, bits: 8, pre: 1, post: 1 },
  { type: DT_INTEGER, name: 'significant_bits', offset: 44, size: 4, bits: 8, pre: 1, post: 1 },
  { type: DT_FLOAT, name: 'premultiply', offset: 48, size: 4, bits: 32, pre: 4000, post: 1 },
  { type: DT_FLOAT, name: 'postmultiply', offset: 52, size: 4, bits: 32, pre: 4000, post: 1 },
];

const near1 = (v: number) => v > 0.9999 && v < 1.0001;

/**
 * Read one delta: a bit mask of changed fields followed by their values.
 * `out` receives only the changed fields (merge with the base yourself).
 */
export function readDelta(r: BitReader, table: DeltaTable, out: DeltaState, time = 0): DeltaState {
  const maskBytes = r.readBits(3);
  if (maskBytes === 0) return out;
  const mask: number[] = [];
  for (let i = 0; i < maskBytes; i++) mask.push(r.readBits(8));
  const n = Math.min(table.length, maskBytes * 8);
  for (let i = 0; i < n; i++) {
    if (!(mask[i >> 3]! & (1 << (i & 7)))) continue;
    const f = table[i]!;
    out[f.name] = readField(r, f, time);
  }
  return out;
}

function readField(r: BitReader, f: DeltaField, time: number): number | string {
  const signed = (f.type & DT_SIGNED) !== 0;
  const t = f.type & ~DT_SIGNED >>> 0;
  switch (t) {
    case DT_BYTE:
    case DT_SHORT:
    case DT_INTEGER: {
      let v = signed ? r.readSignMagnitude(f.bits) : r.readBits(f.bits);
      if (!near1(f.pre)) v = Math.trunc(v / f.pre);
      if (!near1(f.post)) v = v * f.post;
      return v;
    }
    case DT_FLOAT: {
      const v = signed ? r.readSignMagnitude(f.bits) : r.readBits(f.bits);
      let x = near1(f.pre) ? v : v / f.pre;
      if (!near1(f.post)) x *= f.post;
      return x;
    }
    case DT_ANGLE:
      return r.readBits(f.bits) * (360 / 2 ** f.bits);
    case DT_TIMEWINDOW_8: {
      const v = r.readSBits(8);
      return (time * 100 - v) / 100;
    }
    case DT_TIMEWINDOW_BIG: {
      const v = signed ? r.readSignMagnitude(f.bits) : r.readBits(f.bits);
      const pre = near1(f.pre) ? 1 : f.pre;
      return (time * pre - v) / pre;
    }
    case DT_STRING:
      return r.readString(1024);
    default:
      throw new Error(`delta: unknown field type 0x${f.type.toString(16)} (${f.name})`);
  }
}

/** svc_deltadescription body (after the name and count): field descriptions in the bit stream */
export function readDeltaDescription(r: BitReader, count: number): DeltaTable {
  const out: DeltaTable = [];
  for (let i = 0; i < count; i++) {
    const d: DeltaState = {};
    readDelta(r, META_DELTA, d);
    out.push({
      type: (Number(d.fieldType ?? 0) >>> 0),
      name: String(d.fieldName ?? ''),
      offset: Number(d.fieldOffset ?? 0),
      size: Number(d.fieldSize ?? 0),
      bits: Number(d.significant_bits ?? 0),
      pre: Number(d.premultiply ?? 0) || 1,
      post: Number(d.postmultiply ?? 0) || 1,
    });
  }
  return out;
}
