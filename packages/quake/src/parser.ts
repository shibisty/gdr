// Quake (1996) demos: the server messages of NetQuake (protocol 15), FitzQuake (666) and RMQ (999).
// Layout of a .dem file: the CD track as text ending with '\n', then blocks of
//   i32 length, f32 × 3 view angles of the recording client, `length` bytes of server messages.
// Every block is one server frame. Entities that are not in a frame are out of the client's view.

import { ByteReader, DemoError, PF, ReplayBuilder, Ticker, type TeamId, type DemoInfo, type ParseOptions, type Replay, type ReplayEvent } from '@gdrjs/core';
import { obituary } from './obituary';
import { HITSCAN, MISSILE_MODELS, PICKUP_SOUNDS, SHOT_SOUNDS, armorName, itemsOf } from './weapons';

export const PROTOCOL: { readonly NetQuake: 15; readonly Fitz: 666; readonly RMQ: 999 } = { NetQuake: 15, Fitz: 666, RMQ: 999 };

/** server → client message numbers */
export const SVC: Readonly<Record<string, number>> = {
  bad: 0, nop: 1, disconnect: 2, updatestat: 3, version: 4, setview: 5, sound: 6, time: 7, print: 8, stufftext: 9,
  setangle: 10, serverinfo: 11, lightstyle: 12, updatename: 13, updatefrags: 14, clientdata: 15, stopsound: 16,
  updatecolors: 17, particle: 18, damage: 19, spawnstatic: 20, spawnbaseline: 22, temp_entity: 23, setpause: 24,
  signonnum: 25, centerprint: 26, killedmonster: 27, foundsecret: 28, spawnstaticsound: 29, intermission: 30,
  finale: 31, cdtrack: 32, sellscreen: 33, cutscene: 34,
  // FitzQuake / RMQ (and Nehahra's showlmp / hidelmp)
  showlmp: 35, hidelmp: 36, skybox: 37, bf: 40, fog: 41, spawnbaseline2: 42, spawnstatic2: 43, spawnstaticsound2: 44,
};

const U = {
  MOREBITS: 1 << 0, ORIGIN1: 1 << 1, ORIGIN2: 1 << 2, ORIGIN3: 1 << 3, ANGLE2: 1 << 4, FRAME: 1 << 6,
  ANGLE1: 1 << 8, ANGLE3: 1 << 9, MODEL: 1 << 10, COLORMAP: 1 << 11, SKIN: 1 << 12, EFFECTS: 1 << 13, LONGENTITY: 1 << 14,
  EXTEND1: 1 << 15, ALPHA: 1 << 16, FRAME2: 1 << 17, MODEL2: 1 << 18, LERPFINISH: 1 << 19, SCALE: 1 << 20, EXTEND2: 1 << 23,
};
const SU = {
  VIEWHEIGHT: 1 << 0, IDEALPITCH: 1 << 1, PUNCH1: 1 << 2, VELOCITY1: 1 << 5, WEAPONFRAME: 1 << 12, ARMOR: 1 << 13, WEAPON: 1 << 14,
  EXTEND1: 1 << 15, WEAPON2: 1 << 16, ARMOR2: 1 << 17, AMMO2: 1 << 18, SHELLS2: 1 << 19, NAILS2: 1 << 20, ROCKETS2: 1 << 21,
  CELLS2: 1 << 22, EXTEND2: 1 << 23, WEAPONFRAME2: 1 << 24, WEAPONALPHA: 1 << 25,
};
/** RMQ protocol flags (serverinfo) */
const PRFL = { SHORTANGLE: 1 << 1, FLOATANGLE: 1 << 2, COORD24: 1 << 3, FLOATCOORD: 1 << 4, EDICTSCALE: 1 << 5, INT32COORD: 1 << 7 };

