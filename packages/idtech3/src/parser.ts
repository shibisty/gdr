// id Tech 3 demos (.dm_66/67/68 Quake III Arena and Team Arena, .dm_73/90/91 Quake Live).
// A demo is blocks of i32 server message sequence, i32 length (-1 ends), and a Huffman-coded server message:
// i32 reliable acknowledge, then svc_* commands. svc_gamestate carries the configstrings and entity baselines,
// svc_snapshot a playerState delta and the entities delta from an older snapshot. Game modules (`@gdrjs/quake3`,
// `@gdrjs/quakelive`) give the meaning of the numbers: events, means of death, weapons, configstring slots.

import { DemoError, PF, ReplayBuilder, Ticker, type DemoInfo, type ParseOptions, type Replay, type TeamId } from '@gdrjs/core';
import { fieldsFor, type NetField } from './fields';
import { Q3Msg } from './msg';
import { EVENT_SOUND, FIRE_SOUND, IMPACT_SOUND, itemName, type EvKind } from './sounds';

export const SVC: Readonly<Record<'bad' | 'nop' | 'gamestate' | 'configstring' | 'baseline' | 'serverCommand' | 'download' | 'snapshot' | 'EOF' | 'extension' | 'voip', number>> = { bad: 0, nop: 1, gamestate: 2, configstring: 3, baseline: 4, serverCommand: 5, download: 6, snapshot: 7, EOF: 8, extension: 9, voip: 10 };
const GENTITYNUM_BITS = 10;
const MAX_GENTITIES = 1 << GENTITYNUM_BITS;
const ENTITYNUM_WORLD = MAX_GENTITIES - 2;
const PACKET_BACKUP = 32;
const FLOAT_INT_BITS = 13, FLOAT_INT_BIAS = 1 << (FLOAT_INT_BITS - 1);
/** entity types shared by all id Tech 3 games */
export const ET: Readonly<Record<'GENERAL' | 'PLAYER' | 'ITEM' | 'MISSILE' | 'EVENTS', number>> = { GENERAL: 0, PLAYER: 1, ITEM: 2, MISSILE: 3, EVENTS: 13 };
const EF_DEAD = 1, EF_FIRING = 0x100;
const TR = { STATIONARY: 0, INTERPOLATE: 1, LINEAR: 2, LINEAR_STOP: 3, SINE: 4, GRAVITY: 5 };
/** how far the lightning gun reaches (LIGHTNING_RANGE) */
const LIGHTNING_RANGE = 768;
const EV_EVENT_BITS = 0x300;

/** an entity or player state: field name → value (floats as numbers) */
export type State = Record<string, number>;

/** what a game module tells the engine */
export interface IdTech3Game {
  id: string;
  title: string;
  /** 0 — not this game, 1 — certainly: by protocol and the server info (gamename, fs_game) */
  match(protocol: number, serverInfo: Record<string, string>): number;
  /** configstring slots */
  cs: { players: number; scores1: number; scores2: number; levelStartTime: number };
  /** event numbers (entity_event_t): obituaries and shots, and the ones with sounds and pictures (see `Q3_EVENTS`) */
  ev: { obituary: number; fireWeapon: number; itemPickup?: number } & Partial<Record<EvKind, number>>;
  /** configstring of sound index 1 minus 1 (CS_SOUNDS: 288 in Quake III; Quake Live counts from 274 − 1) */
  csSounds?: number;
  /** bg_itemlist class names by item number (EV_ITEM_PICKUP carries the number) */
  items?: readonly string[];
  /** means of death by number */
  mods: readonly string[];
  /** weapons by number */
  weapons: readonly string[];
  /** playerState stats index of the armour */
  statArmor: number;
  /** g_gametype → name */
  gametypes: readonly string[];
  /** team game types (players have red / blue sides) */
  teamGame(gametype: number): boolean;
}

interface Snapshot { messageNum: number; serverTime: number; ps: State; ents: Map<number, State> }

export function parseInfoString(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = s.split('\\');
  for (let i = s.startsWith('\\') ? 1 : 0; i + 1 < parts.length; i += 2) out[parts[i]!.toLowerCase()] = parts[i + 1]!;
  return out;
}

/** Quake colour codes (^1 red…) out of a name */
export const stripColors = (s: string): string => s.replace(/\^[^^]/g, '');

