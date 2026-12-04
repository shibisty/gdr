// Quake II demos (.dm2): protocol 26 (v3.0–3.05) and 34 (3.14 and later, the mission packs, most ports).
// A .dm2 is blocks of i32 length + server messages; length -1 ends the file. The server sends a frame every 100 ms:
// svc_frame, then svc_playerinfo (the recording player, delta from an older frame) and svc_packetentities
// (entities delta from the same older frame, or from the baselines).

import { ByteReader, DemoError, PF, ReplayBuilder, Ticker, readObituary, type DemoInfo, type ParseOptions, type Replay, type TeamId } from '@gdrjs/core';
import { QUAKE2_OBITUARIES } from './obituary';

export const SVC: Readonly<Record<string, number>> = {
  bad: 0, muzzleflash: 1, muzzleflash2: 2, temp_entity: 3, layout: 4, inventory: 5, nop: 6, disconnect: 7, reconnect: 8,
  sound: 9, print: 10, stufftext: 11, serverdata: 12, configstring: 13, spawnbaseline: 14, centerprint: 15, download: 16,
  playerinfo: 17, packetentities: 18, deltapacketentities: 19, frame: 20,
};

/** configstring indices */
export const CS: Readonly<Record<'NAME' | 'CDTRACK' | 'MAXCLIENTS' | 'MAPCHECKSUM' | 'MODELS' | 'SOUNDS' | 'IMAGES' | 'LIGHTS' | 'ITEMS' | 'PLAYERSKINS' | 'GENERAL', number>> = { NAME: 0, CDTRACK: 1, MAXCLIENTS: 30, MAPCHECKSUM: 31, MODELS: 32, SOUNDS: 288, IMAGES: 544, LIGHTS: 800, ITEMS: 1056, PLAYERSKINS: 1312, GENERAL: 1568 };

const U = {
  ORIGIN1: 1 << 0, ORIGIN2: 1 << 1, ANGLE2: 1 << 2, ANGLE3: 1 << 3, FRAME8: 1 << 4, EVENT: 1 << 5, REMOVE: 1 << 6, MOREBITS1: 1 << 7,
  NUMBER16: 1 << 8, ORIGIN3: 1 << 9, ANGLE1: 1 << 10, MODEL: 1 << 11, RENDERFX8: 1 << 12, EFFECTS8: 1 << 14, MOREBITS2: 1 << 15,
  SKIN8: 1 << 16, FRAME16: 1 << 17, RENDERFX16: 1 << 18, EFFECTS16: 1 << 19, MODEL2: 1 << 20, MODEL3: 1 << 21, MODEL4: 1 << 22,
  MOREBITS3: 1 << 23, OLDORIGIN: 1 << 24, SKIN16: 1 << 25, SOUND: 1 << 26, SOLID: 1 << 27,
};
const PS = {
  M_TYPE: 1 << 0, M_ORIGIN: 1 << 1, M_VELOCITY: 1 << 2, M_TIME: 1 << 3, M_FLAGS: 1 << 4, M_GRAVITY: 1 << 5, M_DELTA_ANGLES: 1 << 6,
  VIEWOFFSET: 1 << 7, VIEWANGLES: 1 << 8, KICKANGLES: 1 << 9, BLEND: 1 << 10, FOV: 1 << 11, WEAPONINDEX: 1 << 12, WEAPONFRAME: 1 << 13, RDFLAGS: 1 << 14,
};
const STAT = { HEALTH: 1, ARMOR: 5, FRAGS: 14 };
const PM_DEAD = 2, PM_GIB = 3;