/** items bits → weapon names (id1 defs.qc; the active weapon is one of these bits) */
const WEAPON_BITS: [number, string][] = [
  [4096, 'axe'], [1, 'shotgun'], [2, 'super_shotgun'], [4, 'nailgun'], [8, 'super_nailgun'],
  [16, 'grenade_launcher'], [32, 'rocket_launcher'], [64, 'lightning'], [128, 'super_lightning'],
];
const VIEW_MODEL: Record<string, string> = {
  v_axe: 'axe', v_shot: 'shotgun', v_shot2: 'super_shotgun', v_nail: 'nailgun', v_nail2: 'super_nailgun',
  v_rock: 'grenade_launcher', v_rock2: 'rocket_launcher', v_light: 'lightning',
  // mission packs
  v_hammer: 'mjolnir', v_laserg: 'laser_cannon', v_prox: 'proximity_gun', v_lava: 'lava_nailgun', v_lava2: 'lava_super_nailgun',
  v_multi: 'multi_grenade', v_multi2: 'multi_rocket', v_plasma: 'plasma_gun',
};

export interface QuakeEntity {
  model: number; frame: number; colormap: number; skin: number; effects: number;
  origin: [number, number, number]; angles: [number, number, number];
  /** server frame (block) the entity was last sent in */
  seen: number;
}

const newEnt = (): QuakeEntity => ({ model: 0, frame: 0, colormap: 0, skin: 0, effects: 0, origin: [0, 0, 0], angles: [0, 0, 0], seen: -1 });

/** one block of the demo */
interface Block { angles: [number, number, number]; start: number; end: number }

/** read the CD track line; returns the offset of the first block, or -1 if this is not a Quake demo */
export function demoStart(data: Uint8Array): number {
  for (let i = 0; i < Math.min(16, data.length); i++) {
    const c = data[i]!;
    if (c === 10) return i + 1;
    // "-1", " 2", "12"
    if (!(c === 45 || c === 32 || (c >= 48 && c <= 57))) return -1;
  }
  return -1;
}

export class QuakeParser {
  readonly b: ReplayBuilder;
  protocol: number = PROTOCOL.NetQuake;
  protocolFlags = 0;
  maxClients: number = 1;
  gameType: number = 0;
  level: string = '';
  models: string[] = [''];
  sounds: string[] = [''];
  viewEntity: number = 1;
  serverTime: number = 0;
  block: number = 0;
  readonly baselines: Map<number, QuakeEntity> = new Map();
  readonly ents: Map<number, QuakeEntity> = new Map();
  readonly names: string[] = [];
  readonly frags: number[] = [];
  readonly colors: number[] = [];
  readonly stats: Int32Array = new Int32Array(32);
  items: number = 0;
  monsters: number = 0;
  secrets: number = 0;
  intermission: boolean = false;
  private readonly playerIds: (number | undefined)[] = [];
  private t0 = -1;
  private viewAngles: [number, number, number] = [0, 0, 0];

  constructor(private readonly data: Uint8Array, opts: BuilderOptions_ = {}) {
    this.b = new ReplayBuilder(baseInfo(), opts);
    this.b.detectTeleports = true;
  }

  /** whole file */
  run(opts: ParseOptions = {}): Replay {
    const start = demoStart(this.data);
    if (start < 0) throw new DemoError('not a Quake demo', 'format');
    this.b.info.extra = { cdTrack: new TextDecoder().decode(this.data.subarray(0, start - 1)).trim() };
    const ticker = new Ticker(opts, this.data.length);
    let pos = start, last = 0;
    while (pos + 16 <= this.data.length) {
      const r = new ByteReader(this.data, pos);
      const len = r.i32();
      if (len < 0 || len > 65536 || pos + 16 + len > this.data.length) { this.b.warn(`bad block length ${len} at ${pos}`); break; }
      const blk: Block = { angles: [r.f32(), r.f32(), r.f32()], start: pos + 16, end: pos + 16 + len };
      pos = blk.end;
      try { this.parseBlock(blk); } catch (e) {
        if (e instanceof DemoError && e.code === 'aborted') throw e;
        this.b.warn(`block ${this.block}: ${e instanceof Error ? e.message : String(e)}`);
      }
      last = this.clock();
      ticker.check(pos);
    }
    if (this.line) this.print(this.line);
    // the scoreboard is the truth for frags (suicides and team kills take one off)
    for (let i = 0; i < this.playerIds.length; i++) { const id = this.playerIds[i]; if (id !== undefined) this.b.players[id]!.kills = this.frags[i] ?? 0; }
    const info = this.b.info;
    info.frames = this.block;
    info.ticks = this.block;
    info.duration = last;
    info.tickRate = last > 0 ? Math.round(this.block / last) : 0;
    info.extra = { ...info.extra, level: this.level, maxClients: this.maxClients, gameType: this.gameType === 1 ? 'deathmatch' : 'coop', monsters: this.monsters, secrets: this.secrets };
    return this.b.finish(last);
  }

