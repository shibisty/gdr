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
  for (const [f, map] of [['q2rr-baseq2-demo1.dm2', 'base2'], ['q2rr-baseq2-rdemo2.dm2', 'rsewer2'], ['q2rr-baseq2-xdemo1.dm2', 'xhangar2']] as const) {
    it(`re-release (KEX, protocol 2022): ${f}`, () => {
      const data = readSample(`quake/${f}`);
      if (!data) return;
      expect(detectEngine(data.subarray(0, 64), allEngines)?.id).toBe('quake2');
      const rep = parseDemo(data, [quake2Engine]);
      expect(rep.warnings).toEqual([]);
      expect(rep.info.netProtocol).toBe(2022);
      expect(rep.info.map).toBe(map);
      expect(rep.info.tickRate).toBe(40);
      expect(rep.players.map((p) => p.name)).toEqual(['Paril']);
      const tr = rep.tracks[0]!;
      let moved = 0;
      for (let i = 1; i < rep.frames.count; i++) if (tr.x[i] !== tr.x[i - 1] || tr.y[i] !== tr.y[i - 1]) moved++;
      expect(moved).toBeGreaterThan(20);
      expect([...tr.yaw].every((y) => y >= 0 && y < 360)).toBe(true);
      expect(rep.events.filter((e) => e.type === 'shot').length).toBeGreaterThan(10);
      // muzzle flash sounds and bullet tracers
      expect(rep.events.some((e) => e.type === 'sound' && e.name.startsWith('weapons/'))).toBe(true);
      expect(rep.events.some((e) => e.type === 'tracer')).toBe(true);
    });
  }
});
