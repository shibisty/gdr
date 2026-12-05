// Engine-independent replay model: demo info, players, sampled player tracks, events and rounds.
// Engines fill it through ReplayBuilder; the viewer only reads Replay.

/** demo format families: Valve engines and id Tech (Quake 1, Quake 2, id Tech 3 = Quake 3 / Team Arena / Quake Live, id Tech 4 = Quake 4) */
export type EngineId = 'goldsrc' | 'source1' | 'source2' | 'quake' | 'quakeworld' | 'quake2' | 'idtech3' | 'idtech4';

export interface DemoInfo {
  engine: EngineId;
  /** file signature or format name: HLDEMO, HL2DEMO, PBDEMS2, DEM (Quake), DM2, DM_68… */
  format: string;
  /** game id: cs16, czero, hl1, css, csgo, cs2, tf2, hl2, portal, l4d, quake, quake2, quake3, quakelive, ... or the game folder */
  game: string;
  gameDir: string;
  map: string;
  server: string;
  /** recording client (or "SourceTV"/HLTV) */
  client: string;
  demoProtocol: number;
  netProtocol: number;
  build?: number;
  /** seconds */
  duration: number;
  ticks: number;
  frames: number;
  tickRate: number;
  /**
   * CRC of the map file the demo was played on, as the engine keeps it (CRC_MapFile: CRC32 of the BSP lumps without the
   * entity lump, without the final inversion). GoldSrc (demo header of non-HLTV demos) and Source 1. Compare with mapCrcMatches.
   */
  mapCrc?: number;
  /** GoldSrc: the map CRC from svc_serverinfo, scrambled with an unknown one-byte key (mapCrcMatches tries all 256) */
  mapCrcMunged?: number;
  /** MD5 of the map file (Source 1 legacy branches with network protocol > 17) */
  mapMd5?: string;
  hltv?: boolean;
  /** extra engine-specific fields shown in "details" */
  extra?: Record<string, string | number | boolean>;
}

export const Team = { None: 0, Spectator: 1, T: 2, CT: 3 } as const;
export type TeamId = 0 | 1 | 2 | 3;

export interface ReplayPlayer {
  id: number;
  name: string;
  steamId?: string;
  bot?: boolean;
  /** last known team */
  team: TeamId;
  /** final scoreboard values if the demo has them */
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
}

/** per-frame flags of a player track */
export const PF = { Present: 1, Alive: 2, Bomb: 4, Defuser: 8, Ducking: 16, Helmet: 32, Flashed: 64, Recorder: 128, Air: 256 } as const;

/** kinds in Replay.steps */
export const STEP = { Step: 0, Land: 1, Jump: 2 } as const;

export interface PlayerTrack {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  pitch: Float32Array;
  hp: Uint8Array;
  armor: Uint8Array;
  /** PF bits */
  flags: Uint16Array;
  team: Uint8Array;
  /** index into Replay.strings, 0 = none */
  weapon: Uint16Array;
  money: Int32Array;
}

export interface ReplayFrames {
  count: number;
  /** seconds from the demo start */
  time: Float32Array;
  tick: Int32Array;
}

export type Vec3 = [number, number, number];

interface EventBase { t: number; tick: number }
export type ReplayEvent =
  | (EventBase & { type: 'kill'; victim: number; killer?: number; assister?: number; weapon: string; headshot?: boolean; penetrated?: number; noscope?: boolean; smoke?: boolean; blind?: boolean; pos?: Vec3; killerPos?: Vec3 })
  | (EventBase & { type: 'round_start'; round: number })
  | (EventBase & { type: 'freeze_end'; round: number })
  | (EventBase & { type: 'round_end'; round: number; winner: TeamId; reason?: string; scoreT?: number; scoreCT?: number })
  | (EventBase & { type: 'bomb'; action: 'planted' | 'defused' | 'exploded' | 'dropped' | 'pickup' | 'begin_plant' | 'begin_defuse'; player?: number; site?: string; pos?: Vec3 })
  | (EventBase & { type: 'grenade'; kind: GrenadeKind; player?: number; pos: Vec3 })
  | (EventBase & { type: 'chat'; player?: number; text: string; team?: boolean })
  | (EventBase & { type: 'player'; action: 'connect' | 'disconnect' | 'team'; player: number; team?: TeamId; text?: string })
  | (EventBase & { type: 'hurt'; victim: number; attacker?: number; damage: number; weapon?: string })
  /** a shot or a knife swing (for sounds); not shown in event lists */
  | (EventBase & { type: 'shot'; player?: number; weapon: string; pos?: Vec3 })
  /** a player blinded by a flashbang: duration in seconds, alpha 0..255 when known */
  | (EventBase & { type: 'blind'; player: number; attacker?: number; duration: number; alpha?: number })
  /** an item, weapon or powerup picked up (Quake games) */
  | (EventBase & { type: 'pickup'; player?: number; item: string; pos?: Vec3 })
  /** capture-the-flag: a flag taken, dropped, returned or captured; `team` owns the flag */
  | (EventBase & { type: 'flag'; action: 'taken' | 'dropped' | 'returned' | 'captured'; team: TeamId; player?: number; pos?: Vec3 })
  | (EventBase & { type: 'text'; text: string })
  /**
   * a sound the game played (Quake games record them): `name` is the sample path without "sound/", e.g.
   * "weapons/rocket1i.wav"; `player` is the player that made it; not shown in event lists
   */
  | (EventBase & { type: 'sound'; name: string; pos?: Vec3; player?: number; volume?: number })
  /** a player went through a teleporter (a jump across the map between two moments while alive); not shown in event lists */
  | (EventBase & { type: 'teleport'; player: number; from: Vec3; to: Vec3 })
  /** the path of an instant-hit shot (a shotgun pellet, a lightning bolt, a rail); not shown in event lists */
  | (EventBase & { type: 'tracer'; player?: number; weapon: string; from: Vec3; to: Vec3 });