  private clock(): number { return this.t0 < 0 ? 0 : Math.max(0, this.serverTime - this.t0); }

  private parseBlock(blk: Block): void {
    this.block++;
    this.viewAngles = blk.angles;
    const r = new ByteReader(this.data, blk.start, blk.end);
    let updated = false;
    while (r.pos < blk.end) {
      const cmd = r.u8();
      if (cmd & 128) { this.parseUpdate(r, cmd & 127); updated = true; continue; }
      this.message(r, cmd);
    }
    if (updated || this.t0 >= 0) this.sampleFrame();
  }

  // --- value readers (FitzQuake / RMQ widen them through protocol flags)
  coord(r: ByteReader): number {
    const f = this.protocolFlags;
    if (f & PRFL.FLOATCOORD) return r.f32();
    if (f & PRFL.INT32COORD) return r.i32() / 16;
    if (f & PRFL.COORD24) { const i = r.i16(); return i + r.u8() / 255; }
    return r.i16() / 8;
  }
  angle(r: ByteReader): number {
    const f = this.protocolFlags;
    if (f & PRFL.FLOATANGLE) return r.f32();
    if (f & PRFL.SHORTANGLE) return (r.i16() * 360) / 65536;
    return (r.i8() * 360) / 256;
  }
  private coords(r: ByteReader): [number, number, number] { return [this.coord(r), this.coord(r), this.coord(r)]; }
  private fitz(): boolean { return this.protocol === PROTOCOL.Fitz || this.protocol === PROTOCOL.RMQ; }

  private message(r: ByteReader, cmd: number): void {
    const b = this.b;
    switch (cmd) {
      case SVC.nop: return;
      case SVC.disconnect: r.pos = r.end; return;
      case SVC.time: {
        this.serverTime = r.f32();
        if (this.t0 < 0) this.t0 = this.serverTime;
        b.time(this.clock(), this.block);
        return;
      }
      case SVC.clientdata: this.clientData(r); return;
      case SVC.version: this.protocol = r.i32(); return;
      case SVC.print: this.printPiece(qstring(r)); return;
      case SVC.centerprint: {
        // mods repeat a centre message every second while it should stay on screen: keep the first
        const s = qstring(r).trim();
        if (s && s !== this.lastCenter) b.event({ type: 'text', t: b.t, tick: b.tick, text: s });
        this.lastCenter = s;
        return;
      }
      case SVC.stufftext: r.cstring(); return;
      case SVC.damage: r.u8(); r.u8(); this.coords(r); return;
      case SVC.serverinfo: if (this.line) { this.print(this.line); this.line = ''; } this.serverInfo(r); return;
      case SVC.setangle: this.angle(r); this.angle(r); this.angle(r); return;
      case SVC.setview: this.viewEntity = r.u16(); return;
      case SVC.lightstyle: r.u8(); r.cstring(); return;
      case SVC.sound: this.sound(r); return;
      case SVC.stopsound: r.u16(); return;
      case SVC.updatename: { const i = r.u8(); this.names[i] = r.cstring(); this.client(i); return; }
      case SVC.updatefrags: { const i = r.u8(); this.frags[i] = r.i16(); this.client(i); b.frags(this.playerOf(i), this.frags[i]!); return; }
      case SVC.updatecolors: { const i = r.u8(); this.colors[i] = r.u8(); this.client(i); return; }
      case SVC.particle: {
        // blood (colour 73) is where a pellet hit someone
        const at = this.coords(r); r.skip(3 + 1); const color = r.u8(); // dir, count, colour
        if (color === 73 && this.shooters.length) this.pellet(at);
        return;
      }
      case SVC.spawnbaseline: { const n = r.u16(); this.baselines.set(n, this.baseline(r, 0)); return; }
      case SVC.spawnbaseline2: { const n = r.u16(); const bits = r.u8(); this.baselines.set(n, this.baseline(r, bits)); return; }
      case SVC.spawnstatic: this.baseline(r, 0); return;
      case SVC.spawnstatic2: this.baseline(r, r.u8()); return;
      case SVC.temp_entity: this.tempEntity(r); return;
      case SVC.setpause: r.u8(); return;
      case SVC.signonnum: r.u8(); return;
      case SVC.killedmonster: this.monsters++; return;
      case SVC.foundsecret: this.secrets++; return;
      case SVC.updatestat: { const i = r.u8(); const v = r.i32(); if (i < 32) this.stats[i] = v; return; }
      case SVC.spawnstaticsound: this.coords(r); r.skip(3); return;
      case SVC.spawnstaticsound2: this.coords(r); r.skip(4); return;
      case SVC.intermission: this.intermission = true; return;
      case SVC.finale: case SVC.cutscene: this.intermission = true; r.cstring(); return;
      case SVC.cdtrack: r.u8(); r.u8(); return;
      case SVC.sellscreen: return;
      case SVC.showlmp: r.cstring(); r.cstring(); r.u8(); r.u8(); return;
      case SVC.hidelmp: r.cstring(); return;
      case SVC.skybox: r.cstring(); return;
      case SVC.bf: return;
      case SVC.fog: r.skip(4 + 2); return;
      default:
        throw new DemoError(`unknown server message ${cmd}`, 'data');
    }
  }

