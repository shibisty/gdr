// Decoding of Source 1 entity property values (bf_read: coords, normals, quantized floats, var ints).

import { decodeText, type BitReader } from '@gdrjs/core';
import { PropType, type PropFlags, type SendProp } from './sendtables';

const COORD_INTEGER_BITS = 14, COORD_INTEGER_BITS_MP = 11, COORD_FRACTIONAL_BITS = 5, COORD_FRACTIONAL_BITS_LP = 3;
const COORD_RES = 1 / (1 << COORD_FRACTIONAL_BITS), COORD_RES_LP = 1 / (1 << COORD_FRACTIONAL_BITS_LP);
const NORMAL_FRACTIONAL_BITS = 11, NORMAL_RES = 1 / ((1 << NORMAL_FRACTIONAL_BITS) - 1);

export function readBitCoord(r: BitReader): number {
  const i = r.readBit(), f = r.readBit();
  if (!i && !f) return 0;
  const neg = r.readBit();
  const iv = i ? r.readBits(COORD_INTEGER_BITS) + 1 : 0;
  const fv = f ? r.readBits(COORD_FRACTIONAL_BITS) : 0;
  const v = iv + fv * COORD_RES;
  return neg ? -v : v;
}

export function readBitCoordMP(r: BitReader, integral: boolean, low: boolean): number {
  const inBounds = r.readBit();
  let v = 0, neg = false;
  if (integral) {
    if (r.readBit()) {
      neg = r.readBit();
      v = r.readBits(inBounds ? COORD_INTEGER_BITS_MP : COORD_INTEGER_BITS) + 1;
    }
  } else {
    const hasInt = r.readBit();
    neg = r.readBit();
    let iv = 0;
    if (hasInt) iv = r.readBits(inBounds ? COORD_INTEGER_BITS_MP : COORD_INTEGER_BITS) + 1;
    const fv = r.readBits(low ? COORD_FRACTIONAL_BITS_LP : COORD_FRACTIONAL_BITS);
    v = iv + fv * (low ? COORD_RES_LP : COORD_RES);
  }
  return neg ? -v : v;
}

export function readBitNormal(r: BitReader): number {
  const neg = r.readBit();
  const v = r.readBits(NORMAL_FRACTIONAL_BITS) * NORMAL_RES;
  return neg ? -v : v;
}

function readCellCoord(r: BitReader, bits: number, low: boolean, integral: boolean): number {
  if (integral) return r.readBits(bits);
  const iv = r.readBits(bits);
  const fv = r.readBits(low ? COORD_FRACTIONAL_BITS_LP : COORD_FRACTIONAL_BITS);
  return iv + fv * (low ? COORD_RES_LP : COORD_RES);
}

export function floatDecoder(p: SendProp, f: PropFlags): (r: BitReader) => number {
  const fl = p.flags;
  if (fl & f.Coord) return readBitCoord;
  if (f.CoordMp && fl & f.CoordMp) return (r) => readBitCoordMP(r, false, false);
  if (f.CoordMpLowPrecision && fl & f.CoordMpLowPrecision) return (r) => readBitCoordMP(r, false, true);
  if (f.CoordMpIntegral && fl & f.CoordMpIntegral) return (r) => readBitCoordMP(r, true, false);
  if (fl & f.NoScale) return (r) => r.readF32();
  if (fl & f.Normal) return readBitNormal;
  if (f.CellCoord && fl & f.CellCoord) return (r) => readCellCoord(r, p.bits, false, false);
  if (f.CellCoordLowPrecision && fl & f.CellCoordLowPrecision) return (r) => readCellCoord(r, p.bits, true, false);
  if (f.CellCoordIntegral && fl & f.CellCoordIntegral) return (r) => readCellCoord(r, p.bits, false, true);
  const bits = p.bits, low = p.low, range = p.high - p.low, div = bits >= 32 ? 4294967295 : 2 ** bits - 1;
  return (r) => low + range * (r.readBits(bits) / div);
}

export function makeDecoder(f: PropFlags) {
  const mk = (p: SendProp, elem?: SendProp): ((r: BitReader) => unknown) => {
    switch (p.type) {
      case PropType.Int: {
        const bits = p.bits;
        if (f.VarInt && p.flags & f.VarInt) return p.flags & f.Unsigned ? (r) => r.readVarU32() : (r) => r.readVarS32();
        return p.flags & f.Unsigned ? (r) => r.readBits(bits) : (r) => r.readSBits(bits);
      }
      case PropType.Int64: {
        if (f.VarInt && p.flags & f.VarInt) return p.flags & f.Unsigned ? (r) => r.readVarU64() : (r) => { const v = r.readVarU64(); return v & 1n ? -((v + 1n) >> 1n) : v >> 1n; };
        const bits = p.bits;
        if (p.flags & f.Unsigned) return (r) => { const lo = r.readBits(32); const hi = r.readBits(bits - 32); return (BigInt(hi) << 32n) | BigInt(lo); };
        return (r) => { const neg = r.readBit(); const lo = r.readBits(32); const hi = r.readBits(bits - 33); const v = (BigInt(hi) << 32n) | BigInt(lo); return neg ? -v : v; };
      }
      case PropType.Float: return floatDecoder(p, f);
      case PropType.Vector: {
        const d = floatDecoder(p, f);
        if (p.flags & f.Normal) {
          return (r) => {
            const x = d(r), y = d(r);
            const neg = r.readBit();
            const s = x * x + y * y;
            const z = s < 1 ? Math.sqrt(1 - s) : 0;
            return [x, y, neg ? -z : z];
          };
        }
        return (r) => [d(r), d(r), d(r)];
      }
      case PropType.VectorXY: {
        const d = floatDecoder(p, f);
        return (r) => [d(r), d(r)];
      }
      case PropType.String: return (r) => {
        const n = r.readBits(9);
        const b = r.readBytes(n);
        const z = b.indexOf(0);
        return decodeText(z < 0 ? b : b.subarray(0, z));
      };
      case PropType.Array: {
        if (!elem) throw new Error(`array prop ${p.name} without element`);
        let max = p.numElements, nb = 1;
        while ((max >>= 1) !== 0) nb++;
        const ed = mk(elem);
        return (r) => {
          const n = r.readBits(nb);
          const out: unknown[] = new Array(n);
          for (let i = 0; i < n; i++) out[i] = ed(r);
          return out;
        };
      }
      default:
        throw new Error(`unknown prop type ${p.type} (${p.name})`);
    }
  };
  return mk;
}
