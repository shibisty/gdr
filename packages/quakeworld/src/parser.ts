// QuakeWorld demos: .mvd (multi-view, recorded by the server: every player) and .qwd (recorded by a client).
// MVD frames: u8 time delta (ms), u8 command (low 3 bits; dem_single / dem_stats carry the player in the high bits),
// dem_multiple: i32 player mask; then i32 length + QW server messages. QWD frames: f32 time, u8 command
// (dem_cmd: the user command, dem_read: a server packet with the netchan header, dem_set: sequence numbers).
// Protocol 28 with FTE / MVD extensions announced in svc_serverdata.

import { ByteReader, DemoError, PF, ReplayBuilder, Ticker, readObituary, type DemoInfo, type ParseOptions, type Replay, type ReplayEvent, type TeamId } from '@gdrjs/core';
import { QW_OBITUARIES } from './obituary';
import { MISSILE_MODELS, PICKUP_SOUNDS, armorName, itemsOf } from './weapons';

export const DEM = { cmd: 0, read: 1, set: 2, multiple: 3, single: 4, stats: 5, all: 6 } as const;

export const SVC: Readonly<Record<string, number>> = {
  bad: 0, nop: 1, disconnect: 2, updatestat: 3, nq_version: 4, setview: 5, sound: 6, nq_time: 7, print: 8, stufftext: 9,
  setangle: 10, serverdata: 11, lightstyle: 12, updatefrags: 14, stopsound: 16, damage: 19, spawnstatic: 20,
  fte_spawnstatic2: 21, spawnbaseline: 22, temp_entity: 23, setpause: 24, centerprint: 26, killedmonster: 27,
  foundsecret: 28, spawnstaticsound: 29, intermission: 30, finale: 31, cdtrack: 32, sellscreen: 33, smallkick: 34,
  bigkick: 35, updateping: 36, updateentertime: 37, updatestatlong: 38, muzzleflash: 39, updateuserinfo: 40,
  download: 41, playerinfo: 42, nails: 43, chokecount: 44, modellist: 45, soundlist: 46, packetentities: 47,
  deltapacketentities: 48, maxspeed: 49, entgravity: 50, setinfo: 51, serverinfo: 52, updatepl: 53, nails2: 54,
  fte_modellistshort: 60, fte_spawnbaseline2: 66, qizmovoice: 83,
};

const PROTOCOL_FTE = 0x58455446, PROTOCOL_FTE2 = 0x32455446, PROTOCOL_MVD1 = 0x3144564d;
const FTE_PEXT_FLOATCOORDS = 0x8000;
const MVD_PEXT1_FLOATCOORDS = 1, MVD_PEXT1_HIDDEN_MESSAGES = 1 << 5;

/** MVD player info delta bits */
const DF = { ORIGIN: 1, ANGLES: 1 << 3, EFFECTS: 1 << 6, SKINNUM: 1 << 7, DEAD: 1 << 8, GIB: 1 << 9, WEAPONFRAME: 1 << 10, MODEL: 1 << 11 };
/** QWD (client) player info bits */
const PF_ = { MSEC: 1, COMMAND: 2, VELOCITY1: 4, MODEL: 32, SKINNUM: 64, EFFECTS: 128, WEAPONFRAME: 256, DEAD: 512, GIB: 1024 };
const CM = { ANGLE1: 1, ANGLE3: 2, FORWARD: 4, SIDE: 8, UP: 16, BUTTONS: 32, IMPULSE: 64, ANGLE2: 128 };
/** packet entity bits (QW) */
const U = { ORIGIN1: 1 << 9, ORIGIN2: 1 << 10, ORIGIN3: 1 << 11, ANGLE2: 1 << 12, FRAME: 1 << 13, REMOVE: 1 << 14, MOREBITS: 1 << 15, ANGLE1: 1, ANGLE3: 2, MODEL: 4, COLORMAP: 8, SKIN: 16, EFFECTS: 32, SOLID: 64, FTE_EVENMORE: 128 };
const UFTE = { TRANS: 2, MODELDBL: 8, ENTITYDBL: 32, ENTITYDBL2: 64, YETMORE: 128, COLOURMOD: 1 << 10 };

/** "<killer> mows down a teammate": the killer is named, the victim is not (it is found by who died then) */
const TEAMKILLS = [' squished a teammate', ' mows down a teammate', ' checks his glasses', ' checks her glasses', ' gets a frag for the other team', ' loses another friend'];

