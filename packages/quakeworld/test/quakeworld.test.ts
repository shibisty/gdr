import { describe, expect, it } from 'vitest';
import { PF, detectEngine, parseDemo, type Replay } from '@gdrjs/core';
import { allEngines } from '@gdrjs/all';
import { quakeWorldEngine } from '@gdrjs/quakeworld';
import { readSample } from '@gdrjs/test-utils/samples';

/** frags and deaths per player as the server's own statistics (ktxstats) give them */
const KTXSTATS: Record<string, [string, number, number][]> = {
  'duel_holy_vs_dago[bravado]20240426-1659.mvd': [['HoLy', 25, 35], ['dago', 31, 29]],
  '20260220-0409_4on4_pex_vs_red[dm3].mvd': [['namtsui', 33, 64], ['blaze', 36, 47], ['Pierre', 36, 49], ['viag', 25, 71], ['BLooD_DoG(D_P)', 49, 42], ['yeti', 76, 35], ['phylter', 40, 42], ['war', 43, 34]],
  'ctf_blue_vs_red[ctf5]20240520-1925.mvd': [['[CCT]caveron', 29, 15], ['[CCT]bill', 23, 20], ['lwz-velocity', 164, 16], ['lwz-lethalwiz', 140, 26], ['[CCT]Shining', 19, 29], ['lwz-lag', 118, 23], ['lwz-xunito', 128, 14], ['[CCT]djevulsk', 15, 40], ['[CCT]Hemlock', 10, 17], ['lwz-brunelson', 120, 16]],
};

const parse = (f: string): Replay | null => {
  const data = readSample(`quakeworld/${f}`);
  if (!data) return null;
  expect(detectEngine(data.subarray(0, 64), allEngines)?.id).toBe('quakeworld');
  return parseDemo(data, [quakeWorldEngine]);
};

describe('real QuakeWorld MVD demos', () => {
  for (const [f, want] of Object.entries(KTXSTATS)) {
    it(`frags and deaths match ktxstats: ${f}`, () => {
      const rep = parse(f);
      if (!rep) return;
      expect(rep.warnings).toEqual([]);
      for (const [name, frags, deaths] of want) {
        const p = rep.players.find((x) => x.name === name)!;
        expect([name, p.kills, p.deaths]).toEqual([name, frags, deaths]);
      }
    });
  }
  it('dm3: teleports to the two teleporter exits, sounds, projectiles with owners, tracers', () => {
    const rep = parse('20260220-0409_4on4_pex_vs_red[dm3].mvd');
    if (!rep) return;
    const tele = rep.events.filter((e) => e.type === 'teleport');
    expect(tele.length).toBeGreaterThan(150);
    // dm3's info_teleport_destination points: (1328, 544) and (224, -320)
    const exits = [[1328, 544], [224, -320]];
    const atExit = tele.filter((e) => e.type === 'teleport' && exits.some(([x, y]) => Math.hypot(e.to[0] - x!, e.to[1] - y!) < 40));
    expect(atExit.length / tele.length).toBeGreaterThan(0.95);
    const sounds = rep.events.filter((e) => e.type === 'sound');
    expect(sounds.length).toBeGreaterThan(10000);
    expect(sounds.some((e) => e.type === 'sound' && e.name === 'weapons/sgun1.wav' && e.player !== undefined)).toBe(true);
    expect(rep.missiles.filter((m) => m.weapon === 'rocket_launcher').length).toBeGreaterThan(500);
    expect(rep.missiles.every((m) => m.owner !== undefined)).toBe(true);
    expect(rep.events.some((e) => e.type === 'tracer' && e.weapon === 'lightning')).toBe(true);
    // the scoreboard over time, team scores, armour pickups by colour, carried weapons
    const last = new Map<number, number>();
    for (const f of rep.frags) last.set(f.player, f.frags);
    for (const p of rep.players) expect(last.get(p.id)).toBe(p.kills);
    expect(rep.scores.length).toBeGreaterThan(50);
    const picks = rep.events.filter((e) => e.type === 'pickup').map((e) => (e.type === 'pickup' ? e.item : ''));
    for (const it of ['red_armor', 'yellow_armor', 'mega_health', 'quad']) expect(picks).toContain(it);
    expect(rep.inventory.some((l) => l.some((c) => c.items.includes('rocket_launcher')))).toBe(true);
  });
  it('team deathmatch: two sides, positions, stats of every player', () => {
    const rep = parse('20260220-0409_4on4_pex_vs_red[dm3].mvd');
    if (!rep) return;
    expect(rep.info.map).toBe('dm3');
    expect(rep.players.filter((p) => p.team === 2)).toHaveLength(4);
    expect(rep.players.filter((p) => p.team === 3)).toHaveLength(4);
    for (const p of rep.players) {
      const tr = rep.tracks[p.id]!;
      expect(tr.flags.some((f) => f & PF.Alive)).toBe(true);
      expect(new Set(tr.weapon).size).toBeGreaterThan(2);
      expect(Math.max(...tr.armor)).toBeGreaterThan(0);
    }
  });
  it('capture the flag: red / blue and flag events', () => {
    const rep = parse('ctf_blue_vs_red[ctf5]20240520-1925.mvd');
    if (!rep) return;
    expect(rep.players.filter((p) => p.team === 2).every((p) => p.name.startsWith('lwz'))).toBe(true);
    const flags = rep.events.filter((e) => e.type === 'flag').map((e) => e.type === 'flag' && e.action);
    expect(flags).toEqual(expect.arrayContaining(['taken', 'captured', 'returned']));
  });
  it('every sample reads without warnings', () => {
    for (const f of ['1on1_milton_vs_mushi[tron]20240616-1719.mvd', '2on2_sf_vs_red[frobodm2]220104-0915.mvd', 'ffa_5[dm4]20240501-1229.mvd', 'wipeout_red_vs_blue[q3dm6qw]20240406-2028.mvd', 'duel_equ_vs_kaboom[povdmm4]20240422-1038.mvd']) {
      const rep = parse(f);
      if (!rep) continue;
      expect(rep.warnings).toEqual([]);
      expect(rep.events.some((e) => e.type === 'kill')).toBe(true);
    }
  });
});
