/**
 * Counter-Strike 2: controllers (names, teams, money), pawns (positions, view angles, health), teams, game rules,
 * weapons and inventory, thrown grenades, shots, flash blindness, stance, chat.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { cs2Engine } from '@gdrjs/source2/cs2';
 *
 * const replay = parseDemo(bytes, [cs2Engine]);
 * ```
 * @module
 */

import { PF, csGameEvent, itemDefName, pbDecode, weaponName, type GrenadeKind, type PlayerState, type TeamId, type DemoEngine } from '@gdrjs/core';
import { createSource2Engine } from '../engine';
import type { S2Entity, Source2Game, Source2Parser } from '../parser';
import { MSG, SAY_TEXT2 } from '../proto';

const CONTROLLER: Record<string, string> = {
  m_iszPlayerName: 'name', m_steamID: 'steamid', m_iTeamNum: 'team', m_hPlayerPawn: 'pawn', m_bPawnIsAlive: 'alive',
  m_iPawnHealth: 'hp', m_iPawnArmor: 'armor', m_bPawnHasDefuser: 'defuser', m_bPawnHasHelmet: 'helmet',
  'm_pInGameMoneyServices.m_iAccount': 'money', m_iConnected: 'connected',
};
const PAWN: Record<string, string> = {
  // names include the send node of flattened structs; older builds had no send node here
  'CBodyComponent.m_skeletonInstance.m_vecOrigin.m_cellX': 'cx', 'CBodyComponent.m_skeletonInstance.m_vecOrigin.m_cellY': 'cy', 'CBodyComponent.m_skeletonInstance.m_vecOrigin.m_cellZ': 'cz',
  'CBodyComponent.m_skeletonInstance.m_vecOrigin.m_vecX': 'vx', 'CBodyComponent.m_skeletonInstance.m_vecOrigin.m_vecY': 'vy', 'CBodyComponent.m_skeletonInstance.m_vecOrigin.m_vecZ': 'vz',
  'CBodyComponent.m_cellX': 'cx', 'CBodyComponent.m_cellY': 'cy', 'CBodyComponent.m_cellZ': 'cz',
  'CBodyComponent.m_vecX': 'vx', 'CBodyComponent.m_vecY': 'vy', 'CBodyComponent.m_vecZ': 'vz',
  m_angEyeAngles: 'eye', m_iHealth: 'hp', m_lifeState: 'life', m_iTeamNum: 'team', m_ArmorValue: 'armor',
  'm_pWeaponServices.m_hActiveWeapon': 'weapon', m_flFlashDuration: 'flash', m_fFlags: 'fflags', m_bIsDefusing: 'defusing',
  'm_pWeaponServices.m_iAmmo.#': 'ammo',
};
const ORIGIN: Record<string, string> = Object.fromEntries(Object.entries(PAWN).filter(([, v]) => /^[cv][xyz]$/.test(v)));
const PROJECTILES: Record<string, GrenadeKind> = {
  CHEGrenadeProjectile: 'he', CFlashbangProjectile: 'flash', CSmokeGrenadeProjectile: 'smoke', CMolotovProjectile: 'molotov', CDecoyProjectile: 'decoy',
};
const PROJECTILE = { ...ORIGIN, m_hThrower: 'thrower' };
const TEAM: Record<string, string> = { m_iTeamNum: 'team', m_iScore: 'score', m_szClanTeamname: 'clan' };
const RULES: Record<string, string> = { 'm_pGameRules.m_bFreezePeriod': 'freeze', 'm_pGameRules.m_bWarmupPeriod': 'warmup', 'm_pGameRules.m_totalRoundsPlayed': 'rounds' };
const WEAPON = { ...ORIGIN, 'm_AttributeManager.m_Item.m_iItemDefinitionIndex': 'def', m_iItemDefinitionIndex: 'def', m_hOwnerEntity: 'owner' };

const HANDLE_MASK = 0x3fff;
const CELL = 512, OFFSET = 16384; // 9 cell bits, MAX_COORD = 2^14

interface Cs2State { controllers: Set<number>; weapons: Set<number>; projectiles: Set<number>; pawns: Map<number, number> }
const S = new WeakMap<Source2Parser, Cs2State>();
const st = (p: Source2Parser): Cs2State => {
  let s = S.get(p);
  if (!s) { s = { controllers: new Set(), weapons: new Set(), projectiles: new Set(), pawns: new Map() }; S.set(p, s); }
  return s;
};