export class IdTech3Parser {
  readonly b: ReplayBuilder;
  protocol: number = 0;
  game: IdTech3Game | null = null;
  readonly configStrings: string[] = [];
  readonly baselines: Map<number, State> = new Map();
  clientNum: number = -1;
  serverInfo: Record<string, string> = {};
  private entityFields: readonly NetField[] = [];
  private playerFields: readonly NetField[] = [];
  private readonly snaps: (Snapshot | undefined)[] = new Array(PACKET_BACKUP);
  snap: Snapshot | null = null;
  private prev: Snapshot | null = null;
  private t0 = -1;
  private seq = 0;
  private readonly slotIds: (number | undefined)[] = [];
  private gametype = 0;

  constructor(private readonly data: Uint8Array, private readonly games: readonly IdTech3Game[], private readonly fileProtocol = 0, opts: ConstructorParameters<typeof ReplayBuilder>[1] = {}) {
    this.b = new ReplayBuilder(baseInfo(fileProtocol), opts);
    this.b.detectTeleports = true;
    if (fileProtocol) this.setProtocol(fileProtocol);
  }

  private setProtocol(p: number): void {
    this.protocol = p;
    const f = fieldsFor(p);
    this.entityFields = f.entity;
    this.playerFields = f.player;
    this.b.info.netProtocol = p;
  }

  run(opts: ParseOptions = {}): Replay {
    const ticker = new Ticker(opts, this.data.length);
    const dv = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    let p = 0, blocks = 0;
    while (p + 8 <= this.data.length) {
      this.seq = dv.getInt32(p, true);
      const len = dv.getInt32(p + 4, true);
      if (len === -1) break;
      if (len < 0 || p + 8 + len > this.data.length) { this.b.warn(`bad block length ${len} at ${p}`); break; }
      const m = new Q3Msg(this.data, p + 8, p + 8 + len);
      p += 8 + len;
      blocks++;
      try { this.message(m); } catch (e) {
        if (e instanceof DemoError && (e.code === 'aborted' || e.code === 'unsupported')) throw e;
        this.b.warn(`message ${this.seq} (${this.lastCmd}): ${e instanceof Error ? e.message : String(e)}`);
      }
      ticker.check(p);
    }
    const info = this.b.info;
    const last = this.snap && this.t0 >= 0 ? (this.snap.serverTime - this.t0) / 1000 : 0;
    info.duration = last;
    info.frames = blocks;
    info.ticks = this.snap && this.t0 >= 0 ? this.snap.serverTime - this.t0 : 0;
    info.tickRate = last > 0 ? Math.round(blocks / last) : 0;
    this.scores();
    return this.b.finish(last);
  }

  private message(m: Q3Msg): void {
    m.i32(); // reliable acknowledge
    for (;;) {
      if (m.done) return;
      let cmd = m.u8();
      if (cmd === SVC.EOF) {
        // svc_extension (ioquake3 VoIP) may follow an EOF
        if (this.protocol >= 73 || m.bitEnd - m.bit < 8) return;
        const save = m.bit;
        try { if (m.u8() !== SVC.extension) { m.bit = save; return; } } catch { return; }
        cmd = m.u8();
      }
      this.lastCmd = cmd;
      switch (cmd) {
        case SVC.nop: break;
        case SVC.serverCommand: this.serverCommand(m.i32(), m.string(1024, this.protocol >= 91)); break;
        case SVC.gamestate: this.gamestate(m); break;
        case SVC.snapshot: this.snapshot(m); break;
        case SVC.download: throw new DemoError('download in a demo', 'data');
        case SVC.voip: return; // ioquake3 VoIP data: nothing of ours follows
        default: throw new DemoError(`unknown server message ${cmd}`, 'data');
      }
    }
  }

  private gamestate(m: Q3Msg): void {
    m.i32(); // server command sequence
    for (;;) {
      const cmd = m.u8();
      if (cmd === SVC.EOF) break;
      if (cmd === SVC.configstring) {
        const i = m.i16();
        this.configString(i, m.string(8192, this.protocol >= 91));
      } else if (cmd === SVC.baseline) {
        const n = m.bits(GENTITYNUM_BITS);
        this.baselines.set(n, this.readEntity(m, null, n) ?? {});
      } else throw new DemoError(`bad gamestate command ${cmd}`, 'data');
    }
    this.clientNum = m.i32();
    m.i32(); // checksum feed
  }

