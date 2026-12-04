// id Tech 3 demos (.dm_66/67/68 Quake III Arena and Team Arena, .dm_73/90/91 Quake Live).
// A demo is blocks of i32 server message sequence, i32 length (-1 ends), and a Huffman-coded server message:
// i32 reliable acknowledge, then svc_* commands. svc_gamestate carries the configstrings and entity baselines,
// svc_snapshot a playerState delta and the entities delta from an older snapshot. Game modules (`@gdrjs/quake3`,
// `@gdrjs/quakelive`) give the meaning of the numbers: events, means of death, weapons, configstring slots.

import { DemoError, PF, ReplayBuilder, Ticker, type DemoInfo, type ParseOptions, type Replay, type TeamId } from '@gdrjs/core';
import { fieldsFor, type NetField } from './fields';
import { Q3Msg } from './msg';

export const SVC: Readonly<Record<'bad' | 'nop' | 'gamestate' | 'configstring' | 'baseline' | 'serverCommand' | 'download' | 'snapshot' | 'EOF' | 'extension' | 'voip', number>> = { bad: 0, nop: 1, gamestate: 2, configstring: 3, baseline: 4, serverCommand: 5, download: 6, snapshot: 7, EOF: 8, extension: 9, voip: 10 };
const GENTITYNUM_BITS = 10;
const MAX_GENTITIES = 1 << GENTITYNUM_BITS;
const ENTITYNUM_WORLD = MAX_GENTITIES - 2;
const PACKET_BACKUP = 32;
const FLOAT_INT_BITS = 13, FLOAT_INT_BIAS = 1 << (FLOAT_INT_BITS - 1);
/** entity types shared by all id Tech 3 games */
export const ET: Readonly<Record<'GENERAL' | 'PLAYER' | 'ITEM' | 'MISSILE' | 'EVENTS', number>> = { GENERAL: 0, PLAYER: 1, ITEM: 2, MISSILE: 3, EVENTS: 13 };
const EF_DEAD = 1;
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
  /** event numbers (entity_event_t) */
  ev: { obituary: number; fireWeapon: number; itemPickup?: number };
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
    if (ev === g.ev.fireWeapon && n < 64) {
      const id = this.slotIds[n];
      if (id !== undefined) b.event({ type: 'shot', t: b.t, tick: b.tick, player: id, weapon: g.weapons[e.weapon ?? 0] ?? '', pos: b.pos(id) });
    }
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

const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;
const clamp = (v: number): number => Math.max(0, Math.min(255, v));

export function baseInfo(protocol = 0): DemoInfo {
  return {
    engine: 'idtech3', format: protocol ? `DM_${protocol}` : 'DM_68', game: protocol >= 73 ? 'quakelive' : 'quake3', gameDir: 'baseq3',
    map: '', server: '', client: '', demoProtocol: protocol, netProtocol: protocol, duration: 0, ticks: 0, frames: 0, tickRate: 0,
  };
}
