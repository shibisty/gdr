import { describe, expect, it } from 'vitest';
import { BitReader, PF } from '@gdrjs/core';
import { Source1Parser } from '@gdrjs/source1';
import { csgoGame } from '@gdrjs/csgo';
import { source1Engine } from '@gdrjs/all';
import { BitWriter } from '@gdrjs/test-utils/bits';
import { readSample, samplePath } from '@gdrjs/test-utils/samples';
import { readBitCoord, readBitCoordMP, floatDecoder } from '../src/props';
import { FLAGS_NEW } from '../src/sendtables';
import { lzssDecompress } from '../src/legacy';
import { readGamma } from '../src/parser';

describe('prop decoders', () => {
  it('coords', () => {
    // 1 int, 1 fract, sign 1, int 99 (100-1), fract 16 → -100.5
    const w = new BitWriter().bool(true).bool(true).bool(true).bits(99, 14).bits(16, 5);
    expect(readBitCoord(new BitReader(w.done()))).toBe(-100.5);
    // MP: in bounds, has int, positive, 11-bit int 9 → 10, low precision fraction 4/8
    const m = new BitWriter().bool(true).bool(true).bool(false).bits(9, 11).bits(4, 3);
    expect(readBitCoordMP(new BitReader(m.done()), false, true)).toBe(10.5);
  });
  it('quantized floats', () => {
    const d = floatDecoder({ type: 1, name: 'x', flags: 0, priority: 0, dtName: '', numElements: 0, low: 0, high: 360, bits: 8 }, FLAGS_NEW);
    expect(d(new BitReader(new BitWriter().bits(255, 8).done()))).toBeCloseTo(360);
  });
  it('field indices (new way)', () => {
    const p = Object.create(Source1Parser.prototype) as Source1Parser;
    // new way: +1, then 3-bit jump of 2 → index 3, then end marker 0xfff (7 bits 0x7f with 96 → 7 more bits)
    const w = new BitWriter().bool(true).bool(true).bool(false).bool(true).bits(2, 3).bool(false).bool(false).bits(0x7f, 7).bits(0x7f, 7);
    const out: number[] = [];
    p.readFieldIndices(new BitReader(w.done()), out);
    expect(out).toEqual([0, 3]);
  });
});