  configString(i: number, s: string): void {
    this.configStrings[i] = s;
    const info = this.b.info;
    if (i === 0) {
      this.serverInfo = parseInfoString(s);
      const si = this.serverInfo;
      const proto = Number(si.protocol ?? 0);
      if (proto && proto !== this.protocol) this.setProtocol(proto);
      if (!this.protocol) this.setProtocol(68);
      info.map = (si.mapname ?? '').toLowerCase();
      info.server = stripColors(si.sv_hostname ?? '');
      info.gameDir = si.fs_game || si.gamename || 'baseq3';
      this.gametype = Number(si.g_gametype ?? 0);
      let best: IdTech3Game | null = null, score = 0;
      for (const g of this.games) { const sc = g.match(this.protocol, si); if (sc > score) { score = sc; best = g; } }
      this.game = best;
      if (best) {
        info.game = best.id;
        info.extra = { ...info.extra, gametype: best.gametypes[this.gametype] ?? String(this.gametype), gamename: si.gamename ?? '' };
      }
      return;
    }
    const g = this.game;
    if (!g) return;
    if (i >= g.cs.players && i < g.cs.players + 64) this.playerInfo(i - g.cs.players, s);
  }

  private playerInfo(slot: number, s: string): void {
    if (!s) return;
    const v = parseInfoString(s);
    const name = stripColors(v.n ?? '');
    if (!name) return;
    const id = this.b.player(`c:${slot}`, { name, bot: v.skill !== undefined || undefined });
    this.slotIds[slot] = id;
    // the model names the folder of the player's own sounds (sarge/default → sound/player/sarge/)
    const model = (v.model ?? '').split('/')[0]!.toLowerCase();
    if (model) this.slotModel[slot] = model;
    this.b.players[id]!.team = this.team(Number(v.t ?? 0));
  }

  /** team field of the player info (0 free, 1 red, 2 blue, 3 spectator) → replay team (red = 2, blue = 3) */
  private team(t: number): TeamId {
    if (t === 3) return 1;
    if (!this.game?.teamGame(this.gametype)) return 0;
    return t === 1 ? 2 : t === 2 ? 3 : 0;
  }

  private serverCommand(_seq: number, cmd: string): void {
    const sp = cmd.indexOf(' ');
    const name = sp < 0 ? cmd : cmd.slice(0, sp);
    const rest = sp < 0 ? '' : cmd.slice(sp + 1);
    const b = this.b;
    const unq = (s: string): string => s.replace(/^"/, '').replace(/"\s*$/, '');
    switch (name) {
      case 'cs': {
        const m = /^(\d+) (.*)$/s.exec(rest);
        if (m) this.configString(Number(m[1]), unq(m[2]!));
        return;
      }
      case 'bcs0': { const m = /^(\d+) (.*)$/s.exec(rest); if (m) this.bigCs = { i: Number(m[1]), s: unq(m[2]!) }; return; }
      case 'bcs1': { const m = /^(\d+) (.*)$/s.exec(rest); if (m && this.bigCs) this.bigCs.s += unq(m[2]!); return; }
      case 'bcs2': {
        const m = /^(\d+) (.*)$/s.exec(rest);
        if (m && this.bigCs) { this.configString(this.bigCs.i, this.bigCs.s + unq(m[2]!)); this.bigCs = null; }
        return;
      }
      case 'chat': case 'tchat': {
        const text = stripColors(unq(rest)).replace(/[\x19]/g, '');
        const m = /^(?:\()?(.+?)(?:\))?(?: \(.*?\))?: (.*)$/s.exec(text);
        const who = m ? this.findPlayer(m[1]!) : undefined;
        b.event({ type: 'chat', t: b.t, tick: b.tick, player: who, text: m && who !== undefined ? m[2]! : text, team: name === 'tchat' || undefined });
        return;
      }
      case 'cp': case 'print': {
        const text = stripColors(unq(rest)).trim();
        for (const l of text.split('\n')) if (l.trim()) b.event({ type: 'text', t: b.t, tick: b.tick, text: l.trim() });
        return;
      }
      default:
    }
  }
  private bigCs: { i: number; s: string } | null = null;
  private lastCmd = 0;

  private findPlayer(name: string): number | undefined {
    for (const id of this.slotIds) if (id !== undefined && this.b.players[id]!.name === name) return id;
    return undefined;
  }