const STAT = { HEALTH: 0, WEAPON: 2, ARMOR: 4, ACTIVEWEAPON: 10, ITEMS: 15 };
const VIEW_MODEL: Record<string, string> = {
  axe: 'axe', shot: 'shotgun', shot2: 'super_shotgun', nail: 'nailgun', nail2: 'super_nailgun', rock: 'grenade_launcher', rock2: 'rocket_launcher', light: 'lightning',
};
const WEAPON_BITS: [number, string][] = [
  [4096, 'axe'], [1, 'shotgun'], [2, 'super_shotgun'], [4, 'nailgun'], [8, 'super_nailgun'],
  [16, 'grenade_launcher'], [32, 'rocket_launcher'], [64, 'lightning'],
];

/** Quake text: the high bit colours a character; 18–27 are gold digits */
export function qwText(bytes: Uint8Array): string {
  let s = '';
  for (let c of bytes) {
    c &= 127;
    if (c >= 18 && c <= 27) s += String.fromCharCode(48 + c - 18);
    else if (c === 16) s += '[';
    else if (c === 17) s += ']';
    else if (c === 10 || c >= 32) s += String.fromCharCode(c);
  }
  return s;
}

interface Slot { name: string; team: string; spectator: boolean; userid: number; id?: number }
interface QwEntity { model: number; origin: [number, number, number] }
const newEnt = (): QwEntity => ({ model: 0, origin: [0, 0, 0] });
interface PlayerPos { origin: [number, number, number]; angles: [number, number, number]; frame: number; flags: number; model: number; seen: number }

export class QuakeWorldParser {
  readonly b: ReplayBuilder;
  readonly mvd: boolean;
  protocol = 0;
  fte = 0; fte2 = 0; mvdExt = 0;
  private floatCoords = false;
  gameDir = 'qw';
  level = '';
  models: string[] = [''];
  sounds: string[] = [''];
  /** packet entities of the last frame and the baselines they are sent relative to */
  private ents = new Map<number, QwEntity>();
  private readonly baselines = new Map<number, QwEntity>();
  /** nails without numbers (svc_nails): their last positions, to follow each one */
  private nails = new Map<string, [number, number, number]>();
  private nailSeq = 0;
  /** armour pickups waiting for the armour value of the next frames */
  private armorPicks: { e: Extract<ReplayEvent, { type: 'pickup' }>; t: number; slot: number }[] = [];
  /** shotgun shots of this moment: their impact puffs and blood become tracers */
  private shooters: { player: number; t: number; weapon: string }[] = [];
  readonly slots: (Slot | undefined)[] = [];
  readonly frags: number[] = [];
  private readonly stats: Int32Array[] = [];
  private readonly pos: (PlayerPos | undefined)[] = [];
  readonly serverInfo: Record<string, string> = {};
  /** QWD: the recording client's slot */
  playerNum = -1;
  private time = 0;
  private frame = 0;
  /** MVD: target of the current message (player for dem_single / dem_stats) */
  private target = -1;
  private targetType = 0;
  private line = '';
  private lastCenter = '';
  private readonly teamSide = new Map<string, TeamId>();
  /** deaths seen in the player state (DF_DEAD), to add the ones no message named */
  private readonly deaths: { t: number; tick: number; slot: number; pos: [number, number, number] }[] = [];
  private readonly wasAlive: boolean[] = [];
  /** team kills announced by the killer's name only */
  private readonly teamKills: { t: number; slot: number }[] = [];

  constructor(private readonly data: Uint8Array, mvd: boolean, opts: ConstructorParameters<typeof ReplayBuilder>[1] = {}) {
    this.mvd = mvd;
    this.b = new ReplayBuilder(baseInfo(mvd), opts);
    this.b.detectTeleports = true;
  }