  private serverInfo(r: ByteReader): void {
    this.protocol = r.i32();
    this.protocolFlags = this.protocol === PROTOCOL.RMQ ? r.i32() : 0;
    if (this.protocol !== PROTOCOL.NetQuake && !this.fitz()) throw new DemoError(`unsupported Quake protocol ${this.protocol}`, 'unsupported');
    this.maxClients = r.u8();
    this.gameType = r.u8();
    this.level = r.cstring();
    this.models = [''];
    for (let s = r.cstring(); s; s = r.cstring()) this.models.push(s);
    this.sounds = [''];
    for (let s = r.cstring(); s; s = r.cstring()) this.sounds.push(s);
    this.baselines.clear();
    this.ents.clear();
    const info = this.b.info;
    info.netProtocol = this.protocol;
    const m = /^maps\/(.+)\.bsp$/i.exec(this.models[1] ?? '');
    if (m && !info.map) info.map = m[1]!;
    if (!info.server) info.server = this.level;
  }

  private baseline(r: ByteReader, bits: number): QuakeEntity {
    const e = newEnt();
    e.model = bits & 1 ? r.u16() : r.u8();
    e.frame = bits & 2 ? r.u16() : r.u8();
    e.colormap = r.u8();
    e.skin = r.u8();
    for (let i = 0; i < 3; i++) { e.origin[i] = this.coord(r); e.angles[i] = this.angle(r); }
    if (bits & 4) r.u8(); // alpha
    return e;
  }