/** muzzle flash numbers of players (MZ_*) → weapon */
const MUZZLE: Record<number, string> = {
  0: 'blaster', 1: 'machinegun', 2: 'shotgun', 3: 'chaingun', 4: 'chaingun', 5: 'chaingun', 6: 'railgun', 7: 'rocket_launcher',
  8: 'grenade_launcher', 12: 'bfg', 13: 'super_shotgun', 14: 'hyperblaster', 16: 'ionripper', 17: 'hyperblaster', 18: 'phalanx',
  // rogue
  30: 'etf_rifle', 32: 'heatbeam', 33: 'blaster', 34: 'tesla', 35: 'prox_launcher', 36: 'chainfist',
};
/** view and vwep model names → weapon */
const MODEL_WEAPON: Record<string, string> = {
  blast: 'blaster', shotg: 'shotgun', shotg2: 'super_shotgun', machn: 'machinegun', chain: 'chaingun', handgr: 'hand_grenade',
  launch: 'grenade_launcher', rocket: 'rocket_launcher', hyperb: 'hyperblaster', rail: 'railgun', bfg: 'bfg',
  blaster: 'blaster', shotgun: 'shotgun', sshotgun: 'super_shotgun', machinegun: 'machinegun', chaingun: 'chaingun', grenades: 'hand_grenade',
  glauncher: 'grenade_launcher', rlauncher: 'rocket_launcher', hyperblaster: 'hyperblaster', railgun: 'railgun',
  boomer: 'ionripper', shotx: 'phalanx', disint: 'disruptor', etf_rifle: 'etf_rifle', plasma: 'plasma_beam', chainfist: 'chainfist', tesla: 'tesla', plaunch: 'prox_launcher',
};

export interface Q2Entity {
  number: number;
  origin: [number, number, number];
  angles: [number, number, number];
  model: number; model2: number; model3: number; model4: number;
  frame: number; skin: number; effects: number; renderfx: number; solid: number; sound: number; event: number;
}
export interface Q2PlayerState {
  pmType: number; origin: [number, number, number]; viewAngles: [number, number, number]; gunIndex: number; stats: Int16Array;
}
interface Frame { serverFrame: number; ps: Q2PlayerState; ents: Map<number, Q2Entity> }

const newEnt = (n: number): Q2Entity => ({ number: n, origin: [0, 0, 0], angles: [0, 0, 0], model: 0, model2: 0, model3: 0, model4: 0, frame: 0, skin: 0, effects: 0, renderfx: 0, solid: 0, sound: 0, event: 0 });
const cloneEnt = (e: Q2Entity): Q2Entity => ({ ...e, origin: [...e.origin], angles: [...e.angles], event: 0 });
const newPs = (): Q2PlayerState => ({ pmType: 0, origin: [0, 0, 0], viewAngles: [0, 0, 0], gunIndex: 0, stats: new Int16Array(32) });
const clonePs = (p: Q2PlayerState): Q2PlayerState => ({ ...p, origin: [...p.origin], viewAngles: [...p.viewAngles], stats: p.stats.slice() });

const coord = (r: ByteReader): number => r.i16() * 0.125;
const angle8 = (r: ByteReader): number => r.i8() * (360 / 256);
const angle16 = (r: ByteReader): number => r.i16() * (360 / 65536);
const pos = (r: ByteReader): [number, number, number] => [coord(r), coord(r), coord(r)];
const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

/** Quake II text: the high bit makes characters green */
export function q2string(r: ByteReader): string {
  let s = '';
  for (let c = r.u8(); c !== 0; c = r.u8()) { c &= 127; if (c === 10 || c >= 32) s += String.fromCharCode(c); }
  return s;
}

export class Quake2Parser {
  readonly b: ReplayBuilder;
  protocol: number = 34;
  playerNum: number = 0;
  gameDir: string = '';
  readonly configStrings: string[] = [];
  readonly baselines: Map<number, Q2Entity> = new Map();
  private readonly frames = new Map<number, Frame>();
  frame: Frame | null = null;
  private firstFrame = -1;
  private block = 0;
  private readonly slotIds: (number | undefined)[] = [];
  private lastCenter = '';

  constructor(private readonly data: Uint8Array, opts: ConstructorParameters<typeof ReplayBuilder>[1] = {}) {
    this.b = new ReplayBuilder(baseInfo(), opts);
  }

