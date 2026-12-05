// Quake II demos (.dm2): protocol 26 (v3.0–3.05) and 34 (3.14 and later, the mission packs, most ports).
// A .dm2 is blocks of i32 length + server messages; length -1 ends the file. The server sends a frame every 100 ms:
// svc_frame, then svc_playerinfo (the recording player, delta from an older frame) and svc_packetentities
// (entities delta from the same older frame, or from the baselines).

import { ByteReader, DemoError, PF, ReplayBuilder, Ticker, inflateSync, readObituary, type DemoInfo, type ParseOptions, type Replay, type TeamId } from '@gdrjs/core';
import { QUAKE2_OBITUARIES } from './obituary';

export const SVC: Readonly<Record<string, number>> = {
  bad: 0, muzzleflash: 1, muzzleflash2: 2, temp_entity: 3, layout: 4, inventory: 5, nop: 6, disconnect: 7, reconnect: 8,
  sound: 9, print: 10, stufftext: 11, serverdata: 12, configstring: 13, spawnbaseline: 14, centerprint: 15, download: 16,
  playerinfo: 17, packetentities: 18, deltapacketentities: 19, frame: 20,
};

/** configstring indices */
export const CS: Readonly<Record<'NAME' | 'CDTRACK' | 'MAXCLIENTS' | 'MAPCHECKSUM' | 'MODELS' | 'SOUNDS' | 'IMAGES' | 'LIGHTS' | 'ITEMS' | 'PLAYERSKINS' | 'GENERAL', number>> = { NAME: 0, CDTRACK: 1, MAXCLIENTS: 30, MAPCHECKSUM: 31, MODELS: 32, SOUNDS: 288, IMAGES: 544, LIGHTS: 800, ITEMS: 1056, PLAYERSKINS: 1312, GENERAL: 1568 };

/** configstring slots of the 2023 re-release (KEX): more models, sounds and images, shadow lights */
const CS_KEX = { NAME: 0, CDTRACK: 1, MAXCLIENTS: 60, MAPCHECKSUM: 61, MODELS: 62, SOUNDS: 8254, IMAGES: 10302, LIGHTS: 10814, ITEMS: 11326, PLAYERSKINS: 11582, GENERAL: 11838 };
type CsTable = typeof CS_KEX;

/** re-release (KEX) messages after svc_frame */
const SVC_KEX = { splitclient: 21, configblast: 22, spawnbaselineblast: 23, damage: 25, locprint: 26, fog: 27, poi: 30, help_path: 31, muzzleflash3: 32, achievement: 33 };

/** death message keys of the re-release ($g_mod_kill_*, $g_mod_self_*, $g_mod_generic_*) → weapon */
const KEX_MOD: Record<string, string> = {
  blaster: 'blaster', shotgun: 'shotgun', sshotgun: 'super_shotgun', machinegun: 'machinegun', chaingun: 'chaingun',
  grenade: 'grenade_launcher', grenade_splash: 'grenade_launcher', rocket: 'rocket_launcher', rocket_splash: 'rocket_launcher',
  hyperblaster: 'hyperblaster', railgun: 'railgun', bfg_laser: 'bfg', bfg_blast: 'bfg', bfg_effect: 'bfg', handgrenade: 'hand_grenade',
  handgrenade_splash: 'hand_grenade', held_grenade: 'hand_grenade', telefrag: 'telefrag', ripper: 'ionripper', phalanx: 'phalanx',
  trap: 'trap', chainfist: 'chainfist', disintegrator: 'disruptor', etf_rifle: 'etf_rifle', heatbeam: 'plasma_beam', tesla: 'tesla',
  prox: 'prox_launcher', nuke: 'nuke', vengeance_sphere: 'vengeance_sphere', defender_sphere: 'defender_sphere',
  hunter_sphere: 'hunter_sphere', tracker: 'disruptor', dopple_explode: 'doppelganger', dopple_vengeance: 'doppelganger',
  dopple_hunter: 'doppelganger', grapple: 'grapple', generic: 'world', default: 'suicide', suicide: 'suicide', falling: 'falling',
  crush: 'crush', water: 'water', slime: 'slime', lava: 'lava', explosive: 'explosive', exit: 'exit', laser: 'target_laser',
  hurt: 'trigger_hurt', gekk: 'gekk', died: 'world',
};