export type GrenadeKind = 'he' | 'flash' | 'smoke' | 'molotov' | 'decoy';

/** a thrown grenade: its flight path and lifetime */
export interface ReplayGrenade {
  kind: GrenadeKind;
  thrower?: number;
  /** thrown */
  t0: number;
  /** last movement (landed / detonated) */
  t1: number;
  /** the projectile entity disappeared (smokes stay until the cloud fades) */
  tEnd: number;
  /** points: t, x, y, z repeated */
  path: Float32Array;
  /** effect window (smoke cloud, fire) when the demo tells it apart from the projectile */
  effectStart?: number;
  effectEnd?: number;
}

/** a flying projectile of a weapon (a rocket, a grenade, a nail, a plasma ball): its path, from launch to impact */
export interface ReplayMissile {
  /** the weapon that fired it (rocket_launcher, grenade_launcher, nailgun, …) */
  weapon: string;
  owner?: number;
  t0: number;
  t1: number;
  /** points: t, x, y, z repeated */
  path: Float32Array;
}

/** a weapon lying on the ground from t0 to t1 */
export interface ReplayItem { name: string; t0: number; t1: number; pos: Vec3 }

/** the full set of carried items from t on; a grenade appears once per piece */
export interface InventoryChange { t: number; items: string[] }

export interface Round {
  num: number;
  start: number;
  freezeEnd?: number;
  end?: number;
  winner?: TeamId;
  reason?: string;
  scoreT: number;
  scoreCT: number;
}

export interface TeamInfo { name: string; score: number }

/** a team's score from time `t` on (games without rounds: Quake team modes) */
export interface ScoreChange { t: number; team: 2 | 3; score: number }
/** a player's frags (the scoreboard value: suicides and team kills take one off) from time `t` on */
export interface FragChange { t: number; player: number; frags: number }

/** a team (clan) name taking a side from time `t`: at half time the names swap sides */
export interface TeamNameChange { t: number; team: 2 | 3; name: string }

export interface Replay {
  info: DemoInfo;
  players: ReplayPlayer[];
  frames: ReplayFrames;
  /** index = player id */
  tracks: PlayerTrack[];
  events: ReplayEvent[];
  rounds: Round[];
  /** the names and scores at the end of the demo; at a moment use teamNameAt (names swap sides at half time) */
  teams: Record<2 | 3, TeamInfo>;
  /** when each side got its team name, in time order */
  teamNames: TeamNameChange[];
  /** team score changes in time order (round games also have them in `rounds`) */
  scores: ScoreChange[];
  /** scoreboard frags of players in time order, when the demo has a scoreboard (Quake games) */
  frags: FragChange[];
  /** bounds of alive player positions */
  bounds: { min: Vec3; max: Vec3 };
  /** interned strings (weapons); index 0 is '' */
  strings: string[];
  /** thrown grenades with paths (empty when the engine layer does not track projectiles) */
  grenades: ReplayGrenade[];
  /** weapon projectiles with paths (Quake games; empty when the engine does not track them) */
  missiles: ReplayMissile[];
  /** weapons on the ground */
  items: ReplayItem[];
  /** index = player id: inventory changes in time order (empty when the demo has no inventory data) */
  inventory: InventoryChange[][];
  /** movement sounds synthesized from the tracks: triples (t, player, STEP kind) in time order */
  steps: Float32Array;
  /** non-fatal problems: unknown messages, broken tail */
  warnings: string[];
}

export interface PlayerState {
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  hp: number; armor: number;
  flags: number;
  team: TeamId;
  weapon: string;
  money: number;
}

/** view pitch in -180..180 (positive = down): Source engines send 0..360, so looking up 10° comes as 350° */
const normPitch = (p: number): number => (p > 180 ? p - 360 : p < -180 ? p + 360 : p);
const newState = (): PlayerState => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hp: 0, armor: 0, flags: 0, team: 0, weapon: '', money: 0 });