  run(opts: ParseOptions = {}): Replay {
    const ticker = new Ticker(opts, this.data.length);
    let p = 0;
    while (p + 4 <= this.data.length) {
      const len = new DataView(this.data.buffer, this.data.byteOffset + p).getInt32(0, true);
      if (len === -1) break;
      if (len < 0 || p + 4 + len > this.data.length) { this.b.warn(`bad block length ${len} at ${p}`); break; }
      this.block++;
      const r = new ByteReader(this.data, p + 4, p + 4 + len);
      p += 4 + len;
      try {
        while (r.pos < r.end) this.message(r, r.u8());
      } catch (e) {
        if (e instanceof DemoError && e.code === 'aborted') throw e;
        this.b.warn(`block ${this.block}: ${e instanceof Error ? e.message : String(e)}`);
      }
      ticker.check(p);
    }
    const info = this.b.info;
    const last = this.frame ? (this.frame.serverFrame - this.firstFrame) / 10 : 0;
    info.duration = last;
    info.frames = this.block;
    info.ticks = this.frame ? this.frame.serverFrame - this.firstFrame : 0;
    info.tickRate = 10;
    for (let i = 0; i < this.slotIds.length; i++) {
      const id = this.slotIds[i];
      if (id !== undefined && i === this.playerNum && this.frame) this.b.players[id]!.kills = this.frame.ps.stats[STAT.FRAGS]!;
    }
    return this.b.finish(last);
  }

  private message(r: ByteReader, cmd: number): void {
    const b = this.b;
    switch (cmd) {
      case SVC.nop: return;
      case SVC.disconnect: case SVC.reconnect: r.pos = r.end; return;
      case SVC.print: { const level = r.u8(); this.print(level, q2string(r)); return; }
      case SVC.centerprint: {
        const s = q2string(r).trim();
        if (s && s !== this.lastCenter) b.event({ type: 'text', t: b.t, tick: b.tick, text: s });
        this.lastCenter = s;
        return;
      }
      case SVC.stufftext: r.cstring(); return;
      case SVC.serverdata: this.serverData(r); return;
      case SVC.configstring: { const i = r.u16(); this.configString(i, r.cstring()); return; }
      case SVC.sound: {
        const f = r.u8(); r.u8();
        if (f & 1) r.u8(); if (f & 2) r.u8(); if (f & 16) r.u8(); if (f & 8) r.u16(); if (f & 4) pos(r);
        return;
      }
      case SVC.spawnbaseline: { const [bits, n] = this.entityBits(r); const e = newEnt(n); this.delta(r, e, bits); this.baselines.set(n, e); return; }
      case SVC.temp_entity: this.tempEntity(r); return;
      case SVC.muzzleflash: this.muzzleFlash(r.u16(), r.u8()); return;
      case SVC.muzzleflash2: r.u16(); r.u8(); return;
      case SVC.download: { const size = r.i16(); r.u8(); if (size > 0) r.skip(size); return; }
      case SVC.frame: this.parseFrame(r); return;
      case SVC.inventory: r.skip(256 * 2); return;
      case SVC.layout: r.cstring(); return;
      default: throw new DemoError(`unknown server message ${cmd}`, 'data');
    }
  }

  private serverData(r: ByteReader): void {
    this.protocol = r.i32();
    if (this.protocol < 26 || this.protocol > 34) throw new DemoError(`unsupported Quake II protocol ${this.protocol}`, 'unsupported');
    r.i32(); // server count
    r.u8(); // attract loop (1 for demos made by the server)
    this.gameDir = r.cstring();
    this.playerNum = r.i16();
    const level = r.cstring();
    const info = this.b.info;
    info.netProtocol = this.protocol;
    info.gameDir = this.gameDir || 'baseq2';
    info.server = level;
    this.frames.clear();
  }

  private configString(i: number, s: string): void {
    this.configStrings[i] = s;
    const info = this.b.info;
    if (i === CS.MODELS + 1) { const m = /^maps\/(.+)\.bsp$/i.exec(s); if (m) info.map = m[1]!; }
    else if (i === CS.MAPCHECKSUM) info.mapCrc = Number(s) >>> 0;
    else if (i >= CS.PLAYERSKINS && i < CS.PLAYERSKINS + 256) {
      const slot = i - CS.PLAYERSKINS;
      const name = s.split('\\')[0] ?? '';
      if (name) this.slotIds[slot] = this.b.player(`c:${slot}`, { name });
    }
  }

  private entityBits(r: ByteReader): [number, number] {
    let bits = r.u8();
    if (bits & U.MOREBITS1) bits |= r.u8() << 8;
    if (bits & U.MOREBITS2) bits |= r.u8() << 16;
    if (bits & U.MOREBITS3) bits |= r.u8() << 24;
    const n = bits & U.NUMBER16 ? r.u16() : r.u8();
    return [bits >>> 0, n];
  }