const U = {
  ORIGIN1: 1 << 0, ORIGIN2: 1 << 1, ANGLE2: 1 << 2, ANGLE3: 1 << 3, FRAME8: 1 << 4, EVENT: 1 << 5, REMOVE: 1 << 6, MOREBITS1: 1 << 7,
  NUMBER16: 1 << 8, ORIGIN3: 1 << 9, ANGLE1: 1 << 10, MODEL: 1 << 11, RENDERFX8: 1 << 12, EFFECTS8: 1 << 14, MOREBITS2: 1 << 15,
  SKIN8: 1 << 16, FRAME16: 1 << 17, RENDERFX16: 1 << 18, EFFECTS16: 1 << 19, MODEL2: 1 << 20, MODEL3: 1 << 21, MODEL4: 1 << 22,
  MOREBITS3: 1 << 23, OLDORIGIN: 1 << 24, SKIN16: 1 << 25, SOUND: 1 << 26, SOLID: 1 << 27,
  // re-release: 16-bit models, 64-bit effects, alpha, a fifth bits byte (bits 32+ are in `hi`)
  MODEL16: 1 << 28, EFFECTS64: 1 << 29, ALPHA: 1 << 30, MOREBITS4: 2 ** 31,
};
const UHI = { SCALE: 1 << 0, INSTANCE: 1 << 1, OWNER: 1 << 2, OLDFRAME: 1 << 3 };
const PS = {
  M_TYPE: 1 << 0, M_ORIGIN: 1 << 1, M_VELOCITY: 1 << 2, M_TIME: 1 << 3, M_FLAGS: 1 << 4, M_GRAVITY: 1 << 5, M_DELTA_ANGLES: 1 << 6,
  VIEWOFFSET: 1 << 7, VIEWANGLES: 1 << 8, KICKANGLES: 1 << 9, BLEND: 1 << 10, FOV: 1 << 11, WEAPONINDEX: 1 << 12, WEAPONFRAME: 1 << 13, RDFLAGS: 1 << 14,
};
const STAT = { HEALTH: 1, ARMOR: 5, FRAGS: 14 };
const PS_MOREBITS = 1 << 15, PS_KEX_DAMAGE_BLEND = 1 << 16, PS_KEX_TEAM_ID = 1 << 17;
const PM_DEAD = 2, PM_GIB = 3;

