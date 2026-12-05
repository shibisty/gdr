// Synchronous DEFLATE / zlib decoder (RFC 1950/1951) for data inside demo messages (Quake II re-release config blasts).
// Archives use the browser's DecompressionStream instead; this one is small and works inside a synchronous parser.

import { DemoError } from './errors';

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** canonical Huffman table: counts per length and symbols in code order */
interface Tree { counts: Uint16Array; symbols: Uint16Array }

function build(lengths: ArrayLike<number>, n: number): Tree {
  const counts = new Uint16Array(16), offs = new Uint16Array(16), symbols = new Uint16Array(n);
  for (let i = 0; i < n; i++) counts[lengths[i]!]!++;
  counts[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1]! + counts[i - 1]!;
  for (let i = 0; i < n; i++) if (lengths[i]) symbols[offs[lengths[i]!]!++] = i;
  return { counts, symbols };
}

let FIXED_L: Tree | null = null, FIXED_D: Tree | null = null;

/** inflate raw DEFLATE data, or zlib data when `zlib` (2-byte header, Adler-32 not checked) */
export function inflateSync(src: Uint8Array, zlib = false, sizeHint = 0): Uint8Array {
  let pos = zlib ? 2 : 0, bit = 0, buf = 0;
  let out = new Uint8Array(Math.max(sizeHint, src.length * 4, 1024)), olen = 0;
  const need = (n: number) => {
    if (olen + n <= out.length) return;
    const o = new Uint8Array(Math.max(out.length * 2, olen + n));
    o.set(out.subarray(0, olen)); out = o;
  };
  const bits = (n: number): number => {
    while (bit < n) {
      if (pos >= src.length) throw new DemoError('deflate data ends early', 'data');
      buf |= src[pos++]! << bit; bit += 8;
    }
    const v = buf & ((1 << n) - 1);
    buf >>>= n; bit -= n;
    return v;
  };
  const decode = (t: Tree): number => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = t.counts[len]!;
      if (code - first < c) return t.symbols[index + code - first]!;
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new DemoError('bad deflate code', 'data');
  };
  for (let final = 0; !final;) {
    final = bits(1);
    const type = bits(2);
    if (type === 0) {
      buf = 0; bit = 0;
      const len = src[pos]! | (src[pos + 1]! << 8);
      pos += 4;
      need(len); out.set(src.subarray(pos, pos + len), olen); olen += len; pos += len;
      continue;
    }
    let lt: Tree, dt: Tree;
    if (type === 1) {
      if (!FIXED_L) {
        const l = new Uint8Array(288);
        l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
        FIXED_L = build(l, 288); FIXED_D = build(new Uint8Array(30).fill(5), 30);
      }
      lt = FIXED_L; dt = FIXED_D!;
    } else if (type === 2) {
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      const cl = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]!] = bits(3);
      const ct = build(cl, 19);
      const lens = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist;) {
        const s = decode(ct);
        if (s < 16) lens[i++] = s;
        else if (s === 16) { const p = lens[i - 1]!; for (let r = 3 + bits(2); r > 0; r--) lens[i++] = p; }
        else if (s === 17) i += 3 + bits(3);
        else i += 11 + bits(7);
      }
      lt = build(lens.subarray(0, hlit), hlit); dt = build(lens.subarray(hlit), hdist);
    } else throw new DemoError('bad deflate block type', 'data');
    for (;;) {
      const s = decode(lt);
      if (s < 256) { need(1); out[olen++] = s; continue; }
      if (s === 256) break;
      const li = s - 257, len = LEN_BASE[li]! + bits(LEN_EXTRA[li]!);
      const di = decode(dt), dist = DIST_BASE[di]! + bits(DIST_EXTRA[di]!);
      need(len);
      for (let k = 0; k < len; k++, olen++) out[olen] = out[olen - dist]!;
    }
  }
  return out.subarray(0, olen);
}