class Grow<T extends Float32Array | Int32Array | Uint8Array | Uint16Array> {
  arr: T;
  constructor(private readonly make: (n: number) => T, cap = 1024) { this.arr = make(cap); }
  set(i: number, v: number): void {
    if (i >= this.arr.length) {
      const n = this.make(Math.max(i + 1, this.arr.length * 2));
      n.set(this.arr);
      this.arr = n;
    }
    this.arr[i] = v;
  }
  final(n: number): T { return this.arr.slice(0, n) as T; }
}

class TrackBuilder {
  x = new Grow((n) => new Float32Array(n)); y = new Grow((n) => new Float32Array(n)); z = new Grow((n) => new Float32Array(n));
  yaw = new Grow((n) => new Float32Array(n)); pitch = new Grow((n) => new Float32Array(n));
  hp = new Grow((n) => new Uint8Array(n)); armor = new Grow((n) => new Uint8Array(n));
  flags = new Grow((n) => new Uint16Array(n)); team = new Grow((n) => new Uint8Array(n));
  weapon = new Grow((n) => new Uint16Array(n)); money = new Grow((n) => new Int32Array(n));
  final(n: number): PlayerTrack {
    return {
      x: this.x.final(n), y: this.y.final(n), z: this.z.final(n), yaw: this.yaw.final(n), pitch: this.pitch.final(n),
      hp: this.hp.final(n), armor: this.armor.final(n), flags: this.flags.final(n), team: this.team.final(n),
      weapon: this.weapon.final(n), money: this.money.final(n),
    };
  }
}

export interface BuilderOptions {
  /** samples per second of player tracks (default 8) */
  sampleRate?: number;
}

/** Collects engine output. Engines call `time()` as the demo clock advances, update `state(id)` and add events. */
export class ReplayBuilder {
  readonly info: DemoInfo;
  readonly players: ReplayPlayer[] = [];
  readonly states: PlayerState[] = [];
  readonly events: ReplayEvent[] = [];
  readonly rounds: Round[] = [];
  readonly teams: Record<2 | 3, TeamInfo> = { 2: { name: '', score: 0 }, 3: { name: '', score: 0 } };
  readonly warnings: string[] = [];
  private readonly keys = new Map<string, number>();
  private readonly tracks: TrackBuilder[] = [];
  private readonly strings: string[] = [''];
  private readonly stringIdx = new Map<string, number>([['', 0]]);
  private readonly frameTime = new Grow((n) => new Float32Array(n));
  private readonly frameTick = new Grow((n) => new Int32Array(n));
  private frameCount = 0;
  private readonly step: number;
  private next = 0;
  private readonly min: [number, number, number] = [Infinity, Infinity, Infinity];
  private readonly max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  private warnCount = new Map<string, number>();
  private readonly grenades: ReplayGrenade[] = [];
  private readonly openGrenades = new Map<string, { g: ReplayGrenade; pts: number[]; lx: number; ly: number; lz: number; lt: number }>();
  private readonly missiles: ReplayMissile[] = [];
  private readonly openMissiles = new Map<string, { m: ReplayMissile; pts: number[]; lt: number }>();
  private readonly items: ReplayItem[] = [];
  private readonly openItems = new Map<string, ReplayItem>();
  private readonly inv: InventoryChange[][] = [];
  private readonly invKey: string[] = [];
  t = 0;
  tick = 0;
  round = 0;
  /**
   * emit `teleport` events from the movement (Quake games: teleporters are part of the play); off for games that move
   * live players at round restarts
   */
  detectTeleports = false;

  constructor(info: DemoInfo, opts: BuilderOptions = {}) {
    this.info = info;
    this.step = 1 / Math.max(0.5, Math.min(64, opts.sampleRate ?? 8));
  }

  /** player id by a stable engine key (slot, userid, steamid); creates the player on first use */
  player(key: string, init: Partial<ReplayPlayer> = {}): number {
    let id = this.keys.get(key);
    if (id !== undefined) {
      const p = this.players[id]!;
      if (init.name) p.name = init.name;
      if (init.steamId) p.steamId = init.steamId;
      if (init.bot !== undefined) p.bot = init.bot;
      return id;
    }
    id = this.players.length;
    this.keys.set(key, id);
    this.players.push({ id, name: init.name ?? `#${id}`, steamId: init.steamId, bot: init.bot, team: init.team ?? 0, kills: 0, deaths: 0, assists: 0, headshots: 0 });
    this.states.push(newState());
    this.tracks.push(new TrackBuilder());
    return id;
  }

  findPlayer(key: string): number | undefined { return this.keys.get(key); }

  /** additional key for the same player (e.g. steamid after a slot) */
  alias(key: string, id: number): void { this.keys.set(key, id); }

  state(id: number): PlayerState { return this.states[id]!; }

  warn(msg: string): void {
    const n = (this.warnCount.get(msg) ?? 0) + 1;
    this.warnCount.set(msg, n);
    if (n === 1 && this.warnings.length < 100) this.warnings.push(msg);
  }

  str(s: string): number {
    let i = this.stringIdx.get(s);
    if (i === undefined) {
      i = this.strings.length;
      this.strings.push(s);
      this.stringIdx.set(s, i);
    }
    return i;
  }