  private parseUpdate(r: ByteReader, first: number): void {
    let bits = first;
    if (bits & U.MOREBITS) bits |= r.u8() << 8;
    if (this.fitz()) {
      if (bits & U.EXTEND1) bits |= r.u8() << 16;
      if (bits & U.EXTEND2) bits |= r.u8() << 24;
    }
    const num = bits & U.LONGENTITY ? r.u16() : r.u8();
    const base = this.baselines.get(num) ?? newEnt();
    let e = this.ents.get(num);
    if (!e) { e = newEnt(); this.ents.set(num, e); }
    // every update is relative to the baseline, not to the previous frame
    e.model = bits & U.MODEL ? r.u8() : base.model;
    e.frame = bits & U.FRAME ? r.u8() : base.frame;
    e.colormap = bits & U.COLORMAP ? r.u8() : base.colormap;
    e.skin = bits & U.SKIN ? r.u8() : base.skin;
    e.effects = bits & U.EFFECTS ? r.u8() : base.effects;
    e.origin[0] = bits & U.ORIGIN1 ? this.coord(r) : base.origin[0];
    e.angles[0] = bits & U.ANGLE1 ? this.angle(r) : base.angles[0];
    e.origin[1] = bits & U.ORIGIN2 ? this.coord(r) : base.origin[1];
    e.angles[1] = bits & U.ANGLE2 ? this.angle(r) : base.angles[1];
    e.origin[2] = bits & U.ORIGIN3 ? this.coord(r) : base.origin[2];
    e.angles[2] = bits & U.ANGLE3 ? this.angle(r) : base.angles[2];
    if (this.fitz()) {
      if (bits & U.ALPHA) r.u8();
      if (bits & U.SCALE && this.protocolFlags & PRFL.EDICTSCALE) r.u8();
      if (bits & U.FRAME2) e.frame |= r.u8() << 8;
      if (bits & U.MODEL2) e.model |= r.u8() << 8;
      if (bits & U.LERPFINISH) r.u8();
    }
    e.seen = this.block;
  }

  private clientData(r: ByteReader): void {
    let bits = r.u16();
    if (this.fitz()) {
      if (bits & SU.EXTEND1) bits |= r.u8() << 16;
      if (bits & SU.EXTEND2) bits |= r.u8() << 24;
    }
    if (bits & SU.VIEWHEIGHT) r.i8();
    if (bits & SU.IDEALPITCH) r.i8();
    for (let i = 0; i < 3; i++) {
      if (bits & (SU.PUNCH1 << i)) r.i8();
      if (bits & (SU.VELOCITY1 << i)) r.i8();
    }
    const items = r.i32();
    const s = this.stats;
    if (bits & SU.WEAPONFRAME) r.u8();
    s[4] = bits & SU.ARMOR ? r.u8() : 0; // STAT_ARMOR
    s[2] = bits & SU.WEAPON ? r.u8() : 0; // STAT_WEAPON (view model index)
    s[0] = r.i16(); // STAT_HEALTH
    s[3] = r.u8(); // STAT_AMMO
    for (let i = 0; i < 4; i++) s[6 + i] = r.u8(); // shells, nails, rockets, cells
    s[10] = r.u8(); // STAT_ACTIVEWEAPON (an items bit; a weapon index in the mission packs)
    if (this.fitz()) {
      if (bits & SU.WEAPON2) s[2] |= r.u8() << 8;
      if (bits & SU.ARMOR2) s[4] |= r.u8() << 8;
      if (bits & SU.AMMO2) s[3] |= r.u8() << 8;
      for (let i = 0; i < 4; i++) if (bits & (SU.SHELLS2 << i)) s[6 + i] |= r.u8() << 8;
      if (bits & SU.WEAPONFRAME2) r.u8();
      if (bits & SU.WEAPONALPHA) r.u8();
    }
    this.items = items;
  }

  private sound(r: ByteReader): void {
    const mask = r.u8();
    const vol = mask & 1 ? r.u8() / 255 : 1;
    if (mask & 2) r.u8(); // attenuation
    let ent: number;
    if (this.fitz() && mask & 8) { ent = r.u16(); r.u8(); } else ent = r.u16() >> 3; // entity / channel
    const idx = this.fitz() && mask & 16 ? r.u16() : r.u8();
    const pos = this.coords(r);
    const name = (this.sounds[idx] ?? '').toLowerCase();
    if (!name) return;
    const b = this.b;
    const player = ent >= 1 && ent <= this.maxClients ? this.playerOf(ent - 1) : undefined;
    b.sound(name, pos, player, vol);
    const item = PICKUP_SOUNDS[name];
    if (item && player !== undefined) {
      const e: Extract<ReplayEvent, { type: 'pickup' }> = { type: 'pickup', t: b.t, tick: b.tick, player, item, pos };
      b.event(e);
      this.lastPickup = e;
      // the armour value of the recorder tells which armour it was (the next frame has it)
      if (item === 'armor' && ent === this.viewEntity) this.armorPick = { e, t: b.t };
    }
    const weapon = SHOT_SOUNDS[name];
    if (weapon && player !== undefined) {
      b.event({ type: 'shot', t: b.t, tick: b.tick, player, weapon, pos: b.pos(player) ?? pos });
      if (HITSCAN.has(weapon)) this.shooters.push({ player, t: b.t, weapon });
    }
  }