  run(opts: ParseOptions = {}): Replay {
    const ticker = new Ticker(opts, this.data.length);
    const r = new ByteReader(this.data);
    try {
      while (r.pos < r.end) {
        if (this.mvd) this.mvdFrame(r); else this.qwdFrame(r);
        ticker.check(r.pos);
      }
    } catch (e) {
      if (e instanceof DemoError && e.code === 'aborted') throw e;
      // a demo cut off while recording ends in the middle of a frame
      this.b.warn(`at ${r.pos}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (this.line) this.print(2, this.line);
    this.unnamedDeaths();
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s?.id === undefined) continue;
      const p = this.b.players[s.id]!;
      p.kills = this.frags[i] ?? 0;
    }

    const info = this.b.info;
    info.duration = this.time;
    info.frames = info.ticks = this.frame;
    info.tickRate = this.time > 0 ? Math.round(this.frame / this.time) : 0;
    info.extra = { ...info.extra, ...(this.serverInfo.hostname ? { hostname: this.serverInfo.hostname } : {}), mode: this.serverInfo.mode ?? '', teamplay: Number(this.serverInfo.teamplay ?? 0), ktx: this.serverInfo.ktxver ?? '' };
    return this.b.finish(this.time);
  }

  private mvdFrame(r: ByteReader): void {
    const dt = r.u8();
    if (dt) { this.time += dt / 1000; this.tick(); }
    const c = r.u8(), type = c & 7;
    switch (type) {
      case DEM.cmd: throw new DemoError('user command in an MVD', 'data');
      case DEM.set: r.skip(8); return;
      case DEM.multiple: this.target = r.i32(); this.targetType = type; break;
      case DEM.single: case DEM.stats: this.target = c >> 3; this.targetType = type; break;
      case DEM.all: this.target = -1; this.targetType = type; break;
      case DEM.read: break;
      default: throw new DemoError(`bad MVD command ${c}`, 'data');
    }
    const len = r.i32();
    if (len < 0 || len > 1 << 20) throw new DemoError(`bad MVD message length ${len}`, 'data');
    const end = r.pos + len;
    // hidden messages (mvdsv: dem_multiple to nobody) carry server-side data, not svc messages
    if (!(this.targetType === DEM.multiple && this.target === 0 && this.mvdExt & MVD_PEXT1_HIDDEN_MESSAGES)) {
      this.messages(new ByteReader(this.data, r.pos, end));
    }
    r.pos = end;
  }

  private qwdFrame(r: ByteReader): void {
    const t = r.f32();
    if (this.time === 0 || t >= this.time) { if (t > this.time) { this.time = t; this.tick(); } }
    const c = r.u8();
    if (c === DEM.cmd) { r.skip(24 + 12); return; }
    if (c === DEM.set) { r.skip(8); return; }
    if (c !== DEM.read) throw new DemoError(`bad QWD command ${c}`, 'data');
    const len = r.i32();
    if (len < 0 || len > 1 << 20) throw new DemoError(`bad QWD message length ${len}`, 'data');
    const end = r.pos + len;
    // connectionless packets (-1 header) are the connect handshake
    if (len >= 8 && r.i32() !== -1) { r.i32(); this.messages(new ByteReader(this.data, r.pos, end)); }
    r.pos = end;
  }

  private t0 = -1;
  private tick(): void {
    if (this.armorPicks.length) {
      this.armorPicks = this.armorPicks.filter((a) => {
        if (this.time - a.t < 0.1 && this.mvd) return true;
        a.e.item = armorName(this.stats[a.slot]?.[STAT.ARMOR] ?? 0);
        return false;
      });
    }
    if (this.mvd) { this.frame++; this.b.time(this.time, this.frame); this.sample(); return; }
    if (this.t0 < 0) this.t0 = this.time;
    this.frame++;
    this.b.time(this.time - this.t0, this.frame);
    this.sample();
  }

  // --- readers
  private coord(r: ByteReader): number { return this.floatCoords ? r.f32() : r.i16() / 8; }
  private angle(r: ByteReader): number { return this.floatCoords ? (r.i16() * 360) / 65536 : (r.i8() * 360) / 256; }
  private angle16 = (r: ByteReader): number => (r.i16() * 360) / 65536;
  private str(r: ByteReader): string {
    const start = r.pos;
    while (r.pos < r.end && this.data[r.pos] !== 0) r.pos++;
    const s = this.data.subarray(start, r.pos);
    if (r.pos < r.end) r.pos++;
    return qwText(s);
  }

  private messages(r: ByteReader): void {
    while (r.pos < r.end) {
      const cmd = r.u8();
      this.message(r, cmd);
    }
  }

  private message(r: ByteReader, cmd: number): void {
    const b = this.b;
    switch (cmd) {
      case SVC.bad: case SVC.nop: case SVC.smallkick: case SVC.bigkick: case SVC.sellscreen: case SVC.killedmonster: case SVC.foundsecret: return;
      case SVC.disconnect: r.pos = r.end; return;
      case SVC.updatestat: { const s = r.u8(), v = r.u8(); this.stat(s, v); return; }
      case SVC.updatestatlong: { const s = r.u8(), v = r.i32(); this.stat(s, v); return; }
      case SVC.setview: r.u16(); return;
      case SVC.nq_time: r.f32(); return;
      case SVC.sound: {
        const ch = r.u16();
        const vol = ch & 0x8000 ? r.u8() / 255 : 1;
        if (ch & 0x4000) r.u8();
        const idx = r.u8(), pos: [number, number, number] = [this.coord(r), this.coord(r), this.coord(r)];
        const name = (this.sounds[idx] ?? '').toLowerCase(), ent = (ch >> 3) & 1023;
        const who = ent >= 1 ? this.slots[ent - 1]?.id : undefined;
        if (name) b.sound(name, pos, who, vol);
        const item = PICKUP_SOUNDS[name];
        if (item && who !== undefined) {
          const e: Extract<ReplayEvent, { type: 'pickup' }> = { type: 'pickup', t: b.t, tick: b.tick, player: who, item, pos };
          b.event(e);
          // every player's armour value is in the demo: it tells which armour it was
          if (item === 'armor') this.armorPicks.push({ e, t: b.t, slot: ent - 1 });
        }
        return;
      }
      case SVC.print: { const level = r.u8(); this.printPiece(level, this.str(r)); return; }
      case SVC.centerprint: {
        const s = this.str(r).trim();
        if (s && s !== this.lastCenter) b.event({ type: 'text', t: b.t, tick: b.tick, text: s });
        this.lastCenter = s;
        return;
      }
      case SVC.stufftext: {
        // the server info comes as a console command: fullserverinfo "\\key\\value…"
        const t = this.str(r);
        const m = /^fullserverinfo "(.*)"/s.exec(t);
        if (m) { const parts = m[1]!.split('\\'); for (let k = 1; k + 1 < parts.length; k += 2) this.serverInfo[parts[k]!] = parts[k + 1]!; }
        return;
      }
      case SVC.setangle: if (this.mvd) r.u8(); this.angle(r); this.angle(r); this.angle(r); return;
      case SVC.serverdata: this.serverData(r); return;
      case SVC.lightstyle: r.u8(); this.str(r); return;
      case SVC.updatefrags: { const i = r.u8(); this.frags[i] = r.i16(); this.teamScores(); b.frags(this.slots[i]?.id, this.frags[i]!); return; }
      case SVC.stopsound: r.u16(); return;
      case SVC.damage: r.u8(); r.u8(); this.coord(r); this.coord(r); this.coord(r); return;
      case SVC.spawnstatic: r.skip(4); for (let i = 0; i < 3; i++) { this.coord(r); this.angle(r); } return;
      case SVC.spawnbaseline: {
        const n = r.u16(), e = newEnt();
        e.model = r.u8(); r.skip(3);
        for (let i = 0; i < 3; i++) { e.origin[i] = this.coord(r); this.angle(r); }
        this.baselines.set(n, e);
        return;
      }
      case SVC.fte_spawnstatic2: { const [bits, more] = this.entityNum(r); this.entityDelta(r, bits, more, newEnt()); return; }
      case SVC.fte_spawnbaseline2: { const [bits, more, n] = this.entityNum(r); const e = newEnt(); this.entityDelta(r, bits, more, e); this.baselines.set(n, e); return; }
      case SVC.temp_entity: {
        const t = r.u8();
        if (t === 2 || t === 12) r.u8(); // gunshot, blood: count
        let ent = 0, from: [number, number, number] | undefined;
        if (t === 5 || t === 6 || t === 9) { ent = r.u16(); from = [this.coord(r), this.coord(r), this.coord(r)]; }
        const at: [number, number, number] = [this.coord(r), this.coord(r), this.coord(r)];
        if (from && t === 6) b.tracer(ent >= 1 ? this.slots[ent - 1]?.id : undefined, 'lightning', from, at);
        else if (t === 2 || t === 12) this.pellet(at);
        return;
      }
      case SVC.setpause: r.u8(); return;
      case SVC.spawnstaticsound: this.coord(r); this.coord(r); this.coord(r); r.skip(3); return;
      case SVC.intermission: for (let i = 0; i < 3; i++) this.coord(r); for (let i = 0; i < 3; i++) this.angle(r); return;
      case SVC.finale: this.str(r); return;
      case SVC.cdtrack: r.u8(); return;
      case SVC.updateping: r.u8(); r.i16(); return;
      case SVC.updateentertime: r.u8(); r.f32(); return;
      case SVC.muzzleflash: this.muzzle(r.u16()); return;
      case SVC.updateuserinfo: { const i = r.u8(), uid = r.i32(); this.userinfo(i, uid, this.str(r)); return; }
      case SVC.download: { const size = r.i16(); r.u8(); if (size > 0) r.skip(size); return; }
      case SVC.playerinfo: if (this.mvd) this.playerInfoMvd(r); else this.playerInfoQwd(r); return;
      case SVC.nails: case SVC.nails2: this.parseNails(r, cmd === SVC.nails2); return;
      case SVC.chokecount: r.u8(); return;
      case SVC.modellist: case SVC.fte_modellistshort: {
        let i = cmd === SVC.modellist ? r.u8() : r.u16();
        for (let s = this.str(r); s; s = this.str(r)) this.models[++i] = s;
        r.u8();
        const m = /^maps\/(.+)\.bsp$/i.exec(this.models[1] ?? '');
        if (m) this.b.info.map = m[1]!.toLowerCase();
        return;
      }
      case SVC.soundlist: {
        let i = r.u8();
        for (let s = this.str(r); s; s = this.str(r)) this.sounds[++i] = s;
        r.u8();
        return;
      }
      case SVC.packetentities: case SVC.deltapacketentities: {
        const delta = cmd === SVC.deltapacketentities;
        if (delta) r.u8();
        // a full update lists every entity (from its baseline); a delta lists the changes to the last frame
        const next = delta ? new Map(this.ents) : new Map<number, QwEntity>();
        for (;;) {
          const [bits, more, n] = this.entityNum(r);
          if (!n && !bits) break;
          if (bits & U.REMOVE) { next.delete(n); continue; }
          const old = (delta ? this.ents.get(n) : undefined) ?? this.baselines.get(n) ?? newEnt();
          const e: QwEntity = { model: old.model, origin: [...old.origin] };
          this.entityDelta(r, bits, more, e);
          next.set(n, e);
        }
        this.ents = next;
        this.missiles();
        return;
      }
      case SVC.maxspeed: case SVC.entgravity: r.f32(); return;
      case SVC.setinfo: {
        const i = r.u8(), k = this.str(r), v = this.str(r);
        const s = this.slots[i];
        if (s) { if (k === 'name') s.name = v; else if (k === 'team') s.team = v; this.slot(i); }
        return;
      }
      case SVC.serverinfo: { const k = this.str(r), v = this.str(r); this.serverInfo[k] = v; return; }
      case SVC.updatepl: r.u8(); r.u8(); return;
      case SVC.qizmovoice: r.skip(34); return;
      default: throw new DemoError(`unknown server message ${cmd}`, 'data');
    }
  }

  private serverData(r: ByteReader): void {
    for (;;) {
      const p = r.i32();
      if (p === PROTOCOL_FTE) this.fte = r.i32();
      else if (p === PROTOCOL_FTE2) this.fte2 = r.i32();
      else if (p === PROTOCOL_MVD1) this.mvdExt = r.i32();
      else { this.protocol = p; break; }
    }
    this.floatCoords = !!(this.fte & FTE_PEXT_FLOATCOORDS) || !!(this.mvdExt & MVD_PEXT1_FLOATCOORDS);
    r.i32(); // server count
    this.gameDir = this.str(r);
    if (this.mvd) r.f32(); else this.playerNum = r.u8() & 127;
    this.level = this.str(r);
    r.skip(40); // movevars
    const info = this.b.info;
    info.netProtocol = this.protocol;
    info.gameDir = this.gameDir;
    info.server = this.level;
    info.extra = { ...info.extra, fte: this.fte, fte2: this.fte2, mvd1: this.mvdExt };
  }

  /** QW packet entity header: 9-bit number + bits, FTE extensions for more entities and fields */
  private entityNum(r: ByteReader): [number, number, number] {
    let bits = r.u16();
    let n = bits & 0x1ff;
    bits &= ~0x1ff;
    let more = 0;
    if (bits & U.MOREBITS) {
      bits |= r.u8();
      if (bits & U.FTE_EVENMORE && this.fte) {
        more = r.u8();
        if (more & UFTE.YETMORE) more |= r.u8() << 8;
        if (more & UFTE.ENTITYDBL) n += 512;
        if (more & UFTE.ENTITYDBL2) n += 1024;
      }
    }
    return [bits, more, n];
  }

  private entityDelta(r: ByteReader, bits: number, more: number, e: QwEntity): void {
    if (bits & U.MODEL) e.model = r.u8(); else if (more & UFTE.MODELDBL) e.model = r.u16();
    if (bits & U.FRAME) r.u8();
    if (bits & U.COLORMAP) r.u8();
    if (bits & U.SKIN) r.u8();
    if (bits & U.EFFECTS) r.u8();
    if (bits & U.ORIGIN1) e.origin[0] = this.coord(r);
    if (bits & U.ANGLE1) this.angle(r);
    if (bits & U.ORIGIN2) e.origin[1] = this.coord(r);
    if (bits & U.ANGLE2) this.angle(r);
    if (bits & U.ORIGIN3) e.origin[2] = this.coord(r);
    if (bits & U.ANGLE3) this.angle(r);
    if (more & UFTE.TRANS) r.u8();
    if (more & UFTE.COLOURMOD) r.skip(3);
  }

  private playerInfoMvd(r: ByteReader): void {
    const n = r.u8(), flags = r.u16();
    const p = this.pos[n] ?? (this.pos[n] = { origin: [0, 0, 0], angles: [0, 0, 0], frame: 0, flags: 0, model: 0, seen: 0 });
    p.frame = r.u8();
    for (let i = 0; i < 3; i++) if (flags & (DF.ORIGIN << i)) p.origin[i] = this.coord(r);
    for (let i = 0; i < 3; i++) if (flags & (DF.ANGLES << i)) p.angles[i] = this.angle16(r);
    if (flags & DF.MODEL) p.model = r.u8();
    if (flags & DF.SKINNUM) r.u8();
    if (flags & DF.EFFECTS) r.u8();
    if (flags & DF.WEAPONFRAME) r.u8();
    p.flags = flags;
    p.seen = this.frame;
  }

  private playerInfoQwd(r: ByteReader): void {
    const n = r.u8(), flags = r.u16();
    const p = this.pos[n] ?? (this.pos[n] = { origin: [0, 0, 0], angles: [0, 0, 0], frame: 0, flags: 0, model: 0, seen: 0 });
    p.origin = [this.coord(r), this.coord(r), this.coord(r)];
    p.frame = r.u8();
    if (flags & PF_.MSEC) r.u8();
    if (flags & PF_.COMMAND) {
      const cb = r.u8();
      if (cb & CM.ANGLE1) p.angles[0] = this.angle16(r);
      if (cb & CM.ANGLE2) p.angles[1] = this.angle16(r);
      if (cb & CM.ANGLE3) p.angles[2] = this.angle16(r);
      if (cb & CM.FORWARD) r.i16();
      if (cb & CM.SIDE) r.i16();
      if (cb & CM.UP) r.i16();
      if (cb & CM.BUTTONS) r.u8();
      if (cb & CM.IMPULSE) r.u8();
      r.u8(); // msec
    }
    for (let i = 0; i < 3; i++) if (flags & (PF_.VELOCITY1 << i)) r.i16();
    if (flags & PF_.MODEL) p.model = r.u8();
    if (flags & PF_.SKINNUM) r.u8();
    if (flags & PF_.EFFECTS) r.u8();
    if (flags & PF_.WEAPONFRAME) r.u8();
    // the QWD bits use other positions for dead / gib: translate to the MVD ones
    p.flags = (flags & PF_.DEAD ? DF.DEAD : 0) | (flags & PF_.GIB ? DF.GIB : 0);
    p.seen = this.frame;
  }

  private stat(s: number, v: number): void {
    // MVD: stats of the player the message is for; QWD: the recording player
    const n = this.mvd ? (this.targetType === DEM.stats || this.targetType === DEM.single ? this.target : -1) : this.playerNum;
    if (n < 0 || n >= 32 || s >= 32) return;
    (this.stats[n] ??= new Int32Array(32))[s] = v;
  }

  private userinfo(i: number, uid: number, info: string): void {
    const kv: Record<string, string> = {};
    const parts = info.split('\\');
    for (let k = 1; k + 1 < parts.length; k += 2) kv[parts[k]!] = parts[k + 1]!;
    if (!kv.name) { this.slots[i] = undefined; return; }
    const s = this.slots[i] ?? (this.slots[i] = { name: '', team: '', spectator: false, userid: uid });
    s.name = kv.name; s.team = kv.team ?? ''; s.spectator = !!kv['*spectator']; s.userid = uid;
    this.slot(i);
  }

  private slot(i: number): void {
    const s = this.slots[i]!;
    if (s.spectator) return;
    s.id = this.b.player(`u:${s.userid}`, { name: s.name, bot: undefined });
    this.b.players[s.id]!.team = this.team(s);
    if (this.frags[i] !== undefined) this.b.frags(s.id, this.frags[i]!);
  }

  /** team play: CTF by flag colour; otherwise the first team name seen is side 2, the second side 3 */
  private team(s: Slot): TeamId {
    if (!Number(this.serverInfo.teamplay ?? 0) || !s.team) return 0;
    const t = s.team.toLowerCase();
    // CTF: the teams are the flags' colours; team deathmatch: any two names, in the order they show up
    if ((this.serverInfo.mode ?? '').toLowerCase() === 'ctf' || Number(this.serverInfo.teamplay ?? 0) === 4 && (t === 'red' || t === 'blue')) {
      if (t === 'red' || t === 'blue') { const side: TeamId = t === 'red' ? 2 : 3; if (!this.teamSide.has(t)) { this.teamSide.set(t, side); this.b.teamName(side as 2 | 3, s.team); } return side; }
    }
    let side = this.teamSide.get(t);
    if (side === undefined) {
      side = this.teamSide.size === 0 ? 2 : this.teamSide.size === 1 ? 3 : 0;
      this.teamSide.set(t, side);
      if (side) this.b.teamName(side as 2 | 3, s.team);
    }
    return side;
  }

  /** team deathmatch: a team's score is the sum of its players' frags (CTF scores come with captures) */
  private teamScores(): void {
    if (!Number(this.serverInfo.teamplay ?? 0) || (this.serverInfo.mode ?? '').toLowerCase() === 'ctf') return;
    const sum: Record<number, number> = {};
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s?.id === undefined || s.spectator) continue;
      const side = this.team(s);
      if (side === 2 || side === 3) sum[side] = (sum[side] ?? 0) + (this.frags[i] ?? 0);
    }
    for (const side of [2, 3] as const) if (sum[side] !== undefined && sum[side] !== this.b.teams[side].score) this.b.score(side, sum[side]!);
  }

  private muzzle(ent: number): void {
    const s = this.slots[ent - 1];
    if (s?.id === undefined) return;
    const b = this.b;
    const weapon = this.weapon(ent - 1);
    b.event({ type: 'shot', t: b.t, tick: b.tick, player: s.id, weapon, pos: b.pos(s.id) });
    if (weapon === 'shotgun' || weapon === 'super_shotgun') this.shooters.push({ player: s.id, t: b.t, weapon });
  }

  /** an impact puff or blood of a shotgun shot: a tracer from the shooter whose aim fits it best */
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

  /** projectiles among the packet entities (rockets, grenades) */
  private missiles(): void {
    const b = this.b, open = new Set<string>();
    for (const [n, e] of this.ents) {
      const w = MISSILE_MODELS[(this.models[e.model] ?? '').toLowerCase()];
      if (!w) continue;
      const key = `e:${n}`;
      open.add(key);
      b.missile(key, w, undefined, e.origin[0], e.origin[1], e.origin[2]);
    }
    for (const k of b.missileKeys()) if (k.startsWith('e:') && !open.has(k)) b.missileGone(k);
  }

  /** nails are sent apart from the entities: packed positions (12 bits per axis), numbered in svc_nails2 */
  private parseNails(r: ByteReader, numbered: boolean): void {
    const b = this.b, count = r.u8(), seen = new Set<string>(), prev = this.nails, next = new Map<string, [number, number, number]>();
    for (let i = 0; i < count; i++) {
      const num = numbered ? r.u8() : -1;
      const v = [r.u8(), r.u8(), r.u8(), r.u8(), r.u8(), r.u8()];
      const p: [number, number, number] = [
        ((v[0]! + ((v[1]! & 15) << 8)) << 1) - 4096,
        (((v[1]! >> 4) + (v[2]! << 4)) << 1) - 4096,
        ((v[3]! + ((v[4]! & 15) << 8)) << 1) - 4096,
      ];
      let key = numbered ? `n:${num}` : '';
      if (!numbered) {
        // the same nail moved at most ~1000 u/s since the last list
        let bd = 160 * 160;
        for (const [k, q] of prev) {
          if (seen.has(k)) continue;
          const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
          if (d < bd) { bd = d; key = k; }
        }
        if (!key) key = `q:${this.nailSeq++}`;
      }
      seen.add(key);
      next.set(key, p);
      b.missile(key, 'nailgun', undefined, p[0], p[1], p[2]);
    }
    for (const k of b.missileKeys()) if ((k.startsWith('n:') || k.startsWith('q:')) && !seen.has(k)) b.missileGone(k);
    this.nails = next;
  }

  private weapon(n: number): string {
    const st = this.stats[n];
    if (!st) return '';
    // the view model is what the player holds right now; the active weapon bit lags behind in MVDs
    const vm = /progs\/v_(\w+)\.mdl$/i.exec(this.models[st[STAT.WEAPON]!] ?? '');
    if (vm) return VIEW_MODEL[vm[1]!.toLowerCase()] ?? vm[1]!.toLowerCase();
    const a = st[STAT.ACTIVEWEAPON]!;
    for (const [bit, name] of WEAPON_BITS) if (a === bit) return name;
    return '';
  }

  private nameAt(text: string, from: number): { slot: number; end: number } | null {
    let best: { slot: number; end: number } | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s || s.spectator || !s.name || !text.startsWith(s.name, from)) continue;
      if (!best || s.name.length > best.end - from) best = { slot: i, end: from + s.name.length };
    }
    return best;
  }

  private printPiece(level: number, s: string): void {
    this.line += s;
    let i: number;
    while ((i = this.line.indexOf('\n')) >= 0) {
      const l = this.line.slice(0, i);
      this.line = this.line.slice(i + 1);
      this.print(level, l);
    }
  }

  private print(level: number, text: string): void {
    const b = this.b;
    const clean = text.replace(/^[\x01\x02]/, '').trim();
    if (!clean) return;
    const at = this.nameAt(clean, 0);
    const id = (slot: number | undefined) => (slot === undefined ? undefined : this.slots[slot]?.id);
    // chat (level 3): "name: text", team chat "(name): text"
    if (level === 3) {
      const tm = /^\((.+?)\): (.*)$/.exec(clean);
      if (tm) { const a = this.nameAt(tm[1]!, 0); b.event({ type: 'chat', t: b.t, tick: b.tick, player: id(a?.slot), text: tm[2]!, team: true }); return; }
      if (at && clean.startsWith(': ', at.end)) { b.event({ type: 'chat', t: b.t, tick: b.tick, player: id(at.slot), text: clean.slice(at.end + 2) }); return; }
    }
    if (at) {
      const flag = /^ (got|captured|lost|returned|defends) the (RED|BLUE) flag/i.exec(clean.slice(at.end));
      if (flag && flag[1]!.toLowerCase() !== 'defends') {
        const action = ({ got: 'taken', captured: 'captured', lost: 'dropped', returned: 'returned' } as const)[flag[1]!.toLowerCase() as 'got'];
        const pid = id(at.slot);
        b.event({ type: 'flag', action, team: flag[2]!.toUpperCase() === 'RED' ? 2 : 3, player: pid, t: b.t, tick: b.tick, pos: b.pos(pid) });
        return;
      }
      if (TEAMKILLS.includes(clean.slice(at.end).replace(/[.!]?\s*$/, ''))) { this.teamKills.push({ t: b.t, slot: at.slot }); return; }
      const o = readObituary(clean, at.end, (from) => this.nameAt(clean, from), QW_OBITUARIES);
      if (o) {
        const first = id(at.slot), other = id(o.killer);
        const [victim, killer] = o.killerFirst ? [other, first] : [first, other];
        if (victim !== undefined) b.kill(victim, killer, o.weapon);
        return;
      }
    }
    b.event({ type: 'text', t: b.t, tick: b.tick, text: clean });
  }

  /**
   * Deaths the server did not name a victim for (team kills: "<killer> mows down a teammate") become kills: a player
   * that died with no death message within a second, the killer from a team-kill message of that moment.
   */
  private unnamedDeaths(): void {
    const b = this.b;
    const kills = b.events.filter((e) => e.type === 'kill') as { t: number; victim: number }[];
    for (const d of this.deaths) {
      const id = this.slots[d.slot]?.id;
      if (id === undefined || kills.some((k) => k.victim === id && Math.abs(k.t - d.t) < 1)) continue;
      const tk = this.teamKills.findIndex((k) => Math.abs(k.t - d.t) < 1 && k.slot !== d.slot);
      const killer = tk >= 0 ? this.slots[this.teamKills[tk]!.slot]?.id : undefined;
      if (tk >= 0) this.teamKills.splice(tk, 1);
      const saveT = b.t, saveTick = b.tick;
      b.t = d.t; b.tick = d.tick;
      b.kill(id, killer, tk >= 0 ? 'teamkill' : 'world', { pos: d.pos });
      b.t = saveT; b.tick = saveTick;
    }
    b.events.sort((x, y) => x.t - y.t);
  }

  private sample(): void {
    const b = this.b;
    for (let n = 0; n < this.slots.length; n++) {
      const s = this.slots[n];
      if (s?.id === undefined) continue;
      const st = b.state(s.id);
      const p = this.pos[n];
      let f = !this.mvd && n === this.playerNum ? PF.Recorder : 0;
      // MVD player info is sent only when something changed: a player stays where it was last seen
      if (p && (this.mvd || p.seen >= this.frame - 1)) {
        f |= PF.Present;
        st.x = p.origin[0]; st.y = p.origin[1]; st.z = p.origin[2];
        st.pitch = ((p.angles[0] + 180) % 360 + 360) % 360 - 180; st.yaw = p.angles[1];
        if (!(p.flags & (DF.DEAD | DF.GIB))) f |= PF.Alive;
        const alive = !(p.flags & (DF.DEAD | DF.GIB));
        if (this.wasAlive[n] && !alive) this.deaths.push({ t: b.t, tick: b.tick, slot: n, pos: [p.origin[0], p.origin[1], p.origin[2]] });
        this.wasAlive[n] = alive;
      }
      const stats = this.stats[n];
      if (stats) {
        st.hp = Math.max(0, Math.min(255, stats[STAT.HEALTH]!));
        st.armor = Math.max(0, Math.min(255, stats[STAT.ARMOR]!));
        st.weapon = this.weapon(n);
        if (st.hp <= 0) f &= ~PF.Alive;
        // what they carry: weapons, the armour, powerups (the stats of every player are in an MVD)
        if (stats[STAT.ITEMS]) b.inventory(s.id, f & PF.Alive ? itemsOf(stats[STAT.ITEMS]!) : []);
      } else st.hp = f & PF.Alive ? 100 : 0;
      st.team = this.team(s);
      b.players[s.id]!.team = st.team;
      st.flags = f;
    }
  }
}

export function baseInfo(mvd: boolean): DemoInfo {
  return {
    engine: 'quakeworld', format: mvd ? 'MVD' : 'QWD', game: 'quakeworld', gameDir: 'qw', map: '', server: '', client: mvd ? 'MVD' : '',
    demoProtocol: 0, netProtocol: 0, duration: 0, ticks: 0, frames: 0, tickRate: 0, hltv: mvd || undefined,
  };
}
