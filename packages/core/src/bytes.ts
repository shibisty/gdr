// Little-endian byte reader for headers and frame streams.

import { decodeText } from './bits';
import { DemoError } from './errors';

export class ByteReader {
  readonly data: Uint8Array;
  readonly view: DataView;
  pos: number;
  end: number;

  constructor(data: Uint8Array, start = 0, end = data.length) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.pos = start;
    this.end = end;
  }

  get left(): number { return this.end - this.pos; }

  need(n: number): void {
    if (n < 0 || this.pos + n > this.end) throw new DemoError(`out of data: need ${n} bytes at ${this.pos}, ${this.end - this.pos} left`);
  }

  u8(): number { this.need(1); return this.data[this.pos++]!; }
  i8(): number { this.need(1); return this.view.getInt8(this.pos++); }
  u16(): number { this.need(2); const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
  i16(): number { this.need(2); const v = this.view.getInt16(this.pos, true); this.pos += 2; return v; }
  u32(): number { this.need(4); const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
  i32(): number { this.need(4); const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }
  f32(): number { this.need(4); const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
  u64(): bigint { this.need(8); const v = this.view.getBigUint64(this.pos, true); this.pos += 8; return v; }

  bytes(n: number): Uint8Array {
    this.need(n);
    const b = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }

  skip(n: number): void { this.need(n); this.pos += n; }

  /** fixed-size field with a zero-terminated string inside */
  fixedString(n: number): string {
    const b = this.bytes(n);
    const z = b.indexOf(0);
    return decodeText(z < 0 ? b : b.subarray(0, z));
  }

  /** zero-terminated string */
  cstring(max = 1 << 16): string {
    const start = this.pos;
    const lim = Math.min(this.end, start + max);
    let i = start;
    while (i < lim && this.data[i] !== 0) i++;
    if (i >= this.end) throw new DemoError(`unterminated string at ${start}`);
    const s = decodeText(this.data.subarray(start, i));
    this.pos = i < lim ? i + 1 : i;
    return s;
  }

  /** protobuf varint, 32 bits */
  varU32(): number {
    let result = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      result += (b & 0x7f) * 2 ** (7 * i);
      if (!(b & 0x80)) break;
    }
    return result % 4294967296;
  }
}