  /** the last pickup from an item sound (the recorder's "You got …" message is the same pickup) */
  private lastPickup: Extract<ReplayEvent, { type: 'pickup' }> | null = null;
  private armorPick: { e: Extract<ReplayEvent, { type: 'pickup' }>; t: number } | null = null;

  /** shotgun shots of the last moments: the impact puffs that follow are their pellets */
  private shooters: { player: number; t: number; weapon: string }[] = [];

  /** a tracer from the shooter whose aim fits the impact point best */
  private pellet(at: [number, number, number]): void {
    const b = this.b;
    this.shooters = this.shooters.filter((s) => b.t - s.t < 0.1);
    let best: { player: number; weapon: string } | undefined, bd = 0.85;
    for (const s of this.shooters) {
      const st = b.state(s.player);
      if (!(st.flags & PF.Present)) continue;
      const dx = at[0] - st.x, dy = at[1] - st.y, dz = at[2] - st.z - 22, l = Math.hypot(dx, dy, dz) || 1;
      const yaw = (st.yaw * Math.PI) / 180, pitch = (-st.pitch * Math.PI) / 180;
      const dot = (dx * Math.cos(yaw) * Math.cos(pitch) + dy * Math.sin(yaw) * Math.cos(pitch) + dz * Math.sin(pitch)) / l;
      if (dot > bd) { bd = dot; best = s; }
    }
    if (!best) return;
    const st = b.state(best.player);
    b.tracer(best.player, best.weapon, [st.x, st.y, st.z + 22], at);
  }

  private tempEntity(r: ByteReader): void {
    const type = r.u8();
    switch (type) {
      case 5: case 6: case 9: case 13: { // beams: entity, start, end (6: the lightning gun)
        const ent = r.u16(), from = this.coords(r), to = this.coords(r);
        if (type === 5 || type === 6) {
          const player = ent >= 1 && ent <= this.maxClients ? this.playerOf(ent - 1) : undefined;
          this.b.tracer(player, 'lightning', from, to);
        }
        return;
      }
      case 12: this.coords(r); r.skip(2); return; // explosion2: color start, count
      case 2: this.pellet(this.coords(r)); return; // gunshot (a pellet hit a wall)
      default:
        if (type > 15) throw new DemoError(`unknown temp entity ${type}`, 'data');
        this.coords(r);
    }
  }

  /** a scoreboard slot changed: create the player once it has a name */
  private client(i: number): void {
    const name = this.names[i];
    if (!name) return;
    const id = this.b.player(`c:${i}`, { name });
    this.playerIds[i] = id;
  }

  /** the replay player of a client slot (0-based) */
  playerOf(slot: number): number | undefined { return this.playerIds[slot]; }

  /** the slot whose name starts the text (longest name first): obituaries are "<victim> <verb> <killer>…" */
  nameAt(text: string, from = 0): { slot: number; end: number } | null {
    let best: { slot: number; end: number } | null = null;
    for (let i = 0; i < this.names.length; i++) {
      const n = this.names[i];
      if (!n || !text.startsWith(n, from)) continue;
      if (!best || n.length > best.end - from) best = { slot: i, end: from + n.length };
    }
    return best;
  }

  private line = '';
  private lastCenter = '';
  /** bprint sends a message in pieces (name, verb, name, \n): print whole lines */
  private printPiece(s: string): void {
    this.line += s;
    let i: number;
    while ((i = this.line.indexOf('\n')) >= 0) {
      const l = this.line.slice(0, i);
      this.line = this.line.slice(i + 1);
      this.print(l);
    }
  }