  /** MSG_ReadDeltaEntity; null = removed */
  private readEntity(m: Q3Msg, from: State | null, number: number): State | null {
    if (m.bits(1) === 1) return null;
    const to: State = from ? { ...from } : {};
    if (m.bits(1) === 0) return to;
    const fields = this.entityFields;
    const lc = m.u8();
    if (lc > fields.length) throw new DemoError(`bad entity field count ${lc} (protocol ${this.protocol})`, 'data');
    for (let i = 0; i < lc; i++) {
      if (!m.bits(1)) continue;
      const [name, bits] = fields[i]!;
      to[name] = this.readField(m, bits);
    }
    to.number = number;
    return to;
  }

  private readField(m: Q3Msg, bits: number): number {
    if (bits === 0) {
      if (m.bits(1) === 0) return 0;
      if (m.bits(1) === 0) return m.bits(FLOAT_INT_BITS) - FLOAT_INT_BIAS;
      return m.floatBits();
    }
    if (m.bits(1) === 0) return 0;
    return m.bits(bits);
  }

  private readPlayerState(m: Q3Msg, from: State | null): State {
    const to: State = from ? { ...from } : {};
    const fields = this.playerFields;
    const lc = m.u8();
    if (lc > fields.length) throw new DemoError(`bad player field count ${lc} (protocol ${this.protocol})`, 'data');
    for (let i = 0; i < lc; i++) {
      if (!m.bits(1)) continue;
      const [name, bits] = fields[i]!;
      if (bits === 0) {
        if (m.bits(1) === 0) to[name] = m.bits(FLOAT_INT_BITS) - FLOAT_INT_BIAS;
        else to[name] = m.floatBits();
      } else to[name] = m.bits(bits);
    }
    if (m.bits(1)) {
      // stats, persistant, ammo: shorts; powerups: longs
      const arrays: [string, (m: Q3Msg) => number][] = [['stats', (x) => x.i16()], ['persistant', (x) => x.i16()], ['ammo', (x) => x.i16()], ['powerups', (x) => x.i32()]];
      for (const [arr, read] of arrays) {
        if (!m.bits(1)) continue;
        const bits = m.bits(16);
        for (let i = 0; i < 16; i++) if (bits & (1 << i)) to[`${arr}[${i}]`] = read(m);
      }
    }
    return to;
  }

  private snapshot(m: Q3Msg): void {
    const serverTime = m.i32();
    const deltaNum = m.u8();
    m.u8(); // snap flags
    m.skipBytes(m.u8()); // area mask
    const messageNum = this.seq;
    let old: Snapshot | undefined;
    if (deltaNum) {
      old = this.snaps[(messageNum - deltaNum) & (PACKET_BACKUP - 1)];
      if (!old || old.messageNum !== messageNum - deltaNum) { this.b.warn(`snapshot ${messageNum}: delta ${deltaNum} is missing`); old = undefined; }
    }
    const ps = this.readPlayerState(m, old ? old.ps : null);
    const ents = new Map<number, State>();
    if (old) for (const [n, e] of old.ents) ents.set(n, e);
    for (;;) {
      const n = m.bits(GENTITYNUM_BITS);
      if (n === MAX_GENTITIES - 1) break;
      const from = old?.ents.get(n) ?? this.baselines.get(n) ?? null;
      const e = this.readEntity(m, from, n);
      if (e) ents.set(n, e); else ents.delete(n);
    }
    const snap: Snapshot = { messageNum, serverTime, ps, ents };
    this.snaps[messageNum & (PACKET_BACKUP - 1)] = snap;
    this.prev = this.snap;
    this.snap = snap;
    if (this.t0 < 0) this.t0 = serverTime;
    this.b.time(Math.max(0, (serverTime - this.t0) / 1000), serverTime);
    this.events(snap);
    this.playerEvents(snap);
    this.sample(snap);
    this.missiles(snap);
  }

  /** projectiles (ET_MISSILE): their trajectory at the snapshot time */
  private missiles(s: Snapshot): void {
    const g = this.game, b = this.b;
    if (!g) return;
    const open = new Set<string>();
    for (const [n, e] of s.ents) {
      const type = e.eType ?? 0;
      if (type === ET.PLAYER && n < 64 && (e.eFlags ?? 0) & EF_FIRING && g.weapons[e.weapon ?? 0] === 'lightning') this.beam(n, e);
      if (type !== ET.MISSILE) continue;
      const w = g.weapons[e.weapon ?? 0] ?? '';
      if (!w) continue;
      const key = `e:${n}`;
      open.add(key);
      const p = trajectory(e, s.serverTime);
      b.missile(key, w, undefined, p[0], p[1], p[2]);
    }
    for (const k of b.missileKeys()) if (!open.has(k)) b.missileGone(k);
  }