/** muzzle flash numbers of players (MZ_*) → weapon */
const MUZZLE: Record<number, string> = {
  0: 'blaster', 1: 'machinegun', 2: 'shotgun', 3: 'chaingun', 4: 'chaingun', 5: 'chaingun', 6: 'railgun', 7: 'rocket_launcher',
  8: 'grenade_launcher', 12: 'bfg', 13: 'super_shotgun', 14: 'hyperblaster', 16: 'ionripper', 17: 'hyperblaster', 18: 'phalanx',
  // rogue
  30: 'etf_rifle', 32: 'heatbeam', 33: 'blaster', 34: 'tesla', 35: 'prox_launcher', 36: 'chainfist',
};
/** weapon sounds of the muzzle flashes (cl_fx.c CL_ParseMuzzleFlash; the client plays them) */
const MUZZLE_SOUND: Record<number, string> = {
  0: 'weapons/blastf1a.wav', 1: 'weapons/machgf1b.wav', 2: 'weapons/shotgf1b.wav', 3: 'weapons/machgf2b.wav', 4: 'weapons/machgf3b.wav',
  5: 'weapons/machgf4b.wav', 6: 'weapons/railgf1a.wav', 7: 'weapons/rocklf1a.wav', 8: 'weapons/grenlf1a.wav', 9: 'weapons/grenlf1a.wav',
  10: 'weapons/grenlf1a.wav', 11: 'weapons/grenlf1a.wav', 12: 'weapons/bfg__f1y.wav', 13: 'weapons/sshotf1b.wav', 14: 'weapons/hyprbf1a.wav',
  15: 'items/respawn1.wav', 16: 'weapons/rippfire.wav', 17: 'weapons/hyprbf1a.wav', 18: 'weapons/plasshot.wav',
  30: 'weapons/nail1.wav', 33: 'weapons/blastf1a.wav', 34: 'weapons/disint2.wav',
};
/** entity events (EV_*) the client turns into sounds; '*' sounds are the player model's own */
const EVENT_SOUND: Record<number, string> = {
  1: 'items/respawn1.wav', 3: 'player/land1.wav', 4: '*fall2.wav', 5: '*fall1.wav', 6: 'misc/tele1.wav', 7: 'misc/tele1.wav',
};
/** projectile models → weapon (and the effects bits that mark them: EF_BLASTER 8, ROCKET 16, GRENADE 32, HYPERBLASTER 64, BFG 128) */
const MISSILE_MODELS: Record<string, string> = {
  'models/objects/rocket/tris.md2': 'rocket_launcher', 'models/objects/grenade/tris.md2': 'grenade_launcher',
  'models/objects/grenade2/tris.md2': 'hand_grenade', 'models/objects/laser/tris.md2': 'blaster', 'sprites/s_bfg1.sp2': 'bfg',
  'models/proj/flechette/tris.md2': 'etf_rifle', 'models/objects/rocket/tris2.md2': 'rocket_launcher',
};
const MISSILE_EFFECTS: [number, string][] = [[16, 'rocket_launcher'], [32, 'grenade_launcher'], [64, 'hyperblaster'], [8, 'blaster'], [128, 'bfg']];
/** item sounds → the item picked up */
const PICKUP_SOUNDS: Record<string, string> = {
  'misc/ar1_pkup.wav': 'armor', 'misc/ar2_pkup.wav': 'shard', 'misc/ar3_pkup.wav': 'power_armor', 'items/s_health.wav': 'health',
  'items/n_health.wav': 'health', 'items/l_health.wav': 'health', 'items/m_health.wav': 'mega_health', 'items/damage.wav': 'quad',
  'items/protect.wav': 'invulnerability', 'misc/w_pkup.wav': 'weapon', 'misc/am_pkup.wav': 'ammo', 'items/pkup.wav': 'item',
};
/** instant-hit weapons whose impact puffs are their bullets */
const HITSCAN = new Set(['machinegun', 'chaingun', 'shotgun', 'super_shotgun']);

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
const newPs = (): Q2PlayerState => ({ pmType: 0, origin: [0, 0, 0], viewAngles: [0, 0, 0], gunIndex: 0, stats: new Int16Array(64) });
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
  /** the 2023 re-release protocol (2022 in demos, 2023 on the network) */
  kex = false;
  /** server frames per second (10; the re-release sends its rate) */
  fps = 10;
  cs: CsTable = CS;
  /** re-release demos send origins of entities without a solid as 12.3 fixed point: which entities have one */
  private readonly solidNz = new Set<number>();
  private readonly baseSolidNz = new Set<number>();

  constructor(private readonly data: Uint8Array, opts: ConstructorParameters<typeof ReplayBuilder>[1] = {}) {
    this.b = new ReplayBuilder(baseInfo(), opts);
    this.b.detectTeleports = true;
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
    const last = this.frame ? (this.frame.serverFrame - this.firstFrame) / this.fps : 0;
    info.duration = last;
    info.frames = this.block;
    info.ticks = this.frame ? this.frame.serverFrame - this.firstFrame : 0;
    info.tickRate = this.fps;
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
        if (this.kex) { this.soundKex(r); return; }
        const f = r.u8(), idx = r.u8();
        const vol = f & 1 ? r.u8() / 255 : 1;
        if (f & 2) r.u8(); if (f & 16) r.u8();
        const ent = f & 8 ? r.u16() >> 3 : 0;
        this.playSound(idx, ent, f & 4 ? pos(r) : undefined, vol);
        return;
      }
      case SVC.spawnbaseline: this.baseline(r); return;
      case SVC.temp_entity: this.tempEntity(r); return;
      case SVC.muzzleflash: this.muzzleFlash(r.u16(), r.u8()); return;
      case SVC.muzzleflash2: r.u16(); r.u8(); return;
      case SVC.download: { const size = r.i16(); r.u8(); if (size > 0) r.skip(size); return; }
      case SVC.layout: r.cstring(); return;
      case SVC.frame: this.parseFrame(r); return;
      case SVC.inventory: r.skip(256 * 2); return;
      default:
        if (this.kex) { this.messageKex(r, cmd); return; }
        throw new DemoError(`unknown server message ${cmd}`, 'data');
    }
  }

  private messageKex(r: ByteReader, cmd: number): void {
    switch (cmd) {
      case SVC_KEX.splitclient: r.u8(); return;
      case SVC_KEX.configblast: case SVC_KEX.spawnbaselineblast: {
        const clen = r.u16(), ulen = r.u16();
        const data = inflateSync(r.bytes(clen), true, ulen);
        const z = new ByteReader(data);
        while (z.pos < z.end) {
          if (cmd === SVC_KEX.configblast) { const i = z.u16(); this.configString(i, z.cstring()); }
          else this.baseline(z);
        }
        return;
      }
      case SVC_KEX.damage: r.skip(r.u8() * 2); return;
      case SVC_KEX.locprint: {
        const level = r.u8(), base = r.cstring(), n = r.u8(), args: string[] = [];
        for (let i = 0; i < n; i++) args.push(r.cstring());
        this.locPrint(level, base, args);
        return;
      }
      case SVC_KEX.fog: {
        let bits = r.u8();
        if (bits & 0x80) bits |= r.u8() << 8;
        if (bits & 1) r.skip(5); // density, sky factor
        for (const b of [2, 4, 8]) if (bits & b) r.u8();
        if (bits & 16) r.u16();
        if (bits & 32) r.f32();
        if (bits & 64) r.f32();
        for (const b of [0x100, 0x200, 0x400]) if (bits & b) r.u8();
        if (bits & 0x800) r.i32();
        for (const b of [0x1000, 0x2000, 0x4000]) if (bits & b) r.u8();
        if (bits & 0x8000) r.i32();
        return;
      }
      case SVC_KEX.poi: r.skip(2 + 2 + 12 + 2 + 1 + 1); return;
      case SVC_KEX.help_path: r.skip(1 + 12 + 1); return;
      case SVC_KEX.muzzleflash3: this.muzzleFlash(r.u16(), r.u16()); return;
      case SVC_KEX.achievement: r.cstring(); return;
      default: throw new DemoError(`unknown server message ${cmd}`, 'data');
    }
  }

  /** re-release localized prints: death messages ($g_mod_*) become kills */
  private locPrint(level: number, base: string, args: string[]): void {
    const b = this.b;
    const m = /^\$g_mod_(kill|self|generic)_(\w+)$/.exec(base);
    if (m) {
      const victim = this.slotByName(args[0] ?? ''), killer = m[1] === 'kill' ? this.slotByName(args[1] ?? '') : undefined;
      if (victim !== undefined) b.kill(victim, killer, KEX_MOD[m[2]!] ?? m[2]!);
      return;
    }
    if (base.startsWith('$')) return; // other localized UI strings
    this.print(level, base.replace(/\{(\d+)\}/g, (_, i: string) => args[Number(i)] ?? ''));
  }

  private slotByName(name: string): number | undefined {
    for (let i = 0; i < this.slotIds.length; i++) {
      if (this.slotIds[i] === undefined) continue;
      if ((this.configStrings[this.cs.PLAYERSKINS + i] ?? '').split('\\')[0] === name) return this.slotIds[i];
    }
    return undefined;
  }

  private soundKex(r: ByteReader): void {
    const f = r.u8();
    const idx = r.u16();
    const vol = f & 1 ? r.u8() / 255 : 1;
    if (f & 2) r.u8(); if (f & 16) r.u8();
    let ent = 0;
    if (f & 8) ent = (f & 64 ? r.u32() : r.u16()) >>> 3;
    let at: [number, number, number] | undefined;
    if (f & 4) at = this.protocol === 2022 ? pos(r) : [r.f32(), r.f32(), r.f32()];
    this.playSound(idx, ent, at, vol);
  }

  /** a sound by its configstring index from an entity (or a point) */
  private playSound(idx: number, ent: number, at: [number, number, number] | undefined, vol = 1): void {
    const name = this.configStrings[this.cs.SOUNDS + idx];
    if (!name) return;
    this.soundAt(name, ent, at, vol);
  }

  private soundAt(name: string, ent: number, at: [number, number, number] | undefined, vol = 1): void {
    const player = ent >= 1 ? this.slotIds[ent - 1] : undefined;
    // '*' sounds are the player model's own (male, female, cyborg)
    const n = name.startsWith('*') ? `player/${this.slotModel[ent - 1] ?? 'male'}/${name.slice(1)}` : name;
    const e = at ? undefined : this.frame?.ents.get(ent);
    const p = at ?? (e ? [e.origin[0], e.origin[1], e.origin[2]] as [number, number, number] : player !== undefined ? this.b.pos(player) : undefined);
    const lower = n.toLowerCase();
    this.b.sound(lower, p, player, vol);
    const item = PICKUP_SOUNDS[lower];
    if (item && player !== undefined) this.b.event({ type: 'pickup', t: this.b.t, tick: this.b.tick, player, item, pos: p });
  }

  /** the player models of the slots (from the skin configstrings: "name\\male/grunt") */
  private readonly slotModel: string[] = [];
  /** instant-hit shots of this moment: the impact puffs that follow are their bullets */
  private shooters: { player: number; t: number; weapon: string }[] = [];

  /** an impact puff or blood: a tracer from the shooter whose aim fits it best */
  private pellet(at: [number, number, number]): void {
    const b = this.b;
    this.shooters = this.shooters.filter((s) => b.t - s.t < 0.15);
    let best: { player: number; weapon: string } | undefined, bd = 0.8;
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

  private baseline(r: ByteReader): void {
    const [bits, hi, n] = this.entityBits(r);
    const e = newEnt(n);
    if (this.kex) { this.solidNz.delete(n); this.deltaKex(r, e, bits, hi); if (this.solidNz.has(n)) this.baseSolidNz.add(n); else this.baseSolidNz.delete(n); }
    else this.delta(r, e, bits);
    this.baselines.set(n, e);
  }

  private serverData(r: ByteReader): void {
    this.protocol = r.i32();
    this.kex = this.protocol === 2022 || this.protocol === 2023;
    if (!this.kex && (this.protocol < 26 || this.protocol > 34)) throw new DemoError(`unsupported Quake II protocol ${this.protocol}`, 'unsupported');
    this.cs = this.kex ? CS_KEX : CS;
    r.i32(); // server count
    r.u8(); // attract loop (1 for demos made by the server)
    if (this.kex) this.fps = r.u8() || 10;
    this.gameDir = r.cstring();
    this.playerNum = r.i16();
    const level = r.cstring();
    const info = this.b.info;
    info.netProtocol = this.protocol;
    info.gameDir = this.gameDir || 'baseq2';
    if (this.kex) info.extra = { ...info.extra, rerelease: true, serverFps: this.fps };
    info.server = level;
    this.frames.clear();
  }

  private configString(i: number, s: string): void {
    this.configStrings[i] = s;
    const info = this.b.info;
    const cs = this.cs;
    if (i === cs.MODELS + 1) { const m = /^maps\/(.+)\.bsp$/i.exec(s); if (m) info.map = m[1]!; }
    else if (i === cs.MAPCHECKSUM) info.mapCrc = Number(s) >>> 0;
    else if (i >= cs.PLAYERSKINS && i < cs.PLAYERSKINS + 256) {
      const slot = i - cs.PLAYERSKINS;
      const [name, skin] = s.split('\\');
      if (name) this.slotIds[slot] = this.b.player(`c:${slot}`, { name });
      const model = /^(\w+)\//.exec(skin ?? '')?.[1];
      if (model) this.slotModel[slot] = model.toLowerCase();
    }
  }

  /** bits 0–31, bits 32–39 (re-release), entity number */
  private entityBits(r: ByteReader): [number, number, number] {
    let bits = r.u8(), hi = 0;
    if (bits & U.MOREBITS1) bits |= r.u8() << 8;
    if (bits & U.MOREBITS2) bits |= r.u8() << 16;
    if (bits & U.MOREBITS3) bits |= r.u8() << 24;
    if (this.kex && bits & U.MOREBITS4) hi = r.u8();
    const n = bits & U.NUMBER16 ? r.u16() : r.u8();
    return [bits >>> 0, hi, n];
  }

  /** the re-release entity delta: 16-bit models, solid before the origin, float angles and (mostly) float origins */
  private deltaKex(r: ByteReader, e: Q2Entity, bits: number, hi: number): void {
    const m16 = bits & U.MODEL16;
    const model = () => (m16 ? r.u16() : r.u8());
    if (bits & U.MODEL) e.model = model();
    if (bits & U.MODEL2) e.model2 = model();
    if (bits & U.MODEL3) e.model3 = model();
    if (bits & U.MODEL4) e.model4 = model();
    if (bits & U.FRAME8) e.frame = r.u8(); else if (bits & U.FRAME16) e.frame = r.u16();
    if (bits & U.SKIN8 && bits & U.SKIN16) e.skin = r.u32(); else if (bits & U.SKIN16) e.skin = r.u16(); else if (bits & U.SKIN8) e.skin = r.u8();
    if (bits & U.EFFECTS64) r.u32();
    if ((bits & (U.EFFECTS8 | U.EFFECTS16)) === (U.EFFECTS8 | U.EFFECTS16)) e.effects = r.u32(); else if (bits & U.EFFECTS16) e.effects = r.u16(); else if (bits & U.EFFECTS8) e.effects = r.u8();
    if ((bits & (U.RENDERFX8 | U.RENDERFX16)) === (U.RENDERFX8 | U.RENDERFX16)) e.renderfx = r.u32(); else if (bits & U.RENDERFX16) e.renderfx = r.u16(); else if (bits & U.RENDERFX8) e.renderfx = r.u8();
    if (bits & U.SOLID) { e.solid = r.u32(); if (e.solid) this.solidNz.add(e.number); else this.solidNz.delete(e.number); }
    const precise = this.protocol !== 2022 || this.solidNz.has(e.number);
    const c = precise ? () => r.f32() : () => r.i16() * 0.125;
    if (bits & U.ORIGIN1) e.origin[0] = c();
    if (bits & U.ORIGIN2) e.origin[1] = c();
    if (bits & U.ORIGIN3) e.origin[2] = c();
    if (bits & U.OLDORIGIN) { c(); c(); c(); }
    if (bits & U.ANGLE1) e.angles[0] = r.f32();
    if (bits & U.ANGLE2) e.angles[1] = r.f32();
    if (bits & U.ANGLE3) e.angles[2] = r.f32();
    if (bits & U.SOUND) { const w = r.u16(); e.sound = w & 0x3fff; if (w & 0x4000) r.u8(); if (w & 0x8000) r.u8(); }
    e.event = bits & U.EVENT ? r.u8() : 0;
    if (bits & U.ALPHA) r.u8();
    if (hi & UHI.SCALE) r.u8();
    if (hi & UHI.INSTANCE) r.u8();
    if (hi & UHI.OWNER) r.u16();
    if (hi & UHI.OLDFRAME) r.u16();
  }

  private playerStateKex(r: ByteReader, s: Q2PlayerState): void {
    let flags = r.u16();
    if (flags & PS_MOREBITS) flags |= r.u16() << 16;
    if (flags & PS.M_TYPE) s.pmType = r.u8();
    if (flags & PS.M_ORIGIN) s.origin = [r.f32(), r.f32(), r.f32()];
    if (flags & PS.M_VELOCITY) r.skip(12);
    if (flags & PS.M_TIME) r.u16();
    if (flags & PS.M_FLAGS) r.u16();
    if (flags & PS.M_GRAVITY) r.i16();
    if (flags & PS.M_DELTA_ANGLES) r.skip(12);
    if (flags & PS.VIEWOFFSET) r.skip(6 + 1); // offsets as shorts, view height
    if (flags & PS.VIEWANGLES) s.viewAngles = [r.f32(), r.f32(), r.f32()];
    if (flags & PS.KICKANGLES) r.skip(6);
    if (flags & PS.WEAPONINDEX) s.gunIndex = r.u16() & 0x1fff;
    if (flags & PS.WEAPONFRAME) {
      const g = r.u16() >> 9;
      for (let k = 0; k < 6; k++) if (g & (1 << k)) r.f32();
      if (g & 64) r.u8();
    }
    if (flags & PS.BLEND) r.skip(4);
    if (flags & PS.FOV) r.u8();
    if (flags & PS.RDFLAGS) r.u8();
    for (let half = 0; half < 2; half++) {
      const sb = r.u32();
      for (let i = 0; i < 32; i++) if (sb & (1 << i)) s.stats[half * 32 + i] = r.i16();
    }
    if (flags & PS_KEX_DAMAGE_BLEND) r.skip(4);
    if (flags & PS_KEX_TEAM_ID) r.u8();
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
    if (this.kex) this.playerStateKex(r, ps); else this.playerState(r, ps);
    const cmd = r.u8();
    if (cmd !== SVC.packetentities && cmd !== SVC.deltapacketentities) throw new DemoError('frame without packetentities', 'data');
    const ents = new Map<number, Q2Entity>();
    if (old) for (const [n, e] of old.ents) ents.set(n, cloneEnt(e));
    for (;;) {
      const [bits, hi, n] = this.entityBits(r);
      if (n === 0) break;
      if (bits & U.REMOVE) {
        ents.delete(n);
        if (this.baseSolidNz.has(n)) this.solidNz.add(n); else this.solidNz.delete(n);
        continue;
      }
      let e = ents.get(n);
      if (!e) { const base = this.baselines.get(n); e = base ? cloneEnt(base) : newEnt(n); ents.set(n, e); }
      if (this.kex) this.deltaKex(r, e, bits, hi); else this.delta(r, e, bits);
    }
    const f: Frame = { serverFrame, ps, ents };
    this.frames.set(serverFrame, f);
    this.frames.delete(serverFrame - 256);
    this.frame = f;
    if (this.firstFrame < 0) this.firstFrame = serverFrame;
    this.b.time((serverFrame - this.firstFrame) / this.fps, serverFrame);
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
      49: P, 50: 2 + P, 51: P, 52: P, 53: P, 54: P, 55: P + D, 31: P + P,
      // re-release: blue hyperblaster 2, BFG zap, berserk slam, grapple cable 2, power splash, lightning beam, explosions without light
      56: P + D, 57: P + P, 58: P + D, 59: 2 + P + P, 60: 2 + 1, 61: 2 + P + P, 62: P, 63: P,
    };
    if (t === 40) { // steam
      const id = r.i16();
      r.skip(1 + P + D + 1 + 2);
      if (id !== -1) r.i32();
      return;
    }
    const n = skip[t];
    if (n === undefined) throw new DemoError(`unknown temp entity ${t}`, 'data');
    if (t === 3 || t === 23) { // rail trail, BFG laser: start, end
      const a = pos(r), z = pos(r);
      const shooter = t === 3 ? this.b.nearestPlayer(a[0], a[1], a[2], 64) : undefined;
      this.b.tracer(shooter, t === 3 ? 'railgun' : 'bfg', a, z);
      return;
    }
    if (t === 0 || t === 1 || t === 2 || t === 4 || t === 12) { // gunshot, blood, gunshot (old), shotgun, bullet sparks
      const at = pos(r);
      r.skip(n - P);
      if (this.shooters.length) this.pellet(at);
      return;
    }
    r.skip(n);
  }

  private muzzleFlash(ent: number, kind: number): void {
    const snd = MUZZLE_SOUND[kind & 127];
    // silenced (MZ_SILENCED): a fifth of the volume
    if (snd) this.soundAt(snd, ent, undefined, kind & 128 ? 0.2 : 1);
    const w = MUZZLE[kind & 127];
    const id = this.slotIds[ent - 1];
    if (!w || id === undefined) return;
    const b = this.b;
    b.event({ type: 'shot', t: b.t, tick: b.tick, player: id, weapon: w, pos: b.pos(id) });
    if (HITSCAN.has(w)) this.shooters.push({ player: id, t: b.t, weapon: w });
  }

  /** the name of a slot that starts at a position of the text, longest first */
  private nameAt(text: string, from: number): { slot: number; end: number } | null {
    let best: { slot: number; end: number } | null = null;
    for (let i = 0; i < this.slotIds.length; i++) {
      if (this.slotIds[i] === undefined) continue;
      const n = (this.configStrings[this.cs.PLAYERSKINS + i] ?? '').split('\\')[0];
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
    const open = new Set<string>();
    for (const [n, e] of f.ents) {
      // entity events of this frame: footsteps, falls, teleports, item respawns
      if (e.event) {
        const snd = e.event === 2 ? `player/step${1 + ((f.serverFrame + n) & 3)}.wav` : EVENT_SOUND[e.event];
        if (snd) this.soundAt(snd, n, [e.origin[0], e.origin[1], e.origin[2]]);
      }
      let w = MISSILE_MODELS[(this.configStrings[this.cs.MODELS + e.model] ?? '').toLowerCase()];
      if (!w && n > this.slotIds.length) for (const [bit, name] of MISSILE_EFFECTS) if (e.effects & bit) { w = name; break; }
      if (!w) continue;
      const key = `e:${n}`;
      open.add(key);
      b.missile(key, w, undefined, e.origin[0], e.origin[1], e.origin[2]);
    }
    for (const k of b.missileKeys()) if (!open.has(k)) b.missileGone(k);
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
        const w2 = this.configStrings[this.cs.MODELS + e.model2] ?? '';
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
        s.pitch = wrap180(ps.viewAngles[0]); s.yaw = ((ps.viewAngles[1] % 360) + 360) % 360;
        s.hp = Math.max(0, Math.min(255, ps.stats[STAT.HEALTH]!));
        s.armor = Math.max(0, Math.min(255, ps.stats[STAT.ARMOR]!));
        const gun = this.weaponOfModel(this.configStrings[this.cs.MODELS + ps.gunIndex] ?? '');
        if (gun) s.weapon = gun;
        if (ps.pmType !== PM_DEAD && ps.pmType !== PM_GIB && s.hp > 0) fl |= PF.Alive; else fl &= ~PF.Alive;
        b.frags(id, ps.stats[STAT.FRAGS]!);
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