  private print(text: string): void {
    const b = this.b;
    // chat: "name: text" (\x01 colours the line)
    const clean = text.replace(/^\x01/, '').replace(/\n+$/, '');
    if (!clean) return;
    const at = this.nameAt(clean);
    if (at && clean.startsWith(': ', at.end)) {
      b.event({ type: 'chat', t: b.t, tick: b.tick, player: this.playerOf(at.slot), text: clean.slice(at.end + 2) });
      return;
    }
    const pick = /^You (?:got|get|receive|found) (?:the |a |an )?(.+?)[.!]?$/i.exec(clean);
    if (pick) {
      const id = this.playerOf(this.viewEntity - 1);
      // the item sound came first: the same pickup
      const lp = this.lastPickup;
      if (lp && lp.player === id && b.t - lp.t < 0.3) return;
      b.event({ type: 'pickup', t: b.t, tick: b.tick, player: id, item: pick[1]!.toLowerCase(), pos: b.pos(id) });
      return;
    }
    // capture the flag (Rogue, ThreeWave): "<name> got / captured / lost / returned the BLUE flag!"
    const flag = at ? /^ (got|captured|lost|returned) the (RED|BLUE) flag/i.exec(clean.slice(at.end)) : null;
    if (flag && at) {
      const action = ({ got: 'taken', captured: 'captured', lost: 'dropped', returned: 'returned' } as const)[flag[1]!.toLowerCase() as 'got'];
      const id = this.playerOf(at.slot);
      b.event({ type: 'flag', action, team: flag[2]!.toUpperCase() === 'RED' ? 2 : 3, player: id, t: b.t, tick: b.tick, pos: b.pos(id) });
      return;
    }
    if (at) {
      const o = obituary(clean, at.end, (from) => this.nameAt(clean, from));
      if (o) {
        const first = this.playerOf(at.slot), other = o.killer !== undefined ? this.playerOf(o.killer) : undefined;
        const [victim, killer] = o.killerFirst ? [other, first] : [first, other];
        if (victim !== undefined) b.kill(victim, killer, o.weapon);
        return;
      }
    }
    for (const line of clean.split('\n')) if (line.trim()) b.event({ type: 'text', t: b.t, tick: b.tick, text: line.trim() });
  }

  /** end of a server frame: player states from the entities sent in it */
  private sampleFrame(): void {
    const b = this.b;
    if (this.armorPick && b.t - this.armorPick.t >= 0.05) { this.armorPick.e.item = armorName(this.stats[4]!); this.armorPick = null; }
    // projectiles: entities with a missile model sent in this frame
    for (const [num, e] of this.ents) {
      const key = `m:${num}`;
      const w = e.seen === this.block ? MISSILE_MODELS[(this.models[e.model] ?? '').toLowerCase()] : undefined;
      if (w) b.missile(key, w, undefined, e.origin[0], e.origin[1], e.origin[2]);
      else b.missileGone(key);
    }
    for (let slot = 0; slot < this.maxClients; slot++) {
      const id = this.playerIds[slot];
      if (id === undefined) continue;
      const s = b.state(id);
      const e = this.ents.get(slot + 1);
      const rec = slot + 1 === this.viewEntity;
      let f = rec ? PF.Recorder : 0;
      if (e && e.seen === this.block) {
        f |= PF.Present;
        s.x = e.origin[0]; s.y = e.origin[1]; s.z = e.origin[2];
        s.yaw = e.angles[1];
        // the player model leans a third of the view pitch, with the sign flipped (sv_user.c)
        s.pitch = -wrap180(e.angles[0]) * 3;
        const model = this.models[e.model] ?? '';
        // a dead player is a corpse (death frames) or a gibbed head
        if (/player\.mdl$/i.test(model) && !(e.frame >= 41 && e.frame <= 102)) f |= PF.Alive;
      }
      if (rec) {
        s.pitch = this.viewAngles[0];
        s.yaw = this.viewAngles[1];
        s.hp = Math.max(0, Math.min(255, this.stats[0]!));
        s.armor = Math.max(0, Math.min(255, this.stats[4]!));
        s.weapon = this.weapon();
        if (s.hp > 0 && f & PF.Present) f |= PF.Alive; else f &= ~PF.Alive;
        b.inventory(id, f & PF.Alive ? itemsOf(this.items) : []);
      } else s.hp = f & PF.Alive ? 100 : 0;
      s.team = this.team(slot);
      b.players[id]!.team = s.team;
      s.flags = f;
    }
  }