  private delta(r: ByteReader, e: Q2Entity, bits: number): void {
    if (bits & U.MODEL) e.model = r.u8();
    if (bits & U.MODEL2) e.model2 = r.u8();
    if (bits & U.MODEL3) e.model3 = r.u8();
    if (bits & U.MODEL4) e.model4 = r.u8();
    if (bits & U.FRAME8) e.frame = r.u8();
    if (bits & U.FRAME16) e.frame = r.u16();
    if (bits & U.SKIN8 && bits & U.SKIN16) e.skin = r.i32(); else if (bits & U.SKIN8) e.skin = r.u8(); else if (bits & U.SKIN16) e.skin = r.u16();
    if ((bits & (U.EFFECTS8 | U.EFFECTS16)) === (U.EFFECTS8 | U.EFFECTS16)) e.effects = r.i32(); else if (bits & U.EFFECTS8) e.effects = r.u8(); else if (bits & U.EFFECTS16) e.effects = r.u16();
    if ((bits & (U.RENDERFX8 | U.RENDERFX16)) === (U.RENDERFX8 | U.RENDERFX16)) e.renderfx = r.i32(); else if (bits & U.RENDERFX8) e.renderfx = r.u8(); else if (bits & U.RENDERFX16) e.renderfx = r.u16();
    if (bits & U.ORIGIN1) e.origin[0] = coord(r);
    if (bits & U.ORIGIN2) e.origin[1] = coord(r);
    if (bits & U.ORIGIN3) e.origin[2] = coord(r);
    if (bits & U.ANGLE1) e.angles[0] = angle8(r);
    if (bits & U.ANGLE2) e.angles[1] = angle8(r);
    if (bits & U.ANGLE3) e.angles[2] = angle8(r);
    if (bits & U.OLDORIGIN) pos(r);
    if (bits & U.SOUND) e.sound = r.u8();
    e.event = bits & U.EVENT ? r.u8() : 0;
    if (bits & U.SOLID) e.solid = r.u16();
  }

  private parseFrame(r: ByteReader): void {
    const serverFrame = r.i32(), deltaFrame = r.i32();
    if (this.protocol !== 26) r.u8(); // suppress count
    r.skip(r.u8()); // area bits
    const old = deltaFrame > 0 ? this.frames.get(deltaFrame) : undefined;
    if (deltaFrame > 0 && !old) this.b.warn(`frame ${serverFrame}: delta frame ${deltaFrame} is missing`);
    const ps = old ? clonePs(old.ps) : newPs();
    if (r.u8() !== SVC.playerinfo) throw new DemoError('frame without playerinfo', 'data');
    this.playerState(r, ps);
    const cmd = r.u8();
    if (cmd !== SVC.packetentities && cmd !== SVC.deltapacketentities) throw new DemoError('frame without packetentities', 'data');
    const ents = new Map<number, Q2Entity>();
    if (old) for (const [n, e] of old.ents) ents.set(n, cloneEnt(e));
    for (;;) {
      const [bits, n] = this.entityBits(r);
      if (n === 0) break;
      if (bits & U.REMOVE) { ents.delete(n); continue; }
      let e = ents.get(n);
      if (!e) { const base = this.baselines.get(n); e = base ? cloneEnt(base) : newEnt(n); ents.set(n, e); }
      this.delta(r, e, bits);
    }
    const f: Frame = { serverFrame, ps, ents };
    this.frames.set(serverFrame, f);
    this.frames.delete(serverFrame - 64);
    this.frame = f;
    if (this.firstFrame < 0) this.firstFrame = serverFrame;
    this.b.time((serverFrame - this.firstFrame) / 10, serverFrame);
    this.sample(f);
  }

