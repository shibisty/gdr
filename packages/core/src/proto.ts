// Minimal protobuf decoder driven by a field table. No code generation and no eval (extension CSP),
// only the fields the parsers need. Unknown fields are skipped by wire type.

import { decodeText } from './bits';
import { DemoError } from './errors';

export type PbScalar = 'uint' | 'int' | 'sint' | 'bool' | 'string' | 'bytes' | 'float' | 'fixed32' | 'fixed64' | 'uint64' | 'double';
export type PbKind = PbScalar | PbSchema;
/** field number → [name, kind, 'r' for repeated] */
export interface PbSchema { [field: number]: readonly [string, PbKind] | readonly [string, PbKind, 'r'] }

const F32 = new Float32Array(1);
const U32F = new Uint32Array(F32.buffer);
const F64 = new Float64Array(1);
const U32D = new Uint32Array(F64.buffer);

export class PbReader {
  pos: number;
  constructor(readonly buf: Uint8Array, pos = 0, readonly end: number = buf.length) { this.pos = pos; }

  get done(): boolean { return this.pos >= this.end; }

  private byte(): number {
    if (this.pos >= this.end) throw new DemoError('protobuf: out of data');
    return this.buf[this.pos++]!;
  }

  /** varint as two 32-bit halves */
  varint64(): [number, number] {
    let lo = 0, hi = 0, shift = 0;
    for (let i = 0; i < 10; i++) {
      const b = this.byte();
      if (shift < 28) lo += (b & 0x7f) * 2 ** shift;
      else if (shift === 28) { lo += (b & 0x0f) * 2 ** 28; hi += (b & 0x7f) >>> 4; }
      else hi += (b & 0x7f) * 2 ** (shift - 32);
      if (!(b & 0x80)) break;
      shift += 7;
    }
    return [lo % 4294967296, hi % 4294967296];
  }

  varint(): number {
    const [lo, hi] = this.varint64();
    return hi ? lo + hi * 4294967296 : lo;
  }

  fixed32(): number {
    if (this.pos + 4 > this.end) throw new DemoError('protobuf: out of data');
    const b = this.buf, p = this.pos;
    this.pos += 4;
    return (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16)) + b[p + 3]! * 16777216;
  }

  bytes(): Uint8Array {
    const n = this.varint();
    if (this.pos + n > this.end) throw new DemoError('protobuf: length out of range');
    const s = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  skip(wire: number): void {
    switch (wire) {
      case 0: this.varint64(); break;
      case 1: this.pos += 8; break;
      case 2: { const n = this.varint(); this.pos += n; break; }
      case 5: this.pos += 4; break;
      default: throw new DemoError(`protobuf: bad wire type ${wire}`);
    }
    if (this.pos > this.end) throw new DemoError('protobuf: out of data');
  }

  scalar(kind: PbScalar, wire: number): unknown {
    switch (kind) {
      case 'uint': return this.varint();
      case 'int': { const [lo] = this.varint64(); return lo | 0; }
      case 'sint': { const v = this.varint64()[0]; return v % 2 === 1 ? -(v + 1) / 2 : v / 2; }
      case 'bool': return this.varint64()[0] !== 0;
      case 'uint64': { const [lo, hi] = this.varint64(); return (BigInt(hi) << 32n) | BigInt(lo); }
      case 'string': return decodeText(this.bytes());
      case 'bytes': return this.bytes();
      case 'float': U32F[0] = this.fixed32(); return F32[0];
      case 'fixed32': return this.fixed32();
      case 'fixed64': { const lo = this.fixed32(), hi = this.fixed32(); return (BigInt(hi) << 32n) | BigInt(lo); }
      case 'double': U32D[0] = this.fixed32(); U32D[1] = this.fixed32(); return F64[0];
    }
    void wire;
    return undefined;
  }
}

const PACKABLE = new Set<PbScalar>(['uint', 'int', 'sint', 'bool', 'uint64', 'float', 'fixed32', 'fixed64', 'double']);

/** Decode a message. Repeated fields are arrays (empty array if absent). */
export function pbDecode<T = Record<string, any>>(buf: Uint8Array, schema: PbSchema, start = 0, end = buf.length): T {
  const out: Record<string, any> = {};
  for (const f of Object.values(schema)) if (f[2] === 'r') out[f[0]] = [];
  const r = new PbReader(buf, start, end);
  while (!r.done) {
    const tag = r.varint();
    const field = Math.floor(tag / 8), wire = tag & 7;
    const def = schema[field];
    if (!def) { r.skip(wire); continue; }
    const [name, kind, rep] = def;
    if (typeof kind === 'object') {
      if (wire !== 2) { r.skip(wire); continue; }
      const n = r.varint();
      const s = r.pos;
      if (s + n > r.end) throw new DemoError('protobuf: length out of range');
      r.pos = s + n;
      const v = pbDecode(buf, kind, s, s + n);
      if (rep) out[name].push(v); else out[name] = v;
      continue;
    }
    if (rep && wire === 2 && PACKABLE.has(kind)) {
      const n = r.varint();
      const sub = new PbReader(buf, r.pos, r.pos + n);
      r.pos += n;
      const w = kind === 'float' || kind === 'fixed32' ? 5 : kind === 'fixed64' || kind === 'double' ? 1 : 0;
      while (!sub.done) out[name].push(sub.scalar(kind, w));
      continue;
    }
    const v = r.scalar(kind, wire);
    if (rep) out[name].push(v); else out[name] = v;
  }
  return out as T;
}
