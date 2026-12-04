import { describe, expect, it } from 'vitest';
import { BitReader, PF, STEP, parseDemo, unpackDemo } from '@gdrjs/core';
import { eventWeapon, shotWeapon } from '../src/parser';
import { cs16Engine as goldsrcEngine } from '@gdrjs/cs16';
import { readDelta, readDeltaDescription, META_DELTA, parseInfo, type DeltaTable } from '@gdrjs/goldsrc';
import { BitWriter } from '@gdrjs/test-utils/bits';
import { readSample } from '@gdrjs/test-utils/samples';

/** encode one delta: mask of fields + values (unsigned integer fields only, as used by META_DELTA ints) */
function writeDelta(w: BitWriter, table: DeltaTable, values: Record<string, number | string>): void {
  const idx = table.map((f, i) => (f.name in values ? i : -1)).filter((i) => i >= 0);
  const bytes = idx.length ? Math.floor(Math.max(...idx) / 8) + 1 : 0;
  w.bits(bytes, 3);
  for (let b = 0; b < bytes; b++) {
    let m = 0;
    for (const i of idx) if (i >> 3 === b) m |= 1 << (i & 7);
    w.bits(m, 8);
  }
  for (const i of idx) {
    const f = table[i]!;
    const v = values[f.name]!;
    if (typeof v === 'string') w.string(v);
    else if (f.type === 4) w.bits(Math.round(v * f.pre), f.bits);
    else w.bits(v, f.bits);
  }
}

describe('delta', () => {
  it('reads field descriptions with the meta table and decodes signed floats', () => {
    const w = new BitWriter();
    writeDelta(w, META_DELTA, { fieldType: 0x80000004, fieldName: 'origin[0]', fieldOffset: 0, fieldSize: 1, significant_bits: 21, premultiply: 8 });
    writeDelta(w, META_DELTA, { fieldType: 16, fieldName: 'angles[1]', fieldOffset: 12, fieldSize: 1, significant_bits: 16 });
    const r = new BitReader(w.done());
    const t = readDeltaDescription(r, 2);
    expect(t[0]).toMatchObject({ name: 'origin[0]', bits: 21, pre: 8, type: 0x80000004 });
    expect(t[1]).toMatchObject({ name: 'angles[1]', bits: 16 });
    // value: origin[0] = -100.5 → sign bit + 20 bits of 804; angles[1] = 90 → 16384 of 65536
    const v = new BitWriter().bits(1, 3).bits(3, 8).bool(true).bits(804, 20).bits(16384, 16);
    const st = readDelta(new BitReader(v.done()), t, {});
    expect(st['origin[0]']).toBeCloseTo(-100.5);
    expect(st['angles[1]']).toBeCloseTo(90);
  });
  it('parses userinfo strings', () => {
    expect(parseInfo('\\name\\Player\\*sid\\7656\\model\\gign')).toEqual({ name: 'Player', '*sid': '7656', model: 'gign' });
  });
});

describe('weapon sounds and events', () => {
  it('maps CS 1.6 fire sounds and client events to weapons', () => {
    expect(['weapons/ak47-1.wav', 'weapons/usp1.wav', 'weapons/glock18-2.wav', 'weapons/m4a1-1.wav', 'weapons/m4a1_unsil-2.wav', 'weapons/scout_fire-1.wav', 'weapons/elite_fire.wav', 'weapons/famas-burst.wav', 'weapons/hegrenade-1.wav'].map(shotWeapon))
      .toEqual(['ak47', 'usp', 'glock', 'm4a1_s', 'm4a1', 'scout', 'elite', 'famas', '']);
    expect(['events/ak47.sc', 'events/mp5n.sc', 'events/elite_left.sc', 'events/createsmoke.sc'].map(eventWeapon)).toEqual(['ak47', 'mp5', 'elite', '']);
  });
});

