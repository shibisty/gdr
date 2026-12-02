// Bit writer (LSB-first) for synthetic test data.

export class BitWriter {
  private bytes: number[] = [];
  private bit = 0;

  get bitLength(): number { return this.bytes.length * 8 - (this.bit ? 8 - this.bit : 0); }

  bits(value: number, n: number): this {
    for (let i = 0; i < n; i++) {
      if (this.bit === 0) this.bytes.push(0);
      if (Math.floor(value / 2 ** i) % 2) this.bytes[this.bytes.length - 1]! |= 1 << this.bit;
      this.bit = (this.bit + 1) & 7;
    }
    return this;
  }
  bool(b: boolean): this { return this.bits(b ? 1 : 0, 1); }
  byte(v: number): this { return this.bits(v & 0xff, 8); }
  string(s: string): this { for (const c of new TextEncoder().encode(s)) this.byte(c); return this.byte(0); }
  varU32(v: number): this {
    do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 0x80; this.byte(b); } while (v);
    return this;
  }
  ubitvar(v: number): this {
    if (v < 16) return this.bits(v, 6);
    if (v < 256) return this.bits((v & 15) | 16, 6).bits(v >>> 4, 4);
    if (v < 4096) return this.bits((v & 15) | 32, 6).bits(v >>> 4, 8);
    return this.bits((v & 15) | 48, 6).bits(Math.floor(v / 16), 28);
  }
  align(): this { this.bit = 0; return this; }
  done(): Uint8Array { return Uint8Array.from(this.bytes); }
}

/** protobuf writer for synthetic messages */
export class PbWriter {
  private out: number[] = [];
  private varint(v: number | bigint): void {
    let x = BigInt(v);
    if (x < 0n) x += 1n << 64n;
    do { let b = Number(x & 0x7fn); x >>= 7n; if (x) b |= 0x80; this.out.push(b); } while (x);
  }
  tag(field: number, wire: number): void { this.varint(field * 8 + wire); }
  uint(field: number, v: number | bigint): this { this.tag(field, 0); this.varint(v); return this; }
  bool(field: number, v: boolean): this { return this.uint(field, v ? 1 : 0); }
  bytes(field: number, b: Uint8Array): this { this.tag(field, 2); this.varint(b.length); this.out.push(...b); return this; }
  string(field: number, s: string): this { return this.bytes(field, new TextEncoder().encode(s)); }
  float(field: number, v: number): this { this.tag(field, 5); const b = new Uint8Array(new Float32Array([v]).buffer); this.out.push(...b); return this; }
  msg(field: number, w: PbWriter): this { return this.bytes(field, w.done()); }
  done(): Uint8Array { return Uint8Array.from(this.out); }
}
