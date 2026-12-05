import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { deflateSync, deflateRawSync } from 'node:zlib';
import {
  BitReader, PF, STEP, ReplayBuilder, bunzip2, inflateSync, stepIndex, frameAt, grenadeAt, inventoryAt, lerpAngle, pbDecode, snappyDecompress, unpackDemo,
  zipEntries, teamNameAt, bspMapCrc, mapCrcMatches, type DemoInfo,
} from '@gdrjs/core';
import { weaponName, itemDefName } from '@gdrjs/cstrike';
import { BitWriter, PbWriter } from '@gdrjs/test-utils/bits';

const info = (): DemoInfo => ({ engine: 'goldsrc', format: 'HLDEMO', game: 'cs16', gameDir: 'cstrike', map: 'de_test', server: '', client: '', demoProtocol: 5, netProtocol: 48, duration: 0, ticks: 0, frames: 0, tickRate: 0 });

describe('BitReader', () => {
  it('reads bits LSB-first, varints, ubitvar, strings', () => {
    const w = new BitWriter().bits(5, 3).bits(0xabcd, 16).bits(0xdeadbeef, 32).bool(true).varU32(300).ubitvar(5).ubitvar(200).ubitvar(3000).ubitvar(123456).string('héllo').bits(-3 & 0x3ff, 10);
    const r = new BitReader(w.done());
    expect(r.readBits(3)).toBe(5);
    expect(r.readBits(16)).toBe(0xabcd);
    expect(r.readBits(32)).toBe(0xdeadbeef);
    expect(r.readBit()).toBe(true);
    expect(r.readVarU32()).toBe(300);
    expect(r.readUBitVar()).toBe(5);
    expect(r.readUBitVar()).toBe(200);
    expect(r.readUBitVar()).toBe(3000);
    expect(r.readUBitVar()).toBe(123456);
    expect(r.readString()).toBe('héllo');
    expect(r.readSBits(10)).toBe(-3);
  });
  it('throws past the end instead of looping', () => {
    const r = new BitReader(new Uint8Array([1]));
    r.readBits(8);
    expect(() => r.readBit()).toThrow(/out of data/);
  });
  it('zigzag varints and floats', () => {
    const w = new BitWriter().varU32(7).varU32(8);
    const f = new Float32Array([3.5]);
    const b = new Uint8Array(f.buffer);
    for (const x of b) w.byte(x);
    const r = new BitReader(w.done());
    expect(r.readVarS32()).toBe(-4);
    expect(r.readVarS32()).toBe(4);
    expect(r.readF32()).toBe(3.5);
  });
});

describe('protobuf', () => {
  it('decodes scalars, strings, nested and repeated (packed too)', () => {
    const inner = new PbWriter().uint(1, 42).string(2, 'key');
    const m = new PbWriter().uint(1, 150).string(2, 'name').bool(3, true).float(4, 1.25).msg(5, inner).msg(5, inner).uint(6, -2).uint(9, 99);
    const packed = new PbWriter();
    m.bytes(7, Uint8Array.from([1, 2, 3]));
    void packed;
    const d = pbDecode<any>(m.done(), {
      1: ['a', 'uint'], 2: ['b', 'string'], 3: ['c', 'bool'], 4: ['f', 'float'],
      5: ['n', { 1: ['x', 'uint'], 2: ['y', 'string'] }, 'r'], 6: ['neg', 'int'], 7: ['p', 'uint', 'r'],
    });
    expect(d.a).toBe(150);
    expect(d.b).toBe('name');
    expect(d.c).toBe(true);
    expect(d.f).toBe(1.25);
    expect(d.n).toEqual([{ x: 42, y: 'key' }, { x: 42, y: 'key' }]);
    expect(d.neg).toBe(-2);
    expect(d.p).toEqual([1, 2, 3]);
  });
});

describe('snappy', () => {
  it('literals and copies', () => {
    // "abcabcabcabcX": literal "abc" (tag 2<<2), copy-1 len 9 off 3, literal "X"
    const src = Uint8Array.from([13, 2 << 2, 97, 98, 99, 1 | ((9 - 4) << 2), 3, 0, 88]);
    expect(new TextDecoder().decode(snappyDecompress(src))).toBe('abcabcabcabcX');
  });
});

