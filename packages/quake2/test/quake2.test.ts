import { describe, expect, it } from 'vitest';
import { PF, detectEngine, parseDemo } from '@gdrjs/core';
import { allEngines } from '@gdrjs/all';
import { quake2Engine } from '@gdrjs/quake2';
import { readSample } from '@gdrjs/test-utils/samples';

describe('real Quake II demos', () => {
  const demos: [string, number, string][] = [
    ['q2-baseq2-demo1.dm2', 26, 'base2'], ['q2-baseq2-demo2.dm2', 26, 'waste2'], ['q2-rogue-demo1.dm2', 34, ''], ['q2-rogue-demo2.dm2', 34, ''], ['q2-rogue-demo3.dm2', 34, 'rdm6'], ['q2-xatrix-xdemo1.dm2', 32, ''],
  ];
  for (const [f, proto, map] of demos) {
    it(f, () => {
      const data = readSample(`quake/${f}`);
      if (!data) return;
      expect(detectEngine(data.subarray(0, 64), allEngines)?.id).toBe('quake2');
      const rep = parseDemo(data, [quake2Engine]);
      expect(rep.warnings).toEqual([]);
      expect(rep.info.netProtocol).toBe(proto);
      if (map) expect(rep.info.map).toBe(map);
      expect(rep.info.duration).toBeGreaterThan(10);
      const tr = rep.tracks[0]!;
      let moved = 0;
      for (let i = 1; i < rep.frames.count; i++) if (tr.flags[i]! & PF.Present && (tr.x[i] !== tr.x[i - 1] || tr.y[i] !== tr.y[i - 1])) moved++;
      expect(moved).toBeGreaterThan(10);
      expect([...tr.hp].some((h) => h > 0)).toBe(true);
      expect(new Set([...tr.weapon].map((w) => rep.strings[w])).size).toBeGreaterThan(1);
    });
  }
  it('re-release demos are recognised and refused clearly', () => {
    const data = readSample('quake/q2rr-baseq2-demo1.dm2');
    if (!data) return;
    expect(detectEngine(data.subarray(0, 64), allEngines)?.id).toBe('quake2');
    expect(() => parseDemo(data, [quake2Engine])).toThrow(/re-release/);
  });
});