  /**
   * Team play (CTF and team deathmatch): the team is the pants colour. Red (4) and blue (13) are the two sides when every
   * named player wears one of them; otherwise it is free for all.
   */
  private team(slot: number): TeamId {
    if (this.gameType !== 1) return 0;
    let red = 0, blue = 0, other = 0;
    for (let i = 0; i < this.maxClients; i++) {
      if (!this.names[i]) continue;
      const c = (this.colors[i] ?? 0) & 15;
      if (c === 4) red++; else if (c === 13) blue++; else other++;
    }
    if (other || !red || !blue) return 0;
    return (this.colors[slot]! & 15) === 4 ? 2 : 3;
  }

  /** the recorder's weapon: from the view model, else from the active weapon bit */
  private weapon(): string {
    const vm = this.models[this.stats[2]!] ?? '';
    const m = /progs\/(v_\w+)\.mdl$/i.exec(vm);
    if (m) return VIEW_MODEL[m[1]!.toLowerCase()] ?? m[1]!.slice(2).toLowerCase();
    const a = this.stats[10]!;
    for (const [bit, name] of WEAPON_BITS) if (a === bit) return name;
    return '';
  }
}

/** Quake's character set: the high bit makes a character red/gold; 18–27 are gold digits, 16/17 brackets */
export function qstring(r: ByteReader): string {
  let s = '';
  for (let c = r.u8(); c !== 0; c = r.u8()) {
    c &= 127;
    if (c >= 18 && c <= 27) s += String.fromCharCode(48 + c - 18);
    else if (c === 16) s += '[';
    else if (c === 17) s += ']';
    else if (c === 10 || c >= 32) s += String.fromCharCode(c);
  }
  return s;
}

type BuilderOptions_ = ConstructorParameters<typeof ReplayBuilder>[1];

const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

export function baseInfo(): DemoInfo {
  return {
    engine: 'quake', format: 'DEM', game: 'quake', gameDir: 'id1', map: '', server: '', client: '',
    demoProtocol: 0, netProtocol: 0, duration: 0, ticks: 0, frames: 0, tickRate: 0,
  };
}

/** header-level info: the server info of the first blocks (fast; no entity work) */
export function readInfo(data: Uint8Array): DemoInfo {
  const start = demoStart(data);
  if (start < 0) throw new DemoError('not a Quake demo', 'format');
  const info = baseInfo();
  let pos = start, blocks = 0, first = -1, last = 0;
  while (pos + 16 <= data.length) {
    const len = new DataView(data.buffer, data.byteOffset + pos).getInt32(0, true);
    if (len < 0 || pos + 16 + len > data.length) break;
    const r = new ByteReader(data, pos + 16, pos + 16 + len);
    // only look for svc_time / svc_serverinfo at the start of messages we can find cheaply
    try {
      while (r.pos < r.end) {
        const c = r.u8();
        if (c === SVC.time) { const t = r.f32(); if (first < 0) first = t; last = t; }
        else if (c === SVC.serverinfo && !info.map) {
          info.netProtocol = r.i32();
          if (info.netProtocol === PROTOCOL.RMQ) r.i32();
          const maxClients = r.u8(), gameType = r.u8(), level = r.cstring(), model = r.cstring();
          info.server = level;
          info.map = /^maps\/(.+)\.bsp$/i.exec(model)?.[1] ?? '';
          info.extra = { level, maxClients, gameType: gameType === 1 ? 'deathmatch' : 'coop' };
          break;
        } else if (c === SVC.print || c === SVC.stufftext) r.cstring();
        else break; // other messages need the full parser; the time of this block is enough
      }
    } catch { /* partial block */ }
    blocks++;
    pos += 16 + len;
  }
  info.frames = info.ticks = blocks;
  info.duration = first >= 0 ? last - first : 0;
  return info;
}
