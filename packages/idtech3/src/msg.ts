// Reading Huffman-coded Quake III messages (qcommon/msg.c MSG_ReadBits and friends, non-OOB mode).

import { DemoError } from '@gdrjs/core';
import { HUFF_TABLE } from './huffman';

const f32 = new DataView(new ArrayBuffer(4));

export class Q3Msg {
  /** bit position */
  bit: number = 0;
  readonly bitEnd: number;
  constructor(readonly data: Uint8Array, readonly start: number = 0, readonly end: number = data.length) {
    this.bit = start * 8;
    this.bitEnd = end * 8;
  }

  get done(): boolean { return this.bit >= this.bitEnd; }

  private rawBit(): number {
    const b = this.bit;
    if (b >= this.bitEnd) throw new DemoError('message overrun', 'data');
    this.bit = b + 1;
    return (this.data[b >> 3]! >> (b & 7)) & 1;
  }

  /** one Huffman-coded byte */
  private symbol(): number {
    const b = this.bit;
    const i = b >> 3, s = b & 7, d = this.data;
    const peek = ((d[i] ?? 0) | ((d[i + 1] ?? 0) << 8) | ((d[i + 2] ?? 0) << 16)) >>> s;
    const e = HUFF_TABLE[peek & 2047]!;
    const len = e >> 8;
    if (b + len > this.bitEnd) throw new DemoError('message overrun', 'data');
    this.bit = b + len;
    return e & 255;
  }

  /** `bits` < 0: signed (sign-extended like the original, from the bits left after the odd ones) */
  bits(bits: number): number {
    const sgn = bits < 0;
    if (sgn) bits = -bits;
    let value = 0, nbits = 0;
    if (bits & 7) {
      nbits = bits & 7;
      for (let i = 0; i < nbits; i++) value |= this.rawBit() << i;
      bits -= nbits;
    }
    for (let i = 0; i < bits; i += 8) value |= this.symbol() << (i + nbits);
    if (sgn && bits > 0 && value & (1 << (bits - 1))) value |= -1 ^ ((1 << bits) - 1);
    return bits + nbits >= 32 ? value | 0 : value;
  }

  u8(): number { return this.bits(8); }
  i16(): number { return this.bits(-16); }
  i32(): number { return this.bits(32) | 0; }
  floatBits(): number { f32.setInt32(0, this.bits(32)); return f32.getFloat32(0); }

  /** MSG_ReadString / ReadBigString: '%' and (before Quake Live 91) bytes over 127 become '.' */
  string(max = 1024, utf8 = false): string {
    const out: number[] = [];
    for (;;) {
      const c = this.u8();
      if (c === 0 || c === 255) break;
      out.push(c === 37 ? 46 : !utf8 && c > 127 ? 46 : c);
      if (out.length >= max - 1) break;
    }
    return utf8 ? new TextDecoder().decode(new Uint8Array(out)) : String.fromCharCode(...out);
  }

  skipBytes(n: number): void { for (let i = 0; i < n; i++) this.u8(); }
}
