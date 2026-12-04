import { describe, expect, it } from 'vitest';
import { BitReader, PF } from '@gdrjs/core';
import { FieldPath, parseType, quantizedFloat, readFieldPaths, readOp } from '@gdrjs/source2';
import { cs2Engine as source2Engine } from '@gdrjs/cs2';
import { BitWriter } from '@gdrjs/test-utils/bits';
import { readSample } from '@gdrjs/test-utils/samples';

const code = (s: string, w: BitWriter) => { for (const c of s) w.bool(c === '1'); };

describe('field paths', () => {
  it('Huffman op codes', () => {
    const w = new BitWriter();
    code('0', w); code('1111', w); code('11011000110011111', w); code('10', w);
    const r = new BitReader(w.done());
    expect([readOp(r), readOp(r), readOp(r), readOp(r)]).toEqual([0, 11, 18, 39]);
  });
  it('builds paths: +1, push, pop', () => {
    const w = new BitWriter();
    code('0', w); // PlusOne → [0]
    code('0', w); // [1]
    code('11010', w); w.bool(true).bits(2, 2); // PlusN: +2+5 → [8]
    code('11000', w); w.bool(true).bits(3, 2); // PushOneLeftDeltaOneRightNonZero → [9, 3]
    code('110011', w); // PopAllButOnePlusOne → [10]
    code('10', w);
    const out: number[] = [];
    const n = readFieldPaths(new BitReader(w.done()), new FieldPath(), out);
    expect(n).toBe(5);
    expect(out).toEqual([1, 0, 1, 1, 1, 8, 2, 9, 3, 1, 10]);
  });
});

describe('fields', () => {
  it('parses type names', () => {
    expect(parseType('CNetworkUtlVectorBase< CHandle< CBaseModelEntity > >')).toMatchObject({ base: 'CNetworkUtlVectorBase', generic: { base: 'CHandle' } });
    expect(parseType('uint32[64]')).toMatchObject({ base: 'uint32', count: 64 });
    expect(parseType('CCSGameModeRules*')).toMatchObject({ base: 'CCSGameModeRules', pointer: true });
    expect(parseType('CBodyComponent')).toMatchObject({ pointer: true });
  });
  it('quantized float range', () => {
    const d = quantizedFloat(10, 0, 0, 1024);
    expect(d(new BitReader(new BitWriter().bits(0, 10).done()))).toBe(0);
    expect(d(new BitReader(new BitWriter().bits(1023, 10).done()))).toBeCloseTo(1024, 0);
    const z = quantizedFloat(8, 4, -1, 1); // encode zero
    expect(z(new BitReader(new BitWriter().bool(true).done()))).toBe(0);
  });
});

describe('real CS2 demo', () => {
  const cs2 = readSample('test_demo.dem');
  it.skipIf(!cs2)('players, kills, rounds, positions inside de_mirage', () => {
    const r = source2Engine.parse(cs2!);
    expect(r.info).toMatchObject({ game: 'cs2', map: 'de_mirage', tickRate: 64 });
    expect(r.warnings).toEqual([]);
    expect(r.players.length).toBe(10);
    expect(r.rounds.length).toBe(10);
    expect(r.events.filter((e) => e.type === 'kill').length).toBe(73);
    expect(r.bounds.min[0]).toBeGreaterThan(-3500);
    expect(r.bounds.max[1]).toBeLessThan(1500);
    let alive = 0;
    for (let i = 0; i < r.frames.count; i++) if (r.tracks[0]!.flags[i]! & PF.Alive) alive++;
    expect(alive).toBeGreaterThan(3000);
    expect(new Set(r.grenades.map((g) => g.kind)).size).toBeGreaterThanOrEqual(4);
    expect(r.grenades.filter((g) => g.thrower !== undefined).length).toBe(r.grenades.length);
    expect(r.items.length).toBeGreaterThan(20);
    const inv = r.inventory.flat();
    expect(inv.some((c) => c.items.includes('c4'))).toBe(true);
    expect(inv.some((c) => c.items.filter((n) => n === 'flashbang').length === 2)).toBe(true);
  });
});