  private playerState(r: ByteReader, s: Q2PlayerState): void {
    const flags = r.u16();
    if (flags & PS.M_TYPE) s.pmType = r.u8();
    if (flags & PS.M_ORIGIN) s.origin = [coord(r), coord(r), coord(r)];
    if (flags & PS.M_VELOCITY) r.skip(6);
    if (flags & PS.M_TIME) r.u8();
    if (flags & PS.M_FLAGS) r.u8();
    if (flags & PS.M_GRAVITY) r.i16();
    if (flags & PS.M_DELTA_ANGLES) r.skip(6);
    if (flags & PS.VIEWOFFSET) r.skip(3);
    if (flags & PS.VIEWANGLES) s.viewAngles = [angle16(r), angle16(r), angle16(r)];
    if (flags & PS.KICKANGLES) r.skip(3);
    if (flags & PS.WEAPONINDEX) s.gunIndex = r.u8();
    if (flags & PS.WEAPONFRAME) r.skip(1 + 6);
    if (flags & PS.BLEND) r.skip(4);
    if (flags & PS.FOV) r.u8();
    if (flags & PS.RDFLAGS) r.u8();
    const statBits = r.u32();
    for (let i = 0; i < 32; i++) if (statBits & (1 << i)) s.stats[i] = r.i16();
  }

  private tempEntity(r: ByteReader): void {
    const t = r.u8();
    const P = 6, D = 1; // pos = 3 shorts, dir = a byte index
    const skip: Record<number, number> = {
      0: P + D, 1: P + D, 2: P + D, 3: P + P, 4: P + D, 5: P, 6: P, 7: P, 8: P, 9: P + D, 10: 1 + P + D + 1, 11: P + P, 12: P + D, 13: P + D,
      14: P + D, 15: 1 + P + D + 1, 16: 2 + P + P, 17: P, 18: P, 19: 2 + P + P, 20: P, 21: P, 22: P, 23: P + P, 24: 2 + P + P + P,
      25: 1 + P + D + 1, 26: P + D, 27: P + P, 28: P, 29: 1 + P + D + 1, 30: P + D, 33: 2 + 2 + P + P, 34: P + P, 35: P, 36: P + 2,
      37: P + P + 1, 38: 2 + P + P, 39: 2 + P + P, 41: P + P, 42: P + D, 43: P + D, 44: P + D, 45: P, 46: P + D, 47: P, 48: P,
      49: P, 50: 2 + P, 51: P, 52: P, 53: P, 54: P, 55: P + D,
    };
    if (t === 40) { // steam
      const id = r.i16();
      r.skip(1 + P + D + 1 + 2);
      if (id !== -1) r.i32();
      return;
    }
    const n = skip[t];
    if (n === undefined) throw new DemoError(`unknown temp entity ${t}`, 'data');
    r.skip(n);
  }

  private muzzleFlash(ent: number, kind: number): void {
    const w = MUZZLE[kind & 127];
    const id = this.slotIds[ent - 1];
    if (!w || id === undefined) return;
    const b = this.b;
    b.event({ type: 'shot', t: b.t, tick: b.tick, player: id, weapon: w, pos: b.pos(id) });
  }

  /** the name of a slot that starts at a position of the text, longest first */
  private nameAt(text: string, from: number): { slot: number; end: number } | null {
    let best: { slot: number; end: number } | null = null;
    for (let i = 0; i < this.slotIds.length; i++) {
      if (this.slotIds[i] === undefined) continue;
      const n = (this.configStrings[CS.PLAYERSKINS + i] ?? '').split('\\')[0];
      if (!n || !text.startsWith(n, from)) continue;
      if (!best || n.length > best.end - from) best = { slot: i, end: from + n.length };
    }
    return best;
  }

