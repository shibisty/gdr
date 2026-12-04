import { describe, expect, it } from 'vitest';
import { PF, detectEngine, parseDemo } from '@gdrjs/core';
import { allEngines } from '@gdrjs/all';
import { quakeLiveEngine } from '@gdrjs/quakelive';
import { readSample } from '@gdrjs/test-utils/samples';

describe('real Quake Live demos (dm_73, the practice levels in pak00.pk3)', () => {
  for (const f of ['ql-qzpractice1hall1.dm_73', 'ql-qzpractice1hall3.dm_73', 'ql-qzpractice2hall1.dm_73']) {
    it(f, () => {
      const data = readSample(`quake/${f}`);
      if (!data) return;
      expect(detectEngine(data.subarray(0, 64), allEngines)?.id).toBe('idtech3');
      const rep = parseDemo(data, [quakeLiveEngine]);
      expect(rep.warnings).toEqual([]);
      expect(rep.info.game).toBe('quakelive');
      expect(rep.info.netProtocol).toBe(73);
      expect(rep.info.map).toMatch(/^qzpractice[12]$/);
      expect(rep.info.duration).toBeGreaterThan(10);
      expect(rep.players).toHaveLength(1);
      const tr = rep.tracks[0]!;
      let moved = 0;
      for (let i = 1; i < rep.frames.count; i++) if (tr.flags[i]! & PF.Present && (tr.x[i] !== tr.x[i - 1] || tr.y[i] !== tr.y[i - 1])) moved++;
      expect(moved).toBeGreaterThan(10);
      expect(tr.flags.some((x) => x & PF.Recorder)).toBe(true);
      expect([...tr.hp].some((h) => h > 0)).toBe(true);
    });
  }
  it('shots of the recording player from its playerState events', () => {
    const data = readSample('quake/ql-qzpractice1hall3.dm_73');
    if (!data) return;
    const rep = parseDemo(data, [quakeLiveEngine]);
    const shots = rep.events.filter((e) => e.type === 'shot');
    expect(shots.length).toBeGreaterThan(5);
  });
});
