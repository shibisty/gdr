// Source 2 field paths: a Huffman-coded sequence of operations on a path of up to 7 indices.

import { DemoError, type BitReader } from '@gdrjs/core';

/** [op, code] — code bits are read one at a time, first character first */
const CODES: [number, string][] = [
  [0, '0'], [39, '10'], [8, '11000'], [2, '110010'], [29, '110011'], [4, '11010'], [30, '110110000'], [38, '1101100010'],
  [35, '1101100011000000'], [34, '1101100011000001'], [27, '110110001100001'], [25, '1101100011000100'], [24, '1101100011000101'],
  [33, '1101100011000110'], [28, '1101100011000111'], [13, '1101100011001000'], [15, '11011000110010010'], [14, '11011000110010011'],
  [6, '110110001100101'], [21, '11011000110011000'], [20, '11011000110011001'], [23, '11011000110011010'], [22, '11011000110011011'],
  [17, '11011000110011100'], [16, '11011000110011101'], [19, '11011000110011110'], [18, '11011000110011111'], [5, '110110001101'],
  [36, '11011000111'], [10, '11011001'], [7, '11011010'], [12, '110110110'], [37, '110110111'], [9, '11011100'], [31, '110111010'],
  [26, '110111011'], [32, '11011110'], [3, '11011111'], [1, '1110'], [11, '1111'],
];

export const FP_END = 39;
const MAXLEN = 17;
/** lookup by the next 17 bits (LSB = first bit): op << 8 | code length */
const TABLE = new Uint16Array(1 << MAXLEN);
for (const [op, code] of CODES) {
  let v = 0;
  for (let i = 0; i < code.length; i++) if (code[i] === '1') v |= 1 << i;
  const len = code.length;
  for (let rest = 0; rest < 1 << (MAXLEN - len); rest++) TABLE[v | (rest << len)] = (op << 8) | len;
}

/** read the next op code */
export function readOp(r: BitReader): number {
  const left = r.bitsLeft;
  let e: number;
  if (left >= MAXLEN) {
    const save = r.pos;
    e = TABLE[r.readBits(MAXLEN)]!;
    r.pos = save + (e & 0xff);
  } else {
    const save = r.pos;
    e = TABLE[r.readBits(left)]!; // missing high bits are zero
    r.pos = save + (e & 0xff);
    if ((e & 0xff) > left) throw new DemoError('field path: out of data');
  }
  return e >>> 8;
}

/** mutable field path */
export class FieldPath {
  path: Int32Array = new Int32Array(7);
  last = 0;
  reset(): void { this.path.fill(0); this.path[0] = -1; this.last = 0; }
  private pop(n: number): void {
    for (let i = 0; i < n; i++) { this.path[this.last] = 0; this.last--; }
    if (this.last < 0) throw new DemoError('field path: pop below root');
  }
  private push(): void {
    this.last++;
    if (this.last > 6) throw new DemoError('field path: too deep');
  }