function origin(v: Record<string, unknown>): [number, number, number] | null {
  if (v.cx === undefined) return null;
  return [Number(v.cx) * CELL - OFFSET + Number(v.vx ?? 0), Number(v.cy) * CELL - OFFSET + Number(v.vy ?? 0), Number(v.cz) * CELL - OFFSET + Number(v.vz ?? 0)];
}

const weaponOf = (e: S2Entity): string => {
  const def = Number(e.v.def ?? 0);
  return (def ? itemDefName(def) : '') || weaponName(e.cls.name.replace(/^CWeapon/, '').replace(/^C/, ''));
};

/** grenade paths every tick, ground items and inventories at sample points */
function collectItems(p: Source2Parser): void {
  const s = st(p), b = p.b;
  for (const i of s.projectiles) {
    const e = p.entities[i];
    if (!e) continue;
    const o = origin(e.v);
    if (!o) continue;
    const th = Number(e.v.thrower ?? 0xffffff);
    const thrower = th !== 0xffffff ? s.pawns.get(th & HANDLE_MASK) : undefined;
    b.projectile(`p${e.index}`, PROJECTILES[e.cls.name]!, thrower, o[0], o[1], o[2]);
  }
  if (!b.due(p.time)) return;
  const inv = new Map<number, string[]>();
  for (const i of s.weapons) {
    const e = p.entities[i];
    if (!e) continue;
    const key = `w${e.index}`;
    const oh = Number(e.v.owner ?? 0xffffff);
    const owner = oh !== 0xffffff ? p.entities[oh & HANDLE_MASK] : undefined;
    const name = weaponOf(e);
    if (owner && owner.cls.name === 'CCSPlayerPawn') {
      b.groundItemGone(key);
      const id = s.pawns.get(owner.index);
      if (id === undefined) continue;
      let list = inv.get(id);
      if (!list) inv.set(id, (list = []));
      list.push(name);
      // one entity per grenade type; a second flashbang is only in the ammo array (ammo type 14)
      if (name === 'flashbang' && Number(owner.v.ammo14 ?? 0) === 2) list.push(name);
    } else if (name && name !== 'c4') {
      const o = origin(e.v);
      if (o) b.groundItem(key, name, o[0], o[1], o[2]); else b.groundItemGone(key);
    }
  }
  for (const id of s.pawns.values()) b.inventory(id, inv.get(id) ?? []);
}

function isWeapon(name: string): boolean {
  return name.startsWith('CWeapon') || name === 'CAK47' || name === 'CDEagle' || name === 'CC4' || name.startsWith('CKnife') || name.endsWith('Grenade') || name === 'CFlashbang';
}

/** builder player of a controller entity */
export function controllerPlayer(p: Source2Parser, c: S2Entity): number | undefined {
  const sid = c.v.steamid as bigint | undefined;
  const name = String(c.v.name ?? '');
  if (!name && !sid) return undefined;
  const info = p.players[c.index - 1];
  if (info?.hltv) return undefined;
  const bot = !sid || sid === 0n;
  const key = bot ? `c:${c.index}:${name}` : `x:${sid}`;
  return p.b.player(key, { name: name || info?.name || `#${c.index}`, steamId: bot ? undefined : String(sid), bot: bot || undefined });
}

function userPlayer(p: Source2Parser, userid: unknown): number | undefined {
  const u = Number(userid);
  if (!Number.isFinite(u) || u < 0 || u === 65535) return undefined;
  // userid of game events is the player slot; the controller is entity slot + 1
  const slot = u & 0xff;
  const c = p.entities[slot + 1];
  if (c && c.cls.name === 'CCSPlayerController') return controllerPlayer(p, c);
  // fallback: userinfo with this userid → steam id → controller
  const info = p.players.find((x) => x && (x.userid & 0xff) === slot);
  if (info) {
    for (const idx of st(p).controllers) {
      const e = p.entities[idx];
      if (e && (e.v.steamid as bigint | undefined) === info.steamid) return controllerPlayer(p, e);
    }
  }
  return undefined;
}