describe('real Source 1 demos', () => {
  const csgo = readSample(/Python-demoparser[\\/]tests[\\/]test\.dem$/);
  it.skipIf(!csgo)('CS:GO GOTV: players, kills, rounds, positions on the map', () => {
    const r = source1Engine.parse(csgo!);
    expect(r.info).toMatchObject({ game: 'csgo', map: 'de_mirage', tickRate: 64 });
    expect(r.players.filter((p) => !p.bot).length).toBe(10);
    expect(r.rounds.length).toBe(10);
    expect(r.events.filter((e) => e.type === 'kill').length).toBe(96);
    expect(r.teams[2].name).toBe('poebemsya?');
    const tr = r.tracks[1]!;
    const i = r.frames.count >> 1;
    expect(tr.flags[i]! & PF.Present).toBeTruthy();
    expect(Math.abs(tr.x[i]!)).toBeLessThan(4000);
    // grenades with paths and throwers, every kind of CS:GO
    const kinds = new Set(r.grenades.map((g) => g.kind));
    expect([...kinds].sort()).toEqual(['decoy', 'flash', 'he', 'molotov', 'smoke']);
    expect(r.grenades.every((g) => g.thrower !== undefined && g.path.length >= 8)).toBe(true);
    // a smoke projectile stays ~18 s after it lands
    const smoke = r.grenades.find((g) => g.kind === 'smoke')!;
    expect(smoke.tEnd - smoke.t1).toBeGreaterThan(17);
    expect(r.items.length).toBeGreaterThan(50);
    // full inventories: a second flashbang comes from the ammo array
    const all = r.inventory.flat();
    expect(all.some((c) => c.items.includes('knife') && c.items.some((n) => n === 'ak47' || n === 'm4a1' || n === 'awp'))).toBe(true);
    expect(all.some((c) => c.items.filter((n) => n === 'flashbang').length === 2)).toBe(true);
    // shots (weapon_fire) for playback sounds, with the shooter's position
    const shots = r.events.filter((e) => e.type === 'shot');
    expect(shots.length).toBeGreaterThan(1000);
    expect(shots.filter((e) => e.type === 'shot' && e.pos).length).toBe(shots.length);
    // flash blindness (player_blind) with the thrower; stance flags and synthesized footsteps
    const blind = r.events.filter((e) => e.type === 'blind');
    expect(blind.length).toBeGreaterThan(50);
    expect(blind.every((e) => e.type === 'blind' && e.duration > 0)).toBe(true);
    expect(r.tracks.some((t) => t.flags.some((f) => (f & PF.Air) !== 0))).toBe(true);
    expect(r.steps.length / 3).toBeGreaterThan(1000);
  });
  const tf2 = samplePath(/tf2\.dem$/);
  it.skipIf(!tf2)('old branch (TF2, protocol 24): entities without errors, player position', () => {
    const r = source1Engine.parse(readSample(/tf2\.dem$/)!);
    expect(r.info).toMatchObject({ game: 'tf2', map: 'itemtest', demoProtocol: 3 });
    expect(r.warnings).toEqual([]);
    expect(r.players.map((p) => p.name)).toEqual(['Margen67']);
    const tr = r.tracks[0]!;
    expect(tr.flags[r.frames.count - 1]! & PF.Present).toBeTruthy();
    expect(Math.abs(tr.x[r.frames.count - 1]! + 236)).toBeLessThan(2);
  });
  const portal = samplePath(/portal 1 steampipe\.dem$/);
  it.skipIf(!portal)('old branch (Portal SteamPipe): the player moves through the map', () => {
    const r = source1Engine.parse(readSample(/portal 1 steampipe\.dem$/)!);
    expect(r.players.length).toBe(1);
    expect(r.bounds.max[0] - r.bounds.min[0]).toBeGreaterThan(2000);
    expect(r.warnings.filter((w) => !w.startsWith('unknown message'))).toEqual([]);
  });
  const legacy = samplePath(/csgo-legacy-1\.38\.8\.1-de_dust2-bots\.dem$/);
  it.skipIf(!legacy)('CS:GO Legacy, recorded by a player mid-round: entity baselines keep the teams; the map CRC', () => {
    const r = source1Engine.parse(readSample(/csgo-legacy-1\.38\.8\.1-de_dust2-bots\.dem$/)!);
    expect(r.info).toMatchObject({ game: 'csgo', map: 'de_dust2', netProtocol: 13881, mapCrc: 0x8894a0be });
    // T bots that left the recorder's view and came back: their team comes from the entity baseline
    const t = r.players.filter((p) => p.team === 2).map((p) => p.name).sort();
    expect(t).toEqual(['Graham', 'Larry', 'Lester', 'Ryan', 'Yuri']);
    expect(r.players.filter((p) => p.team === 3)).toHaveLength(5);
    // pitch comes as 0..360 on the wire; looking up must be negative, not ~350
    let up = 0;
    for (const tr of r.tracks) for (const p of tr.pitch) { expect(Math.abs(p)).toBeLessThanOrEqual(90); if (p < -1) up++; }
    expect(up).toBeGreaterThan(0);
  });
  const cssNew = samplePath(/css-steam-11003710-de_dust2\.dem$/);
  it.skipIf(!cssNew)('CS:S today (Source 2013, network protocol 24): reads, map MD5', () => {
    const r = source1Engine.parse(readSample(/css-steam-11003710-de_dust2\.dem$/)!);
    expect(r.info).toMatchObject({ game: 'css', map: 'de_dust2', demoProtocol: 3, netProtocol: 24, mapMd5: '5764d7bda143721dc004a33ea0efcf4f' });
    expect(r.warnings).toEqual([]);
    expect(r.players.find((p) => p.name === 'Ducky')?.team).toBe(2);
  });
  const css = samplePath(/auto-20080818-1128-de_dust2\.dem$/);
  it.skipIf(!css)('CS:S 2008 (network protocol 7): string tables, entities, rounds and kills', () => {
    const r = source1Engine.parse(readSample(/auto-20080818-1128-de_dust2\.dem$/)!);
    expect(r.info).toMatchObject({ game: 'css', map: 'de_dust2', demoProtocol: 3, netProtocol: 7 });
    expect(r.warnings).toEqual([]);
    expect(r.info.duration).toBeGreaterThan(5700);
    expect(r.players.some((p) => p.name === 'Empire|imbaG')).toBe(true);
    expect(r.events.filter((e) => e.type === 'kill').length).toBeGreaterThan(400);
    expect(r.rounds.length).toBeGreaterThan(60);
    // no grenade events in this demo: projectiles give paths, the smoke cloud entity gives the cloud time
    expect(r.grenades.length).toBeGreaterThan(700);
    const smokes = r.grenades.filter((g) => g.kind === 'smoke');
    expect(smokes.filter((g) => g.effectEnd !== undefined).length).toBeGreaterThan(smokes.length * 0.9);
    expect(r.items.length).toBeGreaterThan(500);
    expect(r.inventory.flat().some((c) => c.items.includes('m4a1') && c.items.includes('hegrenade'))).toBe(true);
    // dust2 lies within ±3500 units
    expect(r.bounds.max[0] - r.bounds.min[0]).toBeGreaterThan(3000);
    expect(Math.max(...r.bounds.max.map(Math.abs), ...r.bounds.min.map(Math.abs))).toBeLessThan(3500);
  });
  it('Elias-gamma index steps (2004–2008 engine)', () => {
    // 1 → "1", 2 → "010", 3 → "011", 5 → "00101" (zeros, a one, low bits LSB first)
    const w = new BitWriter();
    for (const b of [1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0]) w.bits(b, 1);
    const r = new BitReader(w.done());
    expect([readGamma(r), readGamma(r), readGamma(r), readGamma(r)]).toEqual([1, 2, 3, 5]);
  });
  it('Valve LZSS', () => {
    // "LZSS", size 6, flags 0b00000100 (3rd item is a copy), 'a', 'b', copy pos 1 (2 back), count 4 → "ababab"
    const src = Uint8Array.from([76, 90, 83, 83, 6, 0, 0, 0, 0b00000100, 97, 98, 0x00, 0x13, 0x00, 0x00]);
    expect(new TextDecoder().decode(lzssDecompress(src))).toBe('ababab');
  });
  it('watch table of the CS:GO game layer', () => {
    expect(csgoGame.watch({ id: 0, name: 'CCSPlayer', dtName: 'DT_CSPlayer', props: [], bases: [] })).toHaveProperty('m_iHealth');
  });
});