  /** a sample point is passed when the clock reaches t: engines do heavier work (inventory, items) only then */
  due(t: number): boolean { return t >= this.next; }

  /** position of a flying (or landed) grenade; `key` identifies the projectile entity */
  projectile(key: string, kind: GrenadeKind, thrower: number | undefined, x: number, y: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0 && z === 0)) return;
    let o = this.openGrenades.get(key);
    if (!o) {
      const g: ReplayGrenade = { kind, thrower, t0: this.t, t1: this.t, tEnd: this.t, path: new Float32Array(0) };
      o = { g, pts: [this.t, x, y, z], lx: x, ly: y, lz: z, lt: this.t };
      this.openGrenades.set(key, o);
      this.grenades.push(g);
      return;
    }
    const g = o.g;
    g.tEnd = this.t;
    if (thrower !== undefined && g.thrower === undefined) g.thrower = thrower;
    const d = Math.abs(x - o.lx) + Math.abs(y - o.ly) + Math.abs(z - o.lz);
    if (d < 0.5) return;
    g.t1 = this.t;
    // keep at most ~64 points per second
    if (this.t - o.lt < 1 / 64 && o.pts.length > 4) { const n = o.pts.length; o.pts[n - 4] = this.t; o.pts[n - 3] = x; o.pts[n - 2] = y; o.pts[n - 1] = z; }
    else { o.pts.push(this.t, x, y, z); o.lt = this.t; }
    o.lx = x; o.ly = y; o.lz = z;
  }

  /** the projectile entity is gone */
  projectileGone(key: string): void {
    const o = this.openGrenades.get(key);
    if (!o) return;
    o.g.tEnd = this.t;
    o.g.path = Float32Array.from(o.pts);
    this.openGrenades.delete(key);
  }

  /**
   * position of a flying weapon projectile; `key` identifies the entity. Without an owner the nearest live player at the
   * launch point (within 96 units) is taken.
   */
  missile(key: string, weapon: string, owner: number | undefined, x: number, y: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    let o = this.openMissiles.get(key);
    if (o && o.m.weapon !== weapon) { this.missileGone(key); o = undefined; }
    if (!o) {
      const m: ReplayMissile = { weapon, owner: owner ?? this.nearestPlayer(x, y, z, 96), t0: this.t, t1: this.t, path: new Float32Array(0) };
      o = { m, pts: [this.t, x, y, z], lt: this.t };
      this.openMissiles.set(key, o);
      this.missiles.push(m);
      return;
    }
    const n = o.pts.length;
    if (o.pts[n - 3] === x && o.pts[n - 2] === y && o.pts[n - 1] === z) return;
    o.m.t1 = this.t;
    if (this.t - o.lt < 1 / 32 && n > 4) { o.pts[n - 4] = this.t; o.pts[n - 3] = x; o.pts[n - 2] = y; o.pts[n - 1] = z; }
    else { o.pts.push(this.t, x, y, z); o.lt = this.t; }
  }

  /** the projectile hit something (its entity is gone) */
  missileGone(key: string): void {
    const o = this.openMissiles.get(key);
    if (!o) return;
    o.m.path = Float32Array.from(o.pts);
    this.openMissiles.delete(key);
  }

  /** keys of the projectiles in flight (engines close the ones missing from a full entity update) */
  missileKeys(): string[] { return [...this.openMissiles.keys()]; }

  /** the live player nearest to a point, within `max` units */
  nearestPlayer(x: number, y: number, z: number, max: number): number | undefined {
    let best: number | undefined, bd = max * max;
    for (let i = 0; i < this.states.length; i++) {
      const s = this.states[i]!;
      if ((s.flags & (PF.Present | PF.Alive)) !== (PF.Present | PF.Alive)) continue;
      const d = (s.x - x) ** 2 + (s.y - y) ** 2 + (s.z + 22 - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** a sound the game played (see the `sound` event) */
  sound(name: string, pos: Vec3 | undefined, player?: number, volume?: number): void {
    const e: ReplayEvent = { type: 'sound', t: this.t, tick: this.tick, name };
    if (pos) e.pos = pos;
    if (player !== undefined) e.player = player;
    if (volume !== undefined && volume !== 1) e.volume = volume;
    this.events.push(e);
  }

  /** the path of an instant-hit shot */
  tracer(player: number | undefined, weapon: string, from: Vec3, to: Vec3): void {
    this.events.push({ type: 'tracer', t: this.t, tick: this.tick, player, weapon, from, to });
  }

  /** the effect of a grenade (a smoke cloud entity) ended: attach its window to the nearest grenade of the kind that landed there */
  grenadeEffect(kind: GrenadeKind, x: number, y: number, start: number, end: number): void {
    let best: ReplayGrenade | undefined, bd = 300;
    for (let i = this.grenades.length - 1; i >= 0 && i >= this.grenades.length - 200; i--) {
      const g = this.grenades[i]!;
      if (g.kind !== kind || g.effectEnd !== undefined || Math.abs(g.t1 - start) > 4) continue;
      const o = this.openGrenades.get([...this.openGrenades.entries()].find(([, v]) => v.g === g)?.[0] ?? '');
      const lx = o ? o.lx : g.path[g.path.length - 3]!, ly = o ? o.ly : g.path[g.path.length - 2]!;
      const d = Math.hypot(lx - x, ly - y);
      if (d < bd) { bd = d; best = g; }
    }
    if (best) { best.effectStart = start; best.effectEnd = end; }
  }

  /** a weapon lies on the ground (called repeatedly; a moved item starts a new record after it settled) */
  groundItem(key: string, name: string, x: number, y: number, z: number): void {
    if (!name || !Number.isFinite(x) || (x === 0 && y === 0 && z === 0)) return;
    const it = this.openItems.get(key);
    if (it && it.name === name) {
      const d = Math.abs(x - it.pos[0]) + Math.abs(y - it.pos[1]) + Math.abs(z - it.pos[2]);
      if (d < 8) return;
      // still falling or sliding right after the drop: move the record
      if (this.t - it.t0 < 3) { it.pos = [x, y, z]; return; }
      it.t1 = this.t;
    } else if (it) it.t1 = this.t;
    const n: ReplayItem = { name, t0: this.t, t1: Infinity, pos: [x, y, z] };
    this.items.push(n);
    this.openItems.set(key, n);
  }

  /** the item was picked up or removed */
  groundItemGone(key: string): void {
    const it = this.openItems.get(key);
    if (!it) return;
    it.t1 = this.t;
    this.openItems.delete(key);
  }

  /** thrower of the grenade of this kind that moved or ended most recently, within `within` seconds */
  recentThrower(kind: GrenadeKind, within = 1.5): number | undefined {
    let best: ReplayGrenade | undefined, bt = -Infinity;
    for (const o of this.openGrenades.values()) if (o.g.kind === kind && o.lt > bt) { bt = o.lt; best = o.g; }
    for (let i = this.grenades.length - 1; i >= 0 && i >= this.grenades.length - 20; i--) {
      const g = this.grenades[i]!;
      if (g.kind === kind && g.t1 > bt) { bt = g.t1; best = g; }
    }
    return best && this.t - bt <= within ? best.thrower : undefined;
  }

  /** keys of items currently on the ground (to find the ones that disappeared) */
  groundKeys(): IterableIterator<string> { return this.openItems.keys(); }

  /** the full inventory of a player; recorded only when it changes */
  inventory(id: number, items: string[]): void {
    const sorted = items.slice().sort();
    const k = sorted.join(',');
    if (this.invKey[id] === k) return;
    this.invKey[id] = k;
    (this.inv[id] ??= []).push({ t: this.t, items: sorted });
  }

  /** advance the demo clock; takes samples of all players when a sample point is passed */
  time(t: number, tick: number): void {
    if (!(t >= this.t)) { this.tick = tick; return; } // time never goes back in the replay
    if (t > this.t) this.moves(t);
    this.t = t;
    this.tick = tick;
    while (t >= this.next) {
      this.sample();
      this.next += this.step;
      if (t - this.next > 60) this.next = t; // long pause or jump: do not emit thousands of identical frames
    }
  }

  private mv: { x: number; y: number; z: number; t: number; acc: number; air: number; zAir: number; jumped: boolean; moved: number }[] = [];
  private stepLog = new Grow((n) => new Float32Array(n), 4096);
  private stepN = 0;
  private stepAdd(t: number, id: number, kind: number): void {
    this.stepLog.set(this.stepN++, t); this.stepLog.set(this.stepN++, id); this.stepLog.set(this.stepN++, kind);
  }

  /** footsteps, jumps and landings from the movement of players (engines do not record them as events) */
  private moves(t: number): void {
    for (let i = 0; i < this.states.length; i++) {
      const s = this.states[i]!;
      let m = this.mv[i];
      const alive = (s.flags & (PF.Present | PF.Alive)) === (PF.Present | PF.Alive);
      if (!m || !alive) { this.mv[i] = { x: s.x, y: s.y, z: s.z, t, acc: 0, air: -1, zAir: s.z, jumped: false, moved: -1 }; continue; }
      const dx = s.x - m.x, dy = s.y - m.y, d = Math.hypot(dx, dy), dt = t - m.t;
      // a teleport: alive on both sides, moving the moment before, and far faster than anyone runs or flies (rocket jumps
      // reach ~1500 u/s); a player out of sight for a while (not updated) is not one
      const d3 = Math.hypot(dx, dy, s.z - m.z);
      if (this.detectTeleports && d3 > 160 && m.moved >= 0 && t - m.moved < 0.2 && d3 / Math.max(t - m.moved, 1 / 77) > 4000) {
        this.events.push({ type: 'teleport', t: this.t, tick: this.tick, player: i, from: [m.x, m.y, m.z], to: [s.x, s.y, s.z] });
      }
      if (d3 > 0) m.moved = t;
      const inAir = (s.flags & PF.Air) !== 0;
      if (d === 0 && s.z === m.z && inAir === m.air >= 0) { if (dt > 0.5) m.t = t; continue; }
      if (inAir && m.air < 0) {
        m.air = t; m.zAir = s.z; m.jumped = false;
      } else if (inAir && !m.jumped && t - m.air < 0.4 && s.z > m.zAir + 6) {
        // going up after the take-off: a jump, not a fall from a ledge
        m.jumped = true;
        this.stepAdd(m.air, i, STEP.Jump);
      } else if (!inAir && m.air >= 0) {
        if (t - m.air > 0.3) this.stepAdd(t, i, STEP.Land);
        m.air = -1; m.acc = 0;
      }
      if (d > 300 || dt > 1) { m.acc = 0; } // teleport, respawn or gap in the data
      else if (!inAir && !(s.flags & PF.Ducking) && dt > 0) {
        // walking with shift and crouching are silent; running steps are about 80 units apart
        if (d / dt >= 140) { m.acc += d; if (m.acc >= 80) { m.acc -= 80; if (m.acc > 80) m.acc = 0; this.stepAdd(t, i, STEP.Step); } } else m.acc = 0;
      }
      m.x = s.x; m.y = s.y; m.z = s.z; m.t = t;
    }
  }

  private sample(): void {
    const f = this.frameCount++;
    this.frameTime.set(f, this.t);
    this.frameTick.set(f, this.tick);
    for (let i = 0; i < this.states.length; i++) {
      const s = this.states[i]!, tr = this.tracks[i]!;
      tr.x.set(f, s.x); tr.y.set(f, s.y); tr.z.set(f, s.z);
      tr.yaw.set(f, s.yaw); tr.pitch.set(f, normPitch(s.pitch));
      tr.hp.set(f, Math.max(0, Math.min(255, s.hp)));
      tr.armor.set(f, Math.max(0, Math.min(255, s.armor)));
      tr.flags.set(f, s.flags);
      tr.team.set(f, s.team);
      tr.weapon.set(f, s.weapon ? this.str(s.weapon) : 0);
      tr.money.set(f, s.money);
      if ((s.flags & (PF.Present | PF.Alive)) === (PF.Present | PF.Alive) && (s.x !== 0 || s.y !== 0)) {
        if (s.x < this.min[0]) this.min[0] = s.x; if (s.x > this.max[0]) this.max[0] = s.x;
        if (s.y < this.min[1]) this.min[1] = s.y; if (s.y > this.max[1]) this.max[1] = s.y;
        if (s.z < this.min[2]) this.min[2] = s.z; if (s.z > this.max[2]) this.max[2] = s.z;
      }
    }
  }

  pos(id: number | undefined): [number, number, number] | undefined {
    if (id === undefined) return undefined;
    const s = this.states[id];
    return s && s.flags & PF.Present ? [s.x, s.y, s.z] : undefined;
  }

  event(e: ReplayEvent): void { this.events.push(e); }

  kill(victim: number, killer: number | undefined, weapon: string, extra: Partial<Extract<ReplayEvent, { type: 'kill' }>> = {}): void {
    this.event({ type: 'kill', t: this.t, tick: this.tick, victim, killer, weapon, pos: this.pos(victim), killerPos: killer !== victim ? this.pos(killer) : undefined, ...extra });
    const v = this.players[victim];
    if (v) v.deaths++;
    if (killer !== undefined && killer !== victim) {
      const k = this.players[killer];
      if (k) {
        // team kill counts as minus one, like the scoreboard
        const tk = k.team !== 0 && k.team === v?.team;
        k.kills += tk ? -1 : 1;
        if (extra.headshot && !tk) k.headshots++;
      }
    }
    if (extra.assister !== undefined) {
      const a = this.players[extra.assister];
      if (a) a.assists++;
    }
    const s = this.states[victim];
    if (s) { s.flags &= ~PF.Alive; s.hp = 0; }
  }

  roundStart(): void {
    const last = this.rounds[this.rounds.length - 1];
    // two starts without an end (warmup restarts, HLTV delay): the previous round is replaced
    if (last && last.end === undefined && this.t - last.start < 5) {
      last.start = this.t;
      this.event({ type: 'round_start', t: this.t, tick: this.tick, round: last.num });
      return;
    }
    const num = this.rounds.length + 1;
    this.round = num;
    this.rounds.push({ num, start: this.t, scoreT: this.teams[2].score, scoreCT: this.teams[3].score });
    this.event({ type: 'round_start', t: this.t, tick: this.tick, round: num });
  }

  freezeEnd(): void {
    const r = this.rounds[this.rounds.length - 1];
    if (r && r.freezeEnd === undefined && r.end === undefined) r.freezeEnd = this.t;
    if (r) this.event({ type: 'freeze_end', t: this.t, tick: this.tick, round: r.num });
  }

  roundEnd(winner: TeamId, reason?: string): void {
    let r = this.rounds[this.rounds.length - 1];
    if (!r || r.end !== undefined) {
      // demo started in the middle of a round
      if (r && this.t - r.end! < 3) return; // duplicate end message
      r = { num: this.rounds.length + 1, start: r?.end ?? 0, scoreT: this.teams[2].score, scoreCT: this.teams[3].score };
      this.rounds.push(r);
    }
    r.end = this.t;
    r.winner = winner;
    r.reason = reason;
    this.event({ type: 'round_end', t: this.t, tick: this.tick, round: r.num, winner, reason });
  }

  private readonly scoreLog: ScoreChange[] = [];
  private readonly fragLog: FragChange[] = [];
  private readonly fragNow: number[] = [];

  /** a player's scoreboard frags changed */
  frags(id: number | undefined, frags: number): void {
    if (id === undefined || this.fragNow[id] === frags) return;
    this.fragNow[id] = frags;
    this.fragLog.push({ t: this.t, player: id, frags });
  }

  /** team score update (the score after a round is taken at the round end, see finish) */
  score(team: 2 | 3, score: number, name?: string): void {
    if (name) this.teamName(team, name);
    if (this.teams[team].score === score && this.scoreLog.length) return;
    this.teams[team].score = score;
    this.scoreLog.push({ t: this.t, team, score });
  }

  private readonly nameLog: TeamNameChange[] = [];

  /** the team (clan) name of a side from now on; changes are kept with their time (sides swap at half time) */
  teamName(team: 2 | 3, name: string): void {
    if (!name || this.teams[team].name === name) return;
    this.teams[team].name = name;
    this.nameLog.push({ t: this.t, team, name });
  }

  /** drop rounds that were restarted before they ended, renumber, put scores into rounds */
  private finishRounds(): void {
    const keep = this.rounds.filter((r, i) => r.end !== undefined || i === this.rounds.length - 1);
    const renum = new Map<number, number>();
    keep.forEach((r, i) => { renum.set(r.num, i + 1); r.num = i + 1; });
    this.rounds.length = 0;
    this.rounds.push(...keep);
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i]!;
      if (e.type === 'round_start' || e.type === 'round_end' || e.type === 'freeze_end') {
        const n = renum.get(e.round);
        if (n === undefined) this.events.splice(i, 1); else e.round = n;
      }
    }
    // score after each round: the latest update up to a second after the next round starts (GoldSrc sends TeamScore at the new round)
    let li = 0;
    const cur: Record<2 | 3, number> = { 2: 0, 3: 0 };
    for (let i = 0; i < this.rounds.length; i++) {
      const r = this.rounds[i]!;
      const next = this.rounds[i + 1]?.start ?? Infinity;
      const lim = r.end !== undefined ? (Number.isFinite(next) ? next + 1 : r.end + 10) : next - 0.01;
      while (li < this.scoreLog.length && this.scoreLog[li]!.t <= lim) { const x = this.scoreLog[li++]!; cur[x.team] = x.score; }
      r.scoreT = cur[2];
      r.scoreCT = cur[3];
    }
    for (const e of this.events) {
      if (e.type !== 'round_end') continue;
      const r = this.rounds[e.round - 1];
      if (r) { e.scoreT = r.scoreT; e.scoreCT = r.scoreCT; }
    }
  }

  /**
   * teleports: several players moved at once are a match start or a reset, not teleporters; missiles without an owner
   * get the player whose shot of the same weapon fired them
   */
  private finishTeleports(): void {
    const ev = this.events, drop = new Set<ReplayEvent>();
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i]!;
      if (e.type !== 'teleport') continue;
      const who = new Set<number>();
      const group: ReplayEvent[] = [];
      for (let j = i; j < ev.length && ev[j]!.t - e.t < 0.25; j++) { const f = ev[j]!; if (f.type === 'teleport') { who.add(f.player); group.push(f); } }
      if (who.size >= 3) for (const g of group) drop.add(g);
    }
    if (drop.size) { const kept = ev.filter((e) => !drop.has(e)); ev.length = 0; ev.push(...kept); }
    const shots = ev.filter((e): e is Extract<ReplayEvent, { type: 'shot' }> => e.type === 'shot' && !!e.pos && e.player !== undefined);
    if (!shots.length) return;
    const fam = (w: string): string => (w.includes('nail') ? 'nail' : w);
    let k = 0;
    for (const m of [...this.missiles].sort((a, b) => a.t0 - b.t0)) {
      if (m.owner !== undefined || m.path.length < 4) continue;
      while (k < shots.length && shots[k]!.t < m.t0 - 0.2) k++;
      const x = m.path[1]!, y = m.path[2]!;
      let best: number | undefined, bd = 400;
      for (let j = k; j < shots.length && shots[j]!.t <= m.t0 + 0.05; j++) {
        const sh = shots[j]!;
        if (fam(sh.weapon) !== fam(m.weapon)) continue;
        const d = Math.hypot(sh.pos![0] - x, sh.pos![1] - y);
        if (d < bd) { bd = d; best = sh.player; }
      }
      if (best !== undefined) m.owner = best;
    }
  }

  finish(duration?: number): Replay {
    this.sample(); // last state
    const n = this.frameCount;
    for (const p of this.players) p.team = this.states[p.id]!.team || p.team;
    if (duration !== undefined && duration > 0 && !(this.info.duration > 0)) this.info.duration = duration;
    if (!(this.info.duration > 0)) this.info.duration = this.t;
    for (const k of [...this.openMissiles.keys()]) this.missileGone(k);
    this.events.sort((a, b) => a.t - b.t);
    this.finishTeleports();
    this.finishRounds();
    for (const k of [...this.openGrenades.keys()]) this.projectileGone(k);
    for (const it of this.openItems.values()) it.t1 = this.t;
    this.openItems.clear();
    // drop "grenades" that never moved (bugged entities) and very short items (pass-through drops)
    const grenades = this.grenades.filter((g) => g.path.length >= 8);
    const items = this.items.filter((it) => it.t1 - it.t0 >= 1);
    const inventory: InventoryChange[][] = this.players.map((p) => this.inv[p.id] ?? []);
    const bounds = Number.isFinite(this.min[0])
      ? { min: [...this.min] as Vec3, max: [...this.max] as Vec3 }
      : { min: [-2048, -2048, -512] as Vec3, max: [2048, 2048, 512] as Vec3 };
    return {
      info: this.info,
      players: this.players,
      frames: { count: n, time: this.frameTime.final(n), tick: this.frameTick.final(n) },
      tracks: this.tracks.map((t) => t.final(n)),
      events: this.events,
      rounds: this.rounds,
      teams: this.teams,
      teamNames: this.nameLog,
      scores: this.scoreLog,
      frags: this.fragLog,
      bounds,
      strings: this.strings,
      grenades,
      missiles: this.missiles.filter((m) => m.path.length >= 8),
      items,
      inventory,
      steps: sortTriples(this.stepLog.final(this.stepN)),
      warnings: this.warnings,
    };
  }
}