describe('inflate', () => {
  it('matches zlib for stored, fixed and dynamic blocks', () => {
    const text = new TextEncoder().encode('cs 1312 "Player\\male/grunt"\n'.repeat(300) + 'x'.repeat(5000));
    const rnd = Uint8Array.from({ length: 70000 }, (_, i) => (i * 2654435761) >>> 24);
    for (const data of [text, rnd, new Uint8Array(0), new Uint8Array([1, 2, 3])]) {
      for (const level of [0, 1, 9]) {
        expect(inflateSync(deflateSync(data, { level }), true)).toEqual(data);
        expect(inflateSync(deflateRawSync(data, { level }))).toEqual(data);
      }
    }
  });
});

describe('bzip2', () => {
  it('matches python bz2', () => {
    const c = Uint8Array.from(Buffer.from('QlpoOTFBWSZTWZtQPzcAAI3/////////////////////////////////////////////sAGZRAU///VVUmAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJMABMAATAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAj1VU9TJiMjRoGIDAhoA000aaaA0000YmmmgyBvUTCZMRo0aMg0DRoNDQBhNAMgGIA0wI0NAANNAaDQANAMOdYSqRREEVCsK5WhYFkWitiiIIti4V0rwulfLALxYSxFjLIWUXxgGEsxZy0FpLUWsYhjGQZRmGcthbS3CiIJbyVpYlqXJemCYpkmaaJqmybpwnKdJ2niep8n6gKCoShm8wY4Dq4omFHIww44ccx0FTqLQs4hEdh2MSO5ih4MWYwxpjh5Hox5kDImSMmPZekQBgBEe1B5RAG1EEVxREAekQRWFQ+D6ZQfh/IAgTKkEQZliEIUhjLmYIczJmiILuvC8r0va+L6vy/sAwLBMGwjCsMw7EMSxTFsYxrHMeyDIskybKMqyzLswzLNM2zjOs8z7QNC0TRtI0rTNO1DUtU1bWNa1zXtg2LZNm2jats27cNy3Tdt43rfN+4DguE4biOK4zjuQ5LlOW5jmuc57oOi6Tpuo6rrOu7Dsu07buO67zvvA8LxPG8jyvM870PS9T1vY9r3Pe+D4vk+b6Pq+z7vw/L9P2/j+v8LuSKcKEhNqB+bgA==', 'base64'));
    const d = bunzip2(c);
    expect(d.length).toBe(1956);
    expect(createHash('sha256').update(d).digest('hex')).toBe('b071ec18be07dae4dc08a283a154da7a0662344a1f5e474b4e6c8ccebc5e1a88');
  });
});

