// Bit reader with LSB-first bit order inside bytes: the order used by GoldSrc (MSG_ReadBits), Source 1 (bf_read) and Source 2.
// Positions are in bits. Reading past the end throws DemoError (out of data), so a broken message never loops forever.

import { DemoError } from './errors';

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const DEC = new TextDecoder('utf-8');

export class BitReader {
  readonly data: Uint8Array;
  /** current position in bits from data[0] */
  pos: number;
  /** end position in bits (exclusive) */
  end: number;

  constructor(data: Uint8Array, startByte = 0, endByte = data.length) {
    this.data = data;
    this.pos = startByte * 8;
    this.end = endByte * 8;
  }

  get bitsLeft(): number { return this.end - this.pos; }
  get bytePos(): number { return this.pos >>> 3; }

  private overrun(n: number): never {
    throw new DemoError(`out of data: need ${n} bits, ${this.end - this.pos} left`);
  }

  /** up to 32 bits, unsigned */
  readBits(n: number): number {
    if (n === 0) return 0;
    if (this.pos + n > this.end) this.overrun(n);
    const d = this.data;
    let pos = this.pos;
    this.pos = pos + n;
    let byte = pos >>> 3;
    const off = pos & 7;
    // fast path: gather up to 5 bytes
    let v = d[byte]! >>> off;
    let got = 8 - off;
    while (got < n) {
      byte++;
      v += (d[byte] ?? 0) * 2 ** got; // avoid sign problems for got = 24..31
      got += 8;
    }
    if (n === 32) return v % 4294967296;
    return v % 2 ** n;
  }

  readBit(): boolean {
    if (this.pos >= this.end) this.overrun(1);
    const p = this.pos++;
    return ((this.data[p >>> 3]! >>> (p & 7)) & 1) === 1;
  }

  /** sign bit then magnitude (GoldSrc MSG_ReadSBits) */
  readSignMagnitude(n: number): number {
    const neg = this.readBit();
    const v = this.readBits(n - 1);
    return neg ? -v : v;
  }

  /** two's complement signed integer of n bits */
  readSBits(n: number): number {
    const v = this.readBits(n);
    return n === 32 ? v | 0 : v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }

  readByte(): number { return this.readBits(8); }
  readU16(): number { return this.readBits(16); }
  readU32(): number { return this.readBits(32); }
  readI32(): number { return this.readBits(32) | 0; }

  readF32(): number {
    U32[0] = this.readBits(32);
    return F32[0]!;
  }

  /** 64-bit unsigned as bigint */
  readU64(): bigint {
    const lo = this.readBits(32), hi = this.readBits(32);
    return (BigInt(hi) << 32n) | BigInt(lo);
  }

  skip(n: number): void {
    if (this.pos + n > this.end) this.overrun(n);
    this.pos += n;
  }

  alignByte(): void {
    this.pos = Math.min(this.end, (this.pos + 7) & ~7);
  }

  /** protobuf-style varint (7 bits per byte, up to 5 bytes) */
  readVarU32(): number {
    let result = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.readBits(8);
      result += (b & 0x7f) * 2 ** (7 * i);
      if (!(b & 0x80)) break;
    }
    return result % 4294967296;
  }

  /** zigzag-encoded signed varint */
  readVarS32(): number {
    const v = this.readVarU32();
    return v % 2 === 1 ? -(v + 1) / 2 : v / 2;
  }

  readVarU64(): bigint {
    let result = 0n, shift = 0n;
    for (let i = 0; i < 10; i++) {
      const b = this.readBits(8);
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7n;
    }
    return result;
  }

  /** Source "UBitVar": 6 bits, the top two select 4/8/28 more bits */
  readUBitVar(): number {
    const v = this.readBits(6);
    switch (v & 0x30) {
      case 0x10: return (v & 15) | (this.readBits(4) << 4);
      case 0x20: return (v & 15) | (this.readBits(8) << 4);
      case 0x30: return ((v & 15) + this.readBits(28) * 16) % 4294967296;
      default: return v;
    }
  }

  /** Source 2 field path varint */
  readUBitVarFP(): number {
    if (this.readBit()) return this.readBits(2);
    if (this.readBit()) return this.readBits(4);
    if (this.readBit()) return this.readBits(10);
    if (this.readBit()) return this.readBits(17);
    return this.readBits(31);
  }

  readBytes(n: number): Uint8Array {
    if (this.pos + n * 8 > this.end) this.overrun(n * 8);
    if ((this.pos & 7) === 0) {
      const s = this.pos >>> 3;
      this.pos += n * 8;
      return this.data.subarray(s, s + n);
    }
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.readBits(8);
    return out;
  }

  /** zero-terminated string (8 bits per char), limited to max bytes */
  readString(max = 1 << 20): string {
    const bytes: number[] = [];
    while (bytes.length < max) {
      const c = this.readBits(8);
      if (c === 0) break;
      bytes.push(c);
    }
    return decodeText(Uint8Array.from(bytes));
  }

  /** subreader over the next n bits (the parent skips them) */
  sub(nBits: number): BitReader {
    if (this.pos + nBits > this.end) this.overrun(nBits);
    const r = new BitReader(this.data);
    r.pos = this.pos;
    r.end = this.pos + nBits;
    this.pos += nBits;
    return r;
  }
}

/** UTF-8 when valid, otherwise Windows-1251 (old CS nicknames are often in a local code page) */
export function decodeText(bytes: Uint8Array): string {
  let ascii = true;
  for (let i = 0; i < bytes.length; i++) if (bytes[i]! >= 0x80) { ascii = false; break; }
  if (ascii) return String.fromCharCode(...bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try { return new TextDecoder('windows-1251').decode(bytes); } catch { return DEC.decode(bytes); }
  }
}