  /** the lightning gun's beam while it fires: from the eyes along the view, as far as it reaches */
  private beam(n: number, e: State): void {
    const id = this.slotIds[n];
    if (id === undefined) return;
    const st = this.b.state(id);
    const yaw = (st.yaw * Math.PI) / 180, pitch = (st.pitch * Math.PI) / 180;
    const from: [number, number, number] = [st.x, st.y, st.z + 20];
    const to: [number, number, number] = [
      from[0] + Math.cos(yaw) * Math.cos(pitch) * LIGHTNING_RANGE,
      from[1] + Math.sin(yaw) * Math.cos(pitch) * LIGHTNING_RANGE,
      from[2] - Math.sin(pitch) * LIGHTNING_RANGE,
    ];
    this.b.tracer(id, 'lightning', from, to);
  }

  /** entity events new in this snapshot: temp event entities that just appeared, players' event changes */
  private events(s: Snapshot): void {
    const g = this.game;
    if (!g) return;
    const prev = this.prev?.ents;
    for (const [n, e] of s.ents) {
      const type = e.eType ?? 0;
      let ev = -1;
      const pe = prev?.get(n);
      if (type >= ET.EVENTS) {
        if (pe && pe.eType === type) continue; // the same temporary event entity, seen in the previous snapshot
        ev = type - ET.EVENTS;
      } else if (e.event && (!pe || pe.event !== e.event)) ev = e.event & ~EV_EVENT_BITS;
      if (ev < 0) continue;
      this.event(ev, e, n);
    }
  }

  /** the followed player's own events are in its playerState (cg_playerstate.c CG_CheckPlayerstateEvents) */
  private playerEvents(s: Snapshot): void {
    if (!this.game) return;
    const ps = s.ps, ops = this.prev?.ps;
    if (!ops) return;
    const n = ps.clientNum ?? this.clientNum;
    const as = { ...ps, weapon: ps.weapon ?? 0 } as State;
    if (ps.externalEvent && ps.externalEvent !== ops.externalEvent) this.event(ps.externalEvent & ~EV_EVENT_BITS, { ...as, eventParm: ps.externalEventParm ?? 0 }, n);
    const seq = ps.eventSequence ?? 0, oseq = ops.eventSequence ?? 0;
    for (let i = Math.max(oseq, seq - 2); i < seq; i++) {
      const ev = ps[`events[${i & 1}]`] ?? 0;
      if (ev) this.event(ev & ~EV_EVENT_BITS, { ...as, eventParm: ps[`eventParms[${i & 1}]`] ?? 0 }, n);
    }
  }