describe('archives', () => {
  it('unpacks gzip and finds .dem in zip', async () => {
    const payload = new TextEncoder().encode('HLDEMO\0\0 payload payload payload');
    const gz = new Uint8Array(await new Response(new Blob([payload]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    const u = await unpackDemo(gz, 'x.dem.gz');
    expect(u.name).toBe('x.dem');
    expect(new TextDecoder().decode(u.data)).toBe(new TextDecoder().decode(payload));
    // stored zip with one file
    const name = new TextEncoder().encode('a/b.dem');
    const loc = new Uint8Array(30 + name.length + payload.length);
    const dv = new DataView(loc.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint32(18, payload.length, true); dv.setUint32(22, payload.length, true); dv.setUint16(26, name.length, true);
    loc.set(name, 30); loc.set(payload, 30 + name.length);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint32(20, payload.length, true); cv.setUint32(24, payload.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, 0, true);
    cd.set(name, 46);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true); ev.setUint32(12, cd.length, true); ev.setUint32(16, loc.length, true);
    const zip = new Uint8Array([...loc, ...cd, ...end]);
    expect(zipEntries(zip).map((e) => e.name)).toEqual(['a/b.dem']);
    const z = await unpackDemo(zip);
    expect(z.name).toBe('a/b.dem');
    expect(z.data).toEqual(payload);
  });
  it('RAR and 7z: a clear "unsupported" error', async () => {
    const rar = new TextEncoder().encode('Rar!\x1a\x07\x00....');
    await expect(unpackDemo(rar, 'x.rar')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(unpackDemo(Uint8Array.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]), 'x.7z')).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('ReplayBuilder', () => {
  it('samples at a fixed rate, counts kills, keeps rounds and scores', () => {
    const b = new ReplayBuilder(info(), { sampleRate: 4 });
    const a = b.player('a', { name: 'A' }), v = b.player('v', { name: 'V' });
    b.state(a).team = 2; b.state(v).team = 3;
    for (const id of [a, v]) b.state(id).flags = PF.Present | PF.Alive;
    b.time(0, 0);
    b.roundStart();
    for (let t = 0; t <= 2; t += 0.05) { b.state(a).x = t * 100; b.time(t, Math.round(t * 64)); }
    b.kill(v, a, 'ak47', { headshot: true });
    b.roundEnd(2, 'ter_win');
    b.score(2, 1);
    b.time(3, 192);
    b.roundStart();
    const r = b.finish();
    expect(r.frames.count).toBeGreaterThanOrEqual(9);
    expect(r.frames.time[1]! - r.frames.time[0]!).toBeCloseTo(0.25, 1);
    expect(r.players[a]!.kills).toBe(1);
    expect(r.players[a]!.headshots).toBe(1);
    expect(r.players[v]!.deaths).toBe(1);
    expect(r.rounds[0]).toMatchObject({ num: 1, winner: 2, reason: 'ter_win', scoreT: 1, scoreCT: 0 });
    expect(r.rounds.length).toBe(2);
    const i = frameAt(r.frames, 1.0);
    expect(r.tracks[a]!.x[i]).toBeGreaterThan(80);
    expect(r.tracks[v]!.flags[r.frames.count - 1]! & PF.Alive).toBe(0);
  });
  it('grenade paths, items on the ground and inventories', () => {
    const b = new ReplayBuilder(info(), { sampleRate: 8 });
    const a = b.player('a', { name: 'A' });
    b.time(0, 0);
    // a smoke flies 1 s, lands, stays 3 s; its cloud is reported separately
    for (let t = 0; t <= 1; t += 1 / 64) { b.time(t, Math.round(t * 64)); b.projectile('p1', 'smoke', a, t * 640, 0, 64 - t * 64); }
    for (let t = 1; t <= 4; t += 1 / 64) { b.time(t, Math.round(t * 64)); b.projectile('p1', 'smoke', a, 640, 0, 0); }
    b.projectileGone('p1');
    b.grenadeEffect('smoke', 640, 0, 1.05, 3.9);
    b.groundItem('w1', 'ak47', 100, 100, 0);
    b.inventory(a, ['knife', 'glock', 'flashbang', 'flashbang']);
    b.time(5, 320);
    b.inventory(a, ['glock', 'knife', 'flashbang', 'flashbang']); // same set in another order: no change
    b.groundItem('w1', 'ak47', 100, 101, 0); // jitter is not a move
    b.time(7, 448);
    b.groundItemGone('w1');
    b.inventory(a, ['knife', 'glock', 'flashbang', 'flashbang', 'ak47']);
    const r = b.finish();
    expect(r.grenades.length).toBe(1);
    const g = r.grenades[0]!;
    expect(g).toMatchObject({ kind: 'smoke', thrower: a, t0: 0, effectStart: 1.05, effectEnd: 3.9 });
    expect(g.t1).toBeCloseTo(1, 1);
    expect(g.tEnd).toBeCloseTo(4, 1);
    expect(g.path.length / 4).toBeGreaterThan(50);
    expect(grenadeAt(g, 0.5)![0]).toBeCloseTo(320, -1);
    expect(grenadeAt(g, 3)).toEqual([640, 0, 0]);
    expect(r.items).toEqual([{ name: 'ak47', t0: 4, t1: 7, pos: [100, 100, 0] }]);
    expect(r.inventory[a]!.length).toBe(2);
    expect(inventoryAt(r, a, 4.5)).toEqual(['flashbang', 'flashbang', 'glock', 'knife']);
    expect(inventoryAt(r, a, 8)).toContain('ak47');
  });
  it('drops restarted rounds', () => {
    const b = new ReplayBuilder(info());
    b.time(0, 0); b.roundStart();
    b.time(10, 640); b.roundStart();
    b.time(50, 3200); b.roundEnd(3, 'ct_win');
    const r = b.finish();
    expect(r.rounds.map((x) => [x.num, x.start])).toEqual([[1, 10]]);
  });
});

describe('helpers', () => {
  it('footsteps, jumps and landings from movement', () => {
    const b = new ReplayBuilder(info(), { sampleRate: 8 });
    const id = b.player('a', { name: 'A' });
    const s = b.state(id);
    s.flags = PF.Present | PF.Alive;
    let t = 0;
    const run = (secs: number, speed: number, flags = 0) => { for (let i = 0; i < secs * 64; i++) { t += 1 / 64; s.x += speed / 64; s.flags = PF.Present | PF.Alive | flags; b.time(t, Math.round(t * 64)); } };
    run(2, 250); // ~500 units: ~6 steps
    run(2, 120); // walking: silent
    run(1, 250, PF.Ducking); // crouch: silent
    s.flags = PF.Present | PF.Alive | PF.Air; t += 0.05; b.time(t, 0);
    s.z += 20; t += 0.1; b.time(t, 0);
    s.z -= 20; t += 0.4; b.time(t, 0);
    s.flags = PF.Present | PF.Alive; t += 0.05; b.time(t, 0);
    const r = b.finish();
    const k = [0, 0, 0]; for (let i = 2; i < r.steps.length; i += 3) k[r.steps[i]!]!++;
    expect(k[STEP.Step]).toBeGreaterThanOrEqual(5);
    expect(k[STEP.Step]).toBeLessThanOrEqual(7);
    expect(k[STEP.Jump]).toBe(1);
    expect(k[STEP.Land]).toBe(1);
    expect(stepIndex(r.steps, 1)).toBeGreaterThan(0);
  });

  it('angles and weapons', () => {
    expect(lerpAngle(350, 10, 0.5)).toBeCloseTo(360);
    expect(weaponName('weapon_knife_t')).toBe('knife');
    expect(weaponName('m4a1_silencer')).toBe('m4a1_s');
    expect(itemDefName(61)).toBe('usp_s');
    expect(itemDefName(507)).toBe('knife');
  });
});

describe('team names', () => {
  it('follow the sides over time (names swap at half time)', () => {
    const b = new ReplayBuilder(info());
    b.time(0, 0);
    b.teamName(2, 'Immortals'); b.teamName(3, 'Gambit');
    b.time(100, 6400);
    b.teamName(2, 'Gambit'); b.teamName(3, 'Immortals');
    b.time(200, 12800);
    const r = b.finish();
    expect(teamNameAt(r, 2, 50)).toBe('Immortals');
    expect(teamNameAt(r, 3, 50)).toBe('Gambit');
    expect(teamNameAt(r, 2, 150)).toBe('Gambit');
    expect(teamNameAt(r, 3, 150)).toBe('Immortals');
    expect(r.teams[2].name).toBe('Gambit');
  });
});

describe('map file CRC', () => {
  it('matches plain and GoldSrc-scrambled demo values (real de_inferno / boot_camp)', () => {
    expect(mapCrcMatches({ mapCrc: 0x84369235 }, 0x84369235)).toBe(true);
    expect(mapCrcMatches({ mapCrcMunged: 0x20ae9814 }, 0xb1c0eedf)).toBe(true);
    expect(mapCrcMatches({ mapCrcMunged: 0xf3ca1839 }, 0x97408a07)).toBe(true);
    expect(mapCrcMatches({ mapCrcMunged: 0x20ae9814 }, 0x97408a07)).toBe(false);
    expect(mapCrcMatches({}, 0x97408a07)).toBe(false);
  });
  it('CRC_MapFile skips the entity lump', () => {
    const bsp = new Uint8Array(4 + 15 * 8 + 8);
    const dv = new DataView(bsp.buffer);
    dv.setInt32(0, 30, true);
    dv.setInt32(4, 124, true); dv.setInt32(8, 4, true); // entities: bytes 124..127
    dv.setInt32(12, 128, true); dv.setInt32(16, 4, true); // lump 1: bytes 128..131
    bsp.set([1, 2, 3, 4], 124); bsp.set([0x61, 0x62, 0x63, 0x64], 128);
    const a = bspMapCrc(bsp);
    bsp.set([9, 9, 9, 9], 124);
    expect(bspMapCrc(bsp)).toBe(a);
    expect((~a >>> 0).toString(16)).toBe('ed82cd11'); // crc32("abcd")
  });
});