function sortTriples(a: Float32Array): Float32Array {
  const n = a.length / 3, idx = Array.from({ length: n }, (_, i) => i).sort((x, y) => a[x * 3]! - a[y * 3]!);
  const o = new Float32Array(a.length);
  idx.forEach((k, i) => { o[i * 3] = a[k * 3]!; o[i * 3 + 1] = a[k * 3 + 1]!; o[i * 3 + 2] = a[k * 3 + 2]!; });
  return o;
}

/** first index (in triples) of Replay.steps with time >= t */
export function stepIndex(steps: Float32Array, t: number): number {
  let lo = 0, hi = steps.length / 3;
  while (lo < hi) { const m = (lo + hi) >> 1; if (steps[m * 3]! < t) lo = m + 1; else hi = m; }
  return lo;
}

/** inventory of a player at time t (null when the demo has no inventory data for the player) */
export function inventoryAt(rep: Replay, id: number, t: number): string[] | null {
  const list = rep.inventory?.[id];
  if (!list || !list.length) return null;
  let lo = 0, hi = list.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m]!.t <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r < 0 ? [] : list[r]!.items;
}

/** position of a grenade (or a missile: same path layout) at time t on its path (null outside the flight) */
export function grenadeAt(g: Pick<ReplayGrenade, 'path'>, t: number): Vec3 | null {
  const p = g.path, n = p.length / 4;
  if (!n || t < p[0]!) return null;
  if (t >= p[(n - 1) * 4]!) return [p[(n - 1) * 4 + 1]!, p[(n - 1) * 4 + 2]!, p[(n - 1) * 4 + 3]!];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m * 4]! <= t) lo = m; else hi = m; }
  const ta = p[lo * 4]!, tb = p[hi * 4]!, k = tb > ta ? (t - ta) / (tb - ta) : 0;
  return [p[lo * 4 + 1]! + (p[hi * 4 + 1]! - p[lo * 4 + 1]!) * k, p[lo * 4 + 2]! + (p[hi * 4 + 2]! - p[lo * 4 + 2]!) * k, p[lo * 4 + 3]! + (p[hi * 4 + 3]! - p[lo * 4 + 3]!) * k];
}

/** index of the last frame with time <= t (binary search), -1 before the first frame */
/** the team name of a side at time t (the first name it ever had before that; '' without names) */
export function teamNameAt(rep: Pick<Replay, 'teams' | 'teamNames'>, team: 2 | 3, t: number): string {
  const log = rep.teamNames;
  if (!log?.length) return rep.teams[team].name;
  let name = '';
  for (const c of log) {
    if (c.team !== team) continue;
    if (c.t > t && name) break;
    name = c.name;
  }
  return name;
}

export function frameAt(frames: ReplayFrames, t: number): number {
  let lo = 0, hi = frames.count - 1, r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (frames.time[m]! <= t) { r = m; lo = m + 1; } else hi = m - 1;
  }
  return r;
}

/** angle interpolation along the shortest arc, degrees */
export function lerpAngle(a: number, b: number, k: number): number {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return a + d * k;
}