  private event(ev: number, e: State, n: number): void {
    const g = this.game!, b = this.b;
    if (ev === g.ev.obituary) {
      const target = this.slotIds[e.otherEntityNum ?? -1];
      if (target === undefined) return;
      const a = e.otherEntityNum2 ?? ENTITYNUM_WORLD;
      const attacker = a < 64 ? this.slotIds[a] : undefined;
      const mod = e.eventParm ?? 0;
      b.kill(target, attacker, g.mods[mod] ?? `mod${mod}`);
      return;
    }
    const at = evPos(e);
    const who = n < 64 ? this.slotIds[n] : undefined;
    if (ev === g.ev.fireWeapon && n < 64) {
      const w = g.weapons[e.weapon ?? 0] ?? '';
      if (who !== undefined) b.event({ type: 'shot', t: b.t, tick: b.tick, player: who, weapon: w, pos: b.pos(who) });
      const snd = FIRE_SOUND[w];
      if (snd) this.sound(snd, n, b.pos(who) ?? at);
      return;
    }
    const kind = this.evKind(ev);
    if (!kind) return;
    switch (kind) {
      case 'itemPickup': {
        const cls = g.items?.[e.eventParm ?? 0];
        if (who !== undefined && cls) b.event({ type: 'pickup', t: b.t, tick: b.tick, player: who, item: itemName(cls), pos: at });
        this.sound(EVENT_SOUND.itemPickup!, n, at);
        return;
      }
      case 'footstep': case 'footstepMetal': {
        const k = 1 + ((this.snap?.serverTime ?? 0) / 50 + n) % 4 | 0;
        this.sound(kind === 'footstep' ? `sound/player/footsteps/step${k}.wav` : `sound/player/footsteps/clank${k}.wav`, n, at, 0.6);
        return;
      }
      case 'generalSound': case 'globalSound': case 'globalTeamSound': {
        const name = this.configStrings[(g.csSounds ?? 288) + (e.eventParm ?? 0)];
        if (name) this.sound(name, n, kind === 'generalSound' ? at : undefined);
        return;
      }
      case 'pain': {
        const hp = e.eventParm ?? 100;
        this.sound(`*pain${hp < 25 ? 25 : hp < 50 ? 50 : hp < 75 ? 75 : 100}_1.wav`, n, at);
        return;
      }
      case 'missileHit': case 'missileMiss': case 'missileMissMetal': {
        const snd = IMPACT_SOUND[g.weapons[e.weapon ?? 0] ?? ''];
        if (snd) this.sound(snd, n, at);
        return;
      }
      case 'bulletHitWall': case 'bulletHitFlesh': {
        // otherEntityNum shoots; the bullet ends here
        const shooter = e.otherEntityNum !== undefined && e.otherEntityNum < 64 ? this.slotIds[e.otherEntityNum] : undefined;
        if (shooter !== undefined) {
          const st = b.state(shooter);
          b.tracer(shooter, st.weapon || 'machinegun', [st.x, st.y, st.z + 20], at);
        }
        if (kind === 'bulletHitWall') this.sound(`sound/weapons/machinegun/ric${1 + ((e.eventParm ?? 0) % 3)}.wav`, n, at, 0.5);
        return;
      }
      case 'railTrail': {
        const from: [number, number, number] = [e['origin2[0]'] ?? at[0], e['origin2[1]'] ?? at[1], e['origin2[2]'] ?? at[2]];
        const c = e.clientNum;
        b.tracer(c !== undefined && c < 64 ? this.slotIds[c] : undefined, 'railgun', from, at);
        return;
      }
      case 'shotgun': {
        // origin2 is the aim (forward × 4096 from the muzzle); the pellets spread client-side: a line along the aim
        const c = e.otherEntityNum;
        const d = [e['origin2[0]'] ?? 0, e['origin2[1]'] ?? 0, e['origin2[2]'] ?? 0], l = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
        const r = 1000 / l;
        b.tracer(c !== undefined && c < 64 ? this.slotIds[c] : undefined, 'shotgun', at, [at[0] + d[0]! * r, at[1] + d[1]! * r, at[2] + d[2]! * r]);
        return;
      }
      default: {
        const snd = EVENT_SOUND[kind];
        if (snd) this.sound(snd, n, at);
      }
    }
  }

  private evMap: Map<number, EvKind> | null = null;
  private evKind(ev: number): EvKind | undefined {
    if (!this.evMap) {
      this.evMap = new Map();
      for (const [k, v] of Object.entries(this.game!.ev)) if (typeof v === 'number') this.evMap.set(v, k as EvKind);
    }
    return this.evMap.get(ev);
  }

  /** the player models of the slots: their own sounds */
  private readonly slotModel: string[] = [];