describe('real GoldSrc demos', () => {
  const nukeZip = readSample('2006-06-30_20h31_JasWebone_Team3D-0606301930-de_nuke.dem.zip');
  it.skipIf(!nukeZip)('CS 1.6 HLTV (protocol 47, zipped): players, kills, rounds', async () => {
    const { data } = await unpackDemo(nukeZip!);
    const r = goldsrcEngine.parse(data);
    expect(r.info).toMatchObject({ game: 'cs16', map: 'de_nuke', hltv: true });
    expect(r.players.length).toBe(10);
    expect(r.events.filter((e) => e.type === 'kill').length).toBe(103);
    expect(r.rounds.filter((x) => x.end !== undefined).length).toBeGreaterThanOrEqual(15);
    expect(r.warnings.filter((w) => !w.startsWith('user message'))).toEqual([]);
    // positions inside the map and some alive frames
    const tr = r.tracks[0]!;
    let alive = 0;
    for (let i = 0; i < r.frames.count; i++) if (tr.flags[i]! & PF.Alive) alive++;
    expect(alive).toBeGreaterThan(1000);
    expect(r.bounds.min[0]).toBeGreaterThan(-4000);
    expect(r.bounds.max[0]).toBeLessThan(4000);
    // thrown grenades (MOVETYPE_BOUNCE) with owners; weapons on the ground; no inventories in HLTV
    expect(new Set(r.grenades.map((g) => g.kind))).toEqual(new Set(['he', 'flash', 'smoke']));
    expect(r.grenades.every((g) => g.thrower !== undefined)).toBe(true);
    expect(r.items.some((i) => i.name === 'ak47')).toBe(true);
    expect(r.inventory.every((x) => x.length === 0)).toBe(true);
    // shots from client weapon events ("events/ak47.sc")
    const shots = r.events.filter((e) => e.type === 'shot');
    expect(shots.length).toBeGreaterThan(1500);
    expect(shots.every((e) => e.type === 'shot' && e.player !== undefined)).toBe(true);
    expect(new Set(shots.map((e) => e.type === 'shot' && e.weapon))).toContain('ak47');
    // stance from gaitsequence/usehull; footsteps, jumps and landings
    const fl = r.tracks.flatMap((t) => [...t.flags]);
    expect(fl.some((f) => (f & PF.Air) !== 0)).toBe(true);
    expect(fl.some((f) => (f & PF.Ducking) !== 0)).toBe(true);
    const kinds = new Set<number>(); for (let i = 2; i < r.steps.length; i += 3) kinds.add(r.steps[i]!);
    expect(kinds).toEqual(new Set([STEP.Step, STEP.Land, STEP.Jump]));
  });
  const inferno = readSample('2008-de_inferno.dem');
  it.skipIf(!inferno)('CS 1.6 HLTV 2008: 34 rounds, ~204 kills', () => {
    const r = parseDemo(inferno!, [goldsrcEngine]);
    expect(r.info.map).toBe('de_inferno');
    expect(r.events.filter((e) => e.type === 'kill').length).toBe(204);
    expect(r.players.filter((p) => p.team === 2 || p.team === 3).length).toBe(10);
  });
  const cz = readSample('czero-steam-de_dust2-bots-pov.dem');
  it.skipIf(!cz)('Condition Zero POV demo (recorded by a player, bots): teams from models, kills without DeathMsg', () => {
    const r = parseDemo(cz!, [goldsrcEngine]);
    expect(r.info).toMatchObject({ game: 'czero', map: 'de_dust2', netProtocol: 48, mapCrc: 0x451b6da9 });
    expect(r.warnings).toEqual([]);
    expect(r.players.filter((p) => p.team === 2).length).toBe(5);
    expect(r.players.filter((p) => p.team === 3).length).toBe(5);
    // ScoreAttrib deaths paired with ScoreInfo frags
    const kills = r.events.filter((e) => e.type === 'kill');
    expect(kills.map((k) => [r.players[k.victim]!.name, k.killer !== undefined ? r.players[k.killer]!.name : null])).toEqual([
      ['Allen', 'Ducky'], ['Fred', 'Walt'], ['Waldo', 'Will'], ['George', 'Opie'], ['Walt', 'Will'],
    ]);
    // the recorder: its view, not the empty origin of its entity
    const rec = r.players.find((p) => p.name === 'Ducky')!.id, i = Math.floor(r.frames.count / 2);
    expect(Math.abs(r.tracks[rec]!.x[i]!)).toBeGreaterThan(100);
  });
  const boot = readSample('bootcamp_test_short.dem');
  it.skipIf(!boot)('Half-Life POV demo', () => {
    const r = goldsrcEngine.parse(boot!);
    expect(r.info).toMatchObject({ game: 'hl1', map: 'boot_camp', netProtocol: 48 });
    expect(r.warnings).toEqual([]);
    expect(r.players.length).toBe(1);
  });
});
