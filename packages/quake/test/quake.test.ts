import { describe, expect, it } from 'vitest';
import { PF, detectEngine, parseDemo } from '@gdrjs/core';
import { allEngines } from '@gdrjs/all';
import { obituary, quakeEngine } from '@gdrjs/quake';
import { readSample } from '@gdrjs/test-utils/samples';

describe('obituaries', () => {
  const names = ['Ranger', 'Bob'];
  const nameAt = (text: string) => (from: number) => {
    for (let i = 0; i < names.length; i++) if (text.startsWith(names[i]!, from)) return { slot: i, end: from + names[i]!.length };
    return null;
  };
  const ob = (t: string) => obituary(t, t.indexOf(' '), nameAt(t));
  it('reads killer, weapon and order', () => {
    expect(ob("Ranger rides Bob's rocket\n")).toEqual({ killer: 1, weapon: 'rocket_launcher' });
    expect(ob('Bob rips Ranger a new one\n')).toEqual({ killer: 0, weapon: 'rocket_launcher', killerFirst: true });
    expect(ob('Ranger sucks it down\n')).toEqual({ weapon: 'water' });
    expect(ob('Ranger was slain by a Death Knight\n')).toEqual({ weapon: 'death knight' });
    expect(ob('Ranger says hi')).toBeNull();
  });
});

describe('real Quake demos', () => {
  const demos = ['q1-id1-demo1.dem', 'q1-id1-demo2.dem', 'q1-id1-demo3.dem', 'q1-hipnotic-hipdemo1.dem', 'q1-rogue-demo1.dem', 'q1rr-dopa-demo1.dem'];
  for (const f of demos) {
    it(f, () => {
      const data = readSample(`quake/${f}`);
      if (!data) return;
      expect(detectEngine(data.subarray(0, 64), allEngines)?.id).toBe('quake');
      const rep = parseDemo(data, [quakeEngine]);
      expect(rep.warnings).toEqual([]);
      expect(rep.info.netProtocol).toBe(15);
      expect(rep.info.map).toMatch(/^\w+$/);
      expect(rep.info.duration).toBeGreaterThan(10);
      expect(rep.players.length).toBeGreaterThan(0);
      const tr = rep.tracks[0]!;
      let moved = 0;
      for (let i = 1; i < rep.frames.count; i++) if (tr.flags[i]! & PF.Present && (tr.x[i] !== tr.x[i - 1] || tr.y[i] !== tr.y[i - 1])) moved++;
      expect(moved).toBeGreaterThan(10);
      expect(tr.flags.some((f) => f & PF.Recorder)).toBe(true);
      expect([...tr.hp].some((h) => h > 0)).toBe(true);
    });
  }
  it('demo1: e1m3, the recording player and its weapons', () => {
    const data = readSample('quake/q1-id1-demo1.dem');
    if (!data) return;
    const rep = parseDemo(data, [quakeEngine]);
    expect(rep.info.map).toBe('e1m3');
    const weapons = new Set([...rep.tracks[0]!.weapon].map((w) => rep.strings[w]));
    expect(weapons.size).toBeGreaterThan(1);
  });
  it('deathmatch: kills from obituaries, frags from the scoreboard', () => {
    const data = readSample('quake/q1-hipnotic-hipdemo4.dem');
    if (!data) return;
    const rep = parseDemo(data, [quakeEngine]);
    const kills = rep.events.filter((e) => e.type === 'kill');
    expect(kills.length).toBeGreaterThan(15);
    const par = rep.players.find((p) => p.name === 'ParadoX')!;
    expect(par.kills).toBe(13);
    expect(kills.some((k) => k.type === 'kill' && k.killer === par.id && k.weapon === 'mjolnir')).toBe(true);
    // sounds by sample name, shots from weapon sounds, projectiles, shotgun tracers, teleports
    expect(rep.events.some((e) => e.type === 'sound' && e.name.startsWith('misc/r_tele'))).toBe(true);
    expect(rep.missiles.some((m) => m.weapon === 'rocket_launcher')).toBe(true);
    expect(rep.events.some((e) => e.type === 'tracer' && e.weapon === 'shotgun')).toBe(true);
    expect(rep.events.some((e) => e.type === 'teleport')).toBe(true);
  });
  it('capture the flag: teams by colour, flag events', () => {
    const data = readSample('quake/q1-rogue-demo3.dem');
    if (!data) return;
    const rep = parseDemo(data, [quakeEngine]);
    expect(rep.players.filter((p) => p.team === 2).length).toBe(3);
    expect(rep.players.filter((p) => p.team === 3).length).toBe(3);
    const flags = rep.events.filter((e) => e.type === 'flag');
    expect(flags.map((f) => f.type === 'flag' && f.action)).toEqual(expect.arrayContaining(['taken', 'captured']));
  });
});