  /** a sound made by entity n ('*' sounds: the player model's own); "sound/" is left out of the name */
  private sound(file: string, n: number, at: [number, number, number] | undefined, volume?: number): void {
    const who = n < 64 ? this.slotIds[n] : undefined;
    let name = file.startsWith('*') ? `sound/player/${this.slotModel[n] ?? 'sarge'}/${file.slice(1)}` : file;
    name = name.toLowerCase().replace(/^sound\//, '');
    this.b.sound(name, at, who, volume);
  }

  private sample(s: Snapshot): void {
    const g = this.game;
    const b = this.b;
    const ps = s.ps;
    const psClient = ps.clientNum ?? this.clientNum;
    for (let slot = 0; slot < this.slotIds.length; slot++) {
      const id = this.slotIds[slot];
      if (id === undefined) continue;
      const st = b.state(id);
      let fl = slot === this.clientNum ? PF.Recorder : 0;
      const e = s.ents.get(slot);
      if (e && (e.eType ?? 0) === ET.PLAYER) {
        fl |= PF.Present;
        st.x = e['pos.trBase[0]'] ?? 0; st.y = e['pos.trBase[1]'] ?? 0; st.z = e['pos.trBase[2]'] ?? 0;
        st.yaw = e['apos.trBase[1]'] ?? 0; st.pitch = wrap180(e['apos.trBase[0]'] ?? 0);
        st.weapon = g?.weapons[e.weapon ?? 0] ?? '';
        if (!((e.eFlags ?? 0) & EF_DEAD)) fl |= PF.Alive;
        if (e.health !== undefined) st.hp = clamp(e.health); else st.hp = fl & PF.Alive ? 100 : 0;
        if (e.armor !== undefined) st.armor = clamp(e.armor);
      }
      if (slot === psClient && (ps.pm_type ?? 0) !== 2) {
        // the player the demo follows: exact position, view and stats
        fl |= PF.Present;
        st.x = ps['origin[0]'] ?? 0; st.y = ps['origin[1]'] ?? 0; st.z = ps['origin[2]'] ?? 0;
        st.yaw = ps['viewangles[1]'] ?? 0; st.pitch = wrap180(ps['viewangles[0]'] ?? 0);
        st.hp = clamp(ps['stats[0]'] ?? 0);
        st.armor = clamp(ps[`stats[${g?.statArmor ?? 3}]`] ?? 0);
        st.weapon = g?.weapons[ps.weapon ?? 0] ?? '';
        const dead = (ps.pm_type ?? 0) === 3 || (ps['stats[0]'] ?? 0) <= 0;
        fl = dead ? fl & ~PF.Alive : fl | PF.Alive;
      }
      st.team = b.players[id]!.team;
      st.flags = fl;
    }
  }

  private scores(): void {
    const g = this.game;
    if (!g) return;
    const s1 = Number(this.configStrings[g.cs.scores1] ?? NaN), s2 = Number(this.configStrings[g.cs.scores2] ?? NaN);
    if (g.teamGame(this.gametype)) {
      if (Number.isFinite(s1)) this.b.score(2, s1, 'Red');
      if (Number.isFinite(s2)) this.b.score(3, s2, 'Blue');
    }
  }
}

/** where an event happened: the entity's position, or the player state's origin */
function evPos(e: State): [number, number, number] {
  if (e['pos.trBase[0]'] !== undefined || e['pos.trBase[1]'] !== undefined) return [e['pos.trBase[0]'] ?? 0, e['pos.trBase[1]'] ?? 0, e['pos.trBase[2]'] ?? 0];
  return [e['origin[0]'] ?? 0, e['origin[1]'] ?? 0, e['origin[2]'] ?? 0];
}

/** BG_EvaluateTrajectory: the position of an entity at a server time (ms) */
export function trajectory(e: State, time: number): [number, number, number] {
  const base = [e['pos.trBase[0]'] ?? 0, e['pos.trBase[1]'] ?? 0, e['pos.trBase[2]'] ?? 0] as [number, number, number];
  const d = [e['pos.trDelta[0]'] ?? 0, e['pos.trDelta[1]'] ?? 0, e['pos.trDelta[2]'] ?? 0];
  const type = e['pos.trType'] ?? 0, t0 = e['pos.trTime'] ?? 0;
  let dt = (time - t0) / 1000;
  if (type === TR.LINEAR_STOP) { const dur = (e['pos.trDuration'] ?? 0) / 1000; if (dt > dur) dt = dur; }
  if (dt < 0) dt = 0;
  if (type === TR.LINEAR || type === TR.LINEAR_STOP) return [base[0] + d[0]! * dt, base[1] + d[1]! * dt, base[2] + d[2]! * dt];
  if (type === TR.GRAVITY) {
    const g = e['pos.gravity'] || 800;
    return [base[0] + d[0]! * dt, base[1] + d[1]! * dt, base[2] + d[2]! * dt - 0.5 * g * dt * dt];
  }
  return base;
}

const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;
const clamp = (v: number): number => Math.max(0, Math.min(255, v));

export function baseInfo(protocol = 0): DemoInfo {
  return {
    engine: 'idtech3', format: protocol ? `DM_${protocol}` : 'DM_68', game: protocol >= 73 ? 'quakelive' : 'quake3', gameDir: 'baseq3',
    map: '', server: '', client: '', demoProtocol: protocol, netProtocol: protocol, duration: 0, ticks: 0, frames: 0, tickRate: 0,
  };
}
