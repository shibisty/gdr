import { describe, expect, it } from 'vitest';
import { HUFF_CODES, Q3Msg, fieldsFor, ENTITY_Q3, ENTITY_QL91, PLAYER_QL91 } from '@gdrjs/idtech3';

describe('Huffman code', () => {
  it('is a complete prefix code over all 256 bytes', () => {
    expect(HUFF_CODES.length).toBe(256);
    // Kraft sum of a full binary tree with the NYT leaf: below 1, and the codes are prefix-free
    let kraft = 0;
    for (const c of HUFF_CODES) kraft += 2 ** -c.length;
    expect(kraft).toBeLessThan(1);
    expect(kraft).toBeGreaterThan(0.99);
    const sorted = [...HUFF_CODES].sort();
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.startsWith(sorted[i - 1]!)).toBe(false);
  });
  it('decodes what it encodes', () => {
    const bytes = [0, 1, 255, 37, 128, 7, 66];
    const bits: number[] = [];
    for (const b of bytes) for (const ch of HUFF_CODES[b]!) bits.push(ch === '1' ? 1 : 0);
    const data = new Uint8Array(Math.ceil(bits.length / 8) + 2);
    bits.forEach((b, i) => { if (b) data[i >> 3]! |= 1 << (i & 7); });
    const m = new Q3Msg(data, 0, data.length);
    expect(bytes.map(() => m.u8())).toEqual(bytes);
  });
});

describe('field tables', () => {
  it('match the protocol', () => {
    expect(fieldsFor(68).entity).toBe(ENTITY_Q3);
    expect(ENTITY_Q3.length).toBe(51);
    expect(fieldsFor(91).entity).toBe(ENTITY_QL91);
    expect(ENTITY_QL91.at(-1)![0]).toBe('location');
    expect(PLAYER_QL91.length).toBe(58);
  });
});