function applyPawn(p: Source2Parser, c: S2Entity, s: PlayerState): void {
  const cv = c.v;
  const ph = Number(cv.pawn ?? 0xffffff);
  const pawn = ph !== 0xffffff ? p.entities[ph & HANDLE_MASK] : undefined;
  let f = s.flags & PF.Recorder;
  s.team = (Number(cv.team ?? 0) & 3) as TeamId;
  s.money = Number(cv.money ?? s.money);
  if (pawn && pawn.cls.name === 'CCSPlayerPawn') {
    const v = pawn.v;
    if (v.cx !== undefined) {
      s.x = Number(v.cx) * CELL - OFFSET + Number(v.vx ?? 0);
      s.y = Number(v.cy) * CELL - OFFSET + Number(v.vy ?? 0);
      s.z = Number(v.cz) * CELL - OFFSET + Number(v.vz ?? 0);
    }
    const eye = v.eye as number[] | undefined;
    if (eye) { s.pitch = eye[0]!; s.yaw = eye[1]!; }
    s.hp = Number(v.hp ?? cv.hp ?? 0);
    s.armor = Number(v.armor ?? cv.armor ?? 0);
    f |= PF.Present;
    if (Number(v.life ?? 0) === 0 && s.hp > 0) f |= PF.Alive;
    if (Number(v.flash ?? 0) > 0.5) f |= PF.Flashed;
    if (Number(v.fflags ?? 0) & 2) f |= PF.Ducking;
    if (v.fflags !== undefined && !(Number(v.fflags) & 1)) f |= PF.Air;
    const wh = Number(v.weapon ?? 0xffffff);
    const we = wh !== 0xffffff ? p.entities[wh & HANDLE_MASK] : undefined;
    if (we) {
      const def = Number(we.v.def ?? 0);
      s.weapon = (def ? itemDefName(def) : '') || weaponName(we.cls.name.replace(/^CWeapon/, ''));
    } else s.weapon = '';
  } else {
    s.hp = Number(cv.hp ?? 0);
    if (cv.alive && s.hp > 0) f |= PF.Alive;
  }
  if (cv.helmet) f |= PF.Helmet;
  if (cv.defuser) f |= PF.Defuser;
  if (s.weapon === 'c4') f |= PF.Bomb;
  s.flags = f;
}

export const cs2Game: Source2Game = {
  id: 'cs2',
  dirs: ['csgo', 'cs2'],
  watch(cls) {
    switch (cls.name) {
      case 'CCSPlayerController': return CONTROLLER;
      case 'CCSPlayerPawn': return PAWN;
      case 'CCSTeam': return TEAM;
      case 'CCSGameRulesProxy': return RULES;
      default: return cls.name in PROJECTILES ? PROJECTILE : isWeapon(cls.name) ? WEAPON : null;
    }
  },
  entityCreated(p, e) {
    const s = st(p);
    if (e.cls.name === 'CCSPlayerController') s.controllers.add(e.index);
    else if (e.cls.name in PROJECTILES) s.projectiles.add(e.index);
    else if (isWeapon(e.cls.name)) s.weapons.add(e.index);
  },
  entityDeleted(p, e) {
    const s = st(p);
    if (s.projectiles.delete(e.index)) p.b.projectileGone(`p${e.index}`);
    if (s.weapons.delete(e.index)) p.b.groundItemGone(`w${e.index}`);
    if (e.cls.name === 'CCSPlayerController') {
      st(p).controllers.delete(e.index);
      const id = controllerPlayer(p, e);
      if (id !== undefined) p.b.state(id).flags = 0;
    }
  },
  gameEvent(p, name, d) {
    csGameEvent(p.b, name, d, (u) => userPlayer(p, u));
  },
  message(p, type, buf) {
    if (type !== MSG.UserMessageSayText2) return;
    const m = pbDecode<{ ent?: number; msg?: string; p1?: string; p2?: string }>(buf, SAY_TEXT2);
    const c = m.ent ? p.entities[m.ent] : undefined;
    const id = c && c.cls.name === 'CCSPlayerController' ? controllerPlayer(p, c) : undefined;
    p.b.event({ type: 'chat', t: p.b.t, tick: p.b.tick, player: id, text: m.p2 ?? '', team: !/_All/.test(m.msg ?? '') || undefined });
  },
  beforeSample(p) {
    const b = p.b;
    const pawns = st(p).pawns;
    pawns.clear();
    for (const idx of st(p).controllers) {
      const c = p.entities[idx];
      if (!c) continue;
      const id = controllerPlayer(p, c);
      if (id === undefined) continue;
      const ph = Number(c.v.pawn ?? 0xffffff);
      if (ph !== 0xffffff) pawns.set(ph & HANDLE_MASK, id);
      applyPawn(p, c, b.state(id));
      b.players[id]!.team = b.state(id).team || b.players[id]!.team;
    }
    collectItems(p);
    for (const e of p.entities) {
      if (!e || e.cls.name !== 'CCSTeam') continue;
      const team = Number(e.v.team ?? 0);
      if (team !== 2 && team !== 3) continue;
      if (e.v.clan) b.teamName(team, String(e.v.clan));
      if (e.v.score !== undefined) b.score(team, Number(e.v.score));
    }
  },
};

export const cs2Engine: DemoEngine = createSource2Engine([cs2Game]);
export default { game: cs2Game, engine: cs2Engine };