  private print(level: number, text: string): void {
    const b = this.b;
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const at = this.nameAt(line, 0);
      // level 3 = chat: "name: text"
      if (level === 3 && at && line.startsWith(': ', at.end)) {
        b.event({ type: 'chat', t: b.t, tick: b.tick, player: this.slotIds[at.slot], text: line.slice(at.end + 2) });
        continue;
      }
      const pick = /^You (?:got|picked up) (?:the |a |an )?(.+?)[.!]?$/i.exec(line);
      if (pick) { const id = this.slotIds[this.playerNum]; b.event({ type: 'pickup', t: b.t, tick: b.tick, player: id, item: pick[1]!.toLowerCase(), pos: b.pos(id) }); continue; }
      if (at) {
        const o = readObituary(line, at.end, (from) => this.nameAt(line, from), QUAKE2_OBITUARIES);
        if (o) {
          const first = this.slotIds[at.slot], other = o.killer !== undefined ? this.slotIds[o.killer] : undefined;
          const [victim, killer] = o.killerFirst ? [other, first] : [first, other];
          if (victim !== undefined) b.kill(victim, killer, o.weapon);
          continue;
        }
      }
      b.event({ type: 'text', t: b.t, tick: b.tick, text: line });
    }
  }

  private weaponOfModel(m: string): string {
    // models/weapons/v_rocket/tris.md2, #w_rlauncher.md2, players/male/w_railgun.md2
    const x = /v_(\w+)\/tris\.md2$/i.exec(m) ?? /w_(\w+)\.md2$/i.exec(m);
    if (!x) return '';
    const k = x[1]!.toLowerCase();
    return MODEL_WEAPON[k] ?? k;
  }

  private sample(f: Frame): void {
    const b = this.b;
    for (let slot = 0; slot < this.slotIds.length; slot++) {
      const id = this.slotIds[slot];
      if (id === undefined) continue;
      const s = b.state(id);
      const e = f.ents.get(slot + 1);
      const rec = slot === this.playerNum;
      let fl = rec ? PF.Recorder : 0;
      if (e && e.model) {
        fl |= PF.Present;
        s.x = e.origin[0]; s.y = e.origin[1]; s.z = e.origin[2];
        s.yaw = e.angles[1];
        s.pitch = -wrap180(e.angles[0]) * 3; // the model leans a third of the view pitch (p_view.c)
        // the vwep model (modelindex2 255 = the player's own weapon skin) or a weapon model in the list
        const w2 = this.configStrings[CS.MODELS + e.model2] ?? '';
        if (w2) s.weapon = this.weaponOfModel(w2);
        // death animations of the player models: frames 178–197
        if (!(e.frame >= 178 && e.frame <= 197) && e.model === 255) fl |= PF.Alive;
        if (e.renderfx & 4) fl |= PF.Ducking; // RF_… not used; ducking is a frame range below
        if (e.frame >= 135 && e.frame <= 172) fl |= PF.Ducking;
        else fl &= ~PF.Ducking;
      }
      if (rec) {
        const ps = f.ps;
        if (!(fl & PF.Present)) { s.x = ps.origin[0]; s.y = ps.origin[1]; s.z = ps.origin[2]; fl |= PF.Present; }
        s.pitch = wrap180(ps.viewAngles[0]); s.yaw = ps.viewAngles[1];
        s.hp = Math.max(0, Math.min(255, ps.stats[STAT.HEALTH]!));
        s.armor = Math.max(0, Math.min(255, ps.stats[STAT.ARMOR]!));
        const gun = this.weaponOfModel(this.configStrings[CS.MODELS + ps.gunIndex] ?? '');
        if (gun) s.weapon = gun;
        if (ps.pmType !== PM_DEAD && ps.pmType !== PM_GIB && s.hp > 0) fl |= PF.Alive; else fl &= ~PF.Alive;
      } else s.hp = fl & PF.Alive ? 100 : 0;
      s.team = 0 as TeamId;
      s.flags = fl;
    }
  }
}

export function baseInfo(): DemoInfo {
  return {
    engine: 'quake2', format: 'DM2', game: 'quake2', gameDir: 'baseq2', map: '', server: '', client: '',
    demoProtocol: 0, netProtocol: 0, duration: 0, ticks: 0, frames: 0, tickRate: 10,
  };
}

/** the first block (server data and configstrings) and the number of blocks */
export function readInfo(data: Uint8Array): DemoInfo {
  const p = new Quake2Parser(data.subarray(0, Math.min(data.length, 1 << 16)));
  const info = baseInfo();
  try {
    const len = new DataView(data.buffer, data.byteOffset).getInt32(0, true);
    const r = new ByteReader(data, 4, 4 + len);
    const ps = p as unknown as { message(r: ByteReader, c: number): void };
    while (r.pos < r.end) {
      const c = r.u8();
      if (c !== SVC.serverdata && c !== SVC.configstring && c !== SVC.spawnbaseline && c !== SVC.nop) break;
      ps.message(r, c);
    }
    Object.assign(info, p.b.info);
  } catch { /* partial */ }
  let pos = 0, blocks = 0;
  while (pos + 4 <= data.length) {
    const len = new DataView(data.buffer, data.byteOffset + pos).getInt32(0, true);
    if (len < 0 || pos + 4 + len > data.length) break;
    pos += 4 + len; blocks++;
  }
  info.frames = blocks;
  info.duration = blocks / 10;
  return info;
}
