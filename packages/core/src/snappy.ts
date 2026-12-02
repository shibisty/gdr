// Snappy raw block decompression (CS2 compressed demo commands and string tables).

import { DemoError } from './errors';

export function snappyUncompressedLength(src: Uint8Array): number {
  let result = 0, shift = 0, i = 0;
  for (; i < 5; i++) {
    const b = src[i];
    if (b === undefined) throw new DemoError('snappy: truncated header');
    result += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) break;
    shift += 7;
  }
  return result;
}

export function snappyDecompress(src: Uint8Array): Uint8Array {
  let pos = 0, len = 0, shift = 0;
  for (;;) {
    const b = src[pos++];
    if (b === undefined) throw new DemoError('snappy: truncated header');
    len += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) break;
    shift += 7;
    if (shift > 28) throw new DemoError('snappy: bad length');
  }
  const out = new Uint8Array(len);
  let op = 0;
  const n = src.length;
  while (pos < n) {
    const tag = src[pos++]!;
    const type = tag & 3;
    if (type === 0) {
      let l = tag >>> 2;
      if (l >= 60) {
        const bytes = l - 59;
        l = 0;
        for (let i = 0; i < bytes; i++) l += src[pos++]! * 2 ** (8 * i);
      }
      l += 1;
      if (pos + l > n || op + l > len) throw new DemoError('snappy: literal out of range');
      out.set(src.subarray(pos, pos + l), op);
      pos += l; op += l;
      continue;
    }
    let l: number, off: number;
    if (type === 1) {
      l = ((tag >>> 2) & 7) + 4;
      off = ((tag >>> 5) << 8) | src[pos++]!;
    } else if (type === 2) {
      l = (tag >>> 2) + 1;
      off = src[pos]! | (src[pos + 1]! << 8);
      pos += 2;
    } else {
      l = (tag >>> 2) + 1;
      off = (src[pos]! | (src[pos + 1]! << 8) | (src[pos + 2]! << 16)) + src[pos + 3]! * 16777216;
      pos += 4;
    }
    if (off === 0 || off > op || op + l > len) throw new DemoError('snappy: bad copy');
    if (off >= l) out.copyWithin(op, op - off, op - off + l);
    else for (let i = 0; i < l; i++) out[op + i] = out[op - off + i]!;
    op += l;
  }
  if (op !== len) throw new DemoError(`snappy: got ${op} of ${len} bytes`);
  return out;
}