  op(code: number, r: BitReader): void {
    const p = this.path;
    switch (code) {
      case 0: p[this.last]! += 1; break;
      case 1: p[this.last]! += 2; break;
      case 2: p[this.last]! += 3; break;
      case 3: p[this.last]! += 4; break;
      case 4: p[this.last]! += r.readUBitVarFP() + 5; break;
      case 5: this.push(); p[this.last] = 0; break;
      case 6: this.push(); p[this.last]! += r.readUBitVarFP(); break;
      case 7: p[this.last]! += 1; this.push(); p[this.last] = 0; break;
      case 8: p[this.last]! += 1; this.push(); p[this.last] = r.readUBitVarFP(); break;
      case 9: p[this.last]! += r.readUBitVarFP(); this.push(); p[this.last] = 0; break;
      case 10: p[this.last]! += r.readUBitVarFP() + 2; this.push(); p[this.last] = r.readUBitVarFP() + 1; break;
      case 11: p[this.last]! += r.readBits(3) + 2; this.push(); p[this.last] = r.readBits(3) + 1; break;
      case 12: p[this.last]! += r.readBits(4) + 2; this.push(); p[this.last] = r.readBits(4) + 1; break;
      case 13: this.push(); p[this.last]! += r.readUBitVarFP(); this.push(); p[this.last]! += r.readUBitVarFP(); break;
      case 14: this.push(); p[this.last] = r.readBits(5); this.push(); p[this.last] = r.readBits(5); break;
      case 15: for (let i = 0; i < 3; i++) { this.push(); p[this.last]! += r.readUBitVarFP(); } break;
      case 16: for (let i = 0; i < 3; i++) { this.push(); p[this.last] = r.readBits(5); } break;
      case 17: p[this.last]! += 1; for (let i = 0; i < 2; i++) { this.push(); p[this.last]! += r.readUBitVarFP(); } break;
      case 18: p[this.last]! += 1; for (let i = 0; i < 2; i++) { this.push(); p[this.last]! += r.readBits(5); } break;
      case 19: p[this.last]! += 1; for (let i = 0; i < 3; i++) { this.push(); p[this.last]! += r.readUBitVarFP(); } break;
      case 20: p[this.last]! += 1; for (let i = 0; i < 3; i++) { this.push(); p[this.last]! += r.readBits(5); } break;
      case 21: p[this.last]! += r.readUBitVar() + 2; for (let i = 0; i < 2; i++) { this.push(); p[this.last]! += r.readUBitVarFP(); } break;
      case 22: p[this.last]! += r.readUBitVar() + 2; for (let i = 0; i < 2; i++) { this.push(); p[this.last]! += r.readBits(5); } break;
      case 23: p[this.last]! += r.readUBitVar() + 2; for (let i = 0; i < 3; i++) { this.push(); p[this.last]! += r.readUBitVarFP(); } break;
      case 24: p[this.last]! += r.readUBitVar() + 2; for (let i = 0; i < 3; i++) { this.push(); p[this.last]! += r.readBits(5); } break;
      case 25: {
        const n = r.readUBitVar();
        p[this.last]! += r.readUBitVar();
        for (let i = 0; i < n; i++) { this.push(); p[this.last]! += r.readUBitVarFP(); }
        break;
      }
      case 26: {
        for (let i = 0; i <= this.last; i++) if (r.readBit()) p[i]! += r.readVarS32() + 1;
        const n = r.readUBitVar();
        for (let i = 0; i < n; i++) { this.push(); p[this.last] = r.readUBitVarFP(); }
        break;
      }
      case 27: this.pop(1); p[this.last]! += 1; break;
      case 28: this.pop(1); p[this.last]! += r.readUBitVarFP() + 1; break;
      case 29: this.pop(this.last); p[0]! += 1; break;
      case 30: this.pop(this.last); p[0]! += r.readUBitVarFP() + 1; break;
      case 31: this.pop(this.last); p[0]! += r.readBits(3) + 1; break;
      case 32: this.pop(this.last); p[0]! += r.readBits(6) + 1; break;
      case 33: this.pop(r.readUBitVarFP()); p[this.last]! += 1; break;
      case 34: this.pop(r.readUBitVarFP()); p[this.last]! += r.readVarS32(); break;
      case 35: {
        this.pop(r.readUBitVarFP());
        for (let i = 0; i <= this.last; i++) if (r.readBit()) p[i]! += r.readVarS32();
        break;
      }
      case 36: for (let i = 0; i <= this.last; i++) if (r.readBit()) p[i]! += r.readVarS32(); break;
      case 37: p[this.last - 1]! += 1; break;
      case 38: for (let i = 0; i <= this.last; i++) if (r.readBit()) p[i]! += r.readBits(4) - 7; break;
      default: throw new DemoError(`field path: unknown op ${code}`);
    }
  }
}

/**
 * Read all field paths of one entity update into `out` (flat: len, i0..i(len-1), len, ...). Returns the number of paths.
 */
export function readFieldPaths(r: BitReader, fp: FieldPath, out: number[]): number {
  fp.reset();
  out.length = 0;
  let n = 0;
  for (;;) {
    const op = readOp(r);
    if (op === FP_END) return n;
    fp.op(op, r);
    const len = fp.last + 1;
    out.push(len);
    for (let i = 0; i < len; i++) out.push(fp.path[i]!);
    n++;
  }
}
