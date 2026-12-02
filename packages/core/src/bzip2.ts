// bzip2 decompressor (Valve matchmaking demos are distributed as .dem.bz2). Bits are MSB-first.

import { DemoError } from './errors';

class MsbReader {
  pos = 0;
  constructor(private readonly b: Uint8Array) {}
  bits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const p = this.pos++;
      const byte = this.b[p >>> 3];
      if (byte === undefined) throw new DemoError('bzip2: out of data');
      v = v * 2 + ((byte >>> (7 - (p & 7))) & 1);
    }
    return v;
  }
  bit(): number { return this.bits(1); }
}

const MAX_GROUPS = 6, MAX_ALPHA = 258, MAX_CODE_LEN = 20;

export function bunzip2(src: Uint8Array): Uint8Array {
  const r = new MsbReader(src);
  if (r.bits(8) !== 0x42 || r.bits(8) !== 0x5a || r.bits(8) !== 0x68) throw new DemoError('bzip2: bad signature', 'format');
  const level = r.bits(8) - 0x30;
  if (level < 1 || level > 9) throw new DemoError('bzip2: bad block size', 'format');
  const blockMax = level * 100000;
  const tt = new Uint32Array(blockMax);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let out = new Uint8Array(Math.max(1 << 16, src.length * 4));
  let op = 0;
  const put = (v: number) => {
    if (op >= out.length) { chunks.push(out.subarray(0, op)); total += op; out = new Uint8Array(out.length * 2); op = 0; }
    out[op++] = v;
  };

  for (;;) {
    const h1 = r.bits(24), h2 = r.bits(24);
    if (h1 === 0x177245 && h2 === 0x385090) break; // end of stream
    if (h1 !== 0x314159 || h2 !== 0x265359) throw new DemoError('bzip2: bad block header');
    r.bits(32); // block CRC
    if (r.bit()) throw new DemoError('bzip2: randomized blocks are not supported', 'unsupported');
    const origPtr = r.bits(24);

    // symbol map
    const used = r.bits(16);
    const seqToUnseq: number[] = [];
    for (let i = 0; i < 16; i++) {
      if (used & (0x8000 >>> i)) {
        const m = r.bits(16);
        for (let j = 0; j < 16; j++) if (m & (0x8000 >>> j)) seqToUnseq.push(i * 16 + j);
      }
    }
    if (!seqToUnseq.length) throw new DemoError('bzip2: empty symbol map');
    const alphaSize = seqToUnseq.length + 2;
    const nGroups = r.bits(3);
    if (nGroups < 2 || nGroups > MAX_GROUPS) throw new DemoError('bzip2: bad group count');
    const nSelectors = r.bits(15);
    if (nSelectors < 1) throw new DemoError('bzip2: bad selector count');
    const mtfG = [0, 1, 2, 3, 4, 5].slice(0, nGroups);
    const selectors = new Uint8Array(nSelectors);
    for (let i = 0; i < nSelectors; i++) {
      let j = 0;
      while (r.bit()) { j++; if (j >= nGroups) throw new DemoError('bzip2: bad selector'); }
      const v = mtfG[j]!;
      mtfG.splice(j, 1);
      mtfG.unshift(v);
      selectors[i] = v;
    }

    // code lengths → canonical decoding tables
    const limits: Int32Array[] = [], bases: Int32Array[] = [], perms: Int32Array[] = [], minLens: number[] = [];
    for (let g = 0; g < nGroups; g++) {
      const len = new Uint8Array(alphaSize);
      let cur = r.bits(5);
      for (let i = 0; i < alphaSize; i++) {
        for (;;) {
          if (cur < 1 || cur > MAX_CODE_LEN) throw new DemoError('bzip2: bad code length');
          if (!r.bit()) break;
          cur += r.bit() ? -1 : 1;
        }
        len[i] = cur;
      }
      let minLen = 32, maxLen = 0;
      for (let i = 0; i < alphaSize; i++) { minLen = Math.min(minLen, len[i]!); maxLen = Math.max(maxLen, len[i]!); }
      const perm = new Int32Array(MAX_ALPHA), limit = new Int32Array(MAX_CODE_LEN + 2), base = new Int32Array(MAX_CODE_LEN + 2);
      let pp = 0;
      for (let l = minLen; l <= maxLen; l++) for (let s = 0; s < alphaSize; s++) if (len[s] === l) perm[pp++] = s;
      const count = new Int32Array(MAX_CODE_LEN + 2);
      for (let s = 0; s < alphaSize; s++) count[len[s]!]!++;
      let code = 0, idx = 0;
      for (let l = minLen; l <= maxLen; l++) {
        base[l] = idx - code; // symbol index = code + base[l]
        code += count[l]!;
        idx += count[l]!;
        limit[l] = code - 1;
        code <<= 1;
      }
      limits.push(limit); bases.push(base); perms.push(perm); minLens.push(minLen);
      limit[maxLen + 1] = 0x7fffffff;
      (limit as Int32Array & { max?: number }).max = maxLen;
    }

    // Huffman + RUNA/RUNB + MTF → tt (byte counts)
    const mtf = new Uint8Array(256);
    for (let i = 0; i < 256; i++) mtf[i] = i;
    const unzftab = new Int32Array(256);
    const EOB = alphaSize - 1;
    let n = 0, groupPos = 0, sel = 0, gi = selectors[0]!;
    let runLen = 0, runBit = 1;
    for (;;) {
      if (groupPos === 0) {
        if (sel >= nSelectors) throw new DemoError('bzip2: selectors exhausted');
        gi = selectors[sel++]!;
        groupPos = 50;
      }
      groupPos--;
      const limit = limits[gi]!, base = bases[gi]!, perm = perms[gi]!;
      let l = minLens[gi]!;
      let code = r.bits(l);
      while (code > limit[l]!) {
        l++;
        if (l > MAX_CODE_LEN) throw new DemoError('bzip2: bad Huffman code');
        code = code * 2 + r.bit();
      }
      const sym = perm[code + base[l]!]!;
      if (sym <= 1) { // RUNA / RUNB
        runLen += (sym + 1) * runBit;
        runBit <<= 1;
        if (runLen > blockMax) throw new DemoError('bzip2: run too long');
        continue;
      }
      if (runLen) {
        const b = seqToUnseq[mtf[0]!]!;
        if (n + runLen > blockMax) throw new DemoError('bzip2: block overflow');
        unzftab[b]! += runLen;
        for (; runLen > 0; runLen--) tt[n++] = b;
        runBit = 1;
      }
      if (sym === EOB) break;
      const k = sym - 1;
      const v = mtf[k]!;
      mtf.copyWithin(1, 0, k);
      mtf[0] = v;
      const b = seqToUnseq[v]!;
      unzftab[b]!++;
      if (n >= blockMax) throw new DemoError('bzip2: block overflow');
      tt[n++] = b;
    }
    if (origPtr >= n) throw new DemoError('bzip2: bad origPtr');

    // inverse BWT
    const cftab = new Int32Array(257);
    for (let i = 0, s = 0; i < 256; i++) { cftab[i] = s; s += unzftab[i]!; }
    for (let i = 0; i < n; i++) {
      const b = tt[i]! & 0xff;
      tt[cftab[b]!++]! |= i << 8;
    }
    // undo RLE1 while walking
    let pos = tt[origPtr]! >>> 8;
    let last = -1, same = 0;
    for (let i = 0; i < n; i++) {
      const e = tt[pos]!;
      const b = e & 0xff;
      pos = e >>> 8;
      if (same === 4) {
        for (let k = 0; k < b; k++) put(last);
        same = 0; last = -1;
        continue;
      }
      if (b === last) same++; else { same = 1; last = b; }
      put(b);
    }
  }
  if (!chunks.length) return out.slice(0, op);
  const res = new Uint8Array(total + op);
  let p = 0;
  for (const c of chunks) { res.set(c, p); p += c.length; }
  res.set(out.subarray(0, op), p);
  return res;
}
