/**
 * Counter-Strike: Source (the old Source branch, net protocol 7 and later): the same game events as CS:GO, its own
 * entity properties; flash blindness from the flash duration of the player entity.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { cssEngine } from '@gdrjs/source1/css';
 *
 * const replay = parseDemo(bytes, [cssEngine]);
 * ```
 * @module
 */

import { PF, csGameEvent, type ReplayBuilder, type TeamId, type DemoEngine } from '@gdrjs/core';
import { createSource1Engine } from '../engine';
import type { Source1Game, Source1Parser } from '../parser';
import { registerPlayer, slotPlayer, userPlayer, weaponFromClass } from './csgo';
import { PROJECTILE_WATCH, SMOKE_CLOUD, WEAPON_WATCH, collectItems, defaultWeaponName, isProjectileClass, isWeaponClass, itemsCreated, itemsDeleted } from './cstuff';

const cssWeapon = defaultWeaponName((n) => weaponFromClass(n));

const PLAYER: Record<string, string> = {
  'cslocaldata.m_vecOrigin': 'xy', 'cslocaldata.m_vecOrigin[2]': 'z', 'csnonlocaldata.m_vecOrigin': 'xy', 'csnonlocaldata.m_vecOrigin[2]': 'z',
  m_vecOrigin: 'xyz', 'm_angEyeAngles[0]': 'pitch', 'm_angEyeAngles[1]': 'yaw', m_iHealth: 'hp', m_ArmorValue: 'armor',
  m_iTeamNum: 'team', m_lifeState: 'life', m_hActiveWeapon: 'weapon', m_iAccount: 'money', m_bHasHelmet: 'helmet', m_bHasDefuser: 'defuser', m_fFlags: 'fflags', m_flFlashDuration: 'flash', m_flFlashMaxAlpha: 'alpha',
  'localdata.m_iAmmo.#': 'ammo', 'm_iAmmo.#': 'ammo',
};
const TEAM: Record<string, string> = { m_iTeamNum: 'team', m_iScore: 'score', m_szTeamname: 'tname' };

export const cssGame: Source1Game = {
  id: 'css',
  dirs: ['cstrike'],
  watch(cls) {
    if (cls.name === 'CCSPlayer') return PLAYER;
    if (cls.name === 'CCSTeam') return TEAM;
    if (isProjectileClass(cls) || cls.name === SMOKE_CLOUD) return PROJECTILE_WATCH;
    if (isWeaponClass(cls)) return WEAPON_WATCH;
    return null;
  },
  entityCreated(p, e) { itemsCreated(p, e); },
  entityDeleted(p, e) { itemsDeleted(p, e); },
  playerInfo(p, slot, info) { registerPlayer(p, slot, info); },
  gameEvent(p, name, d) { csGameEvent(p.b, name, d, (u) => userPlayer(p, u)); },
  beforeSample(p: Source1Parser) {
    collectItems(p, cssWeapon, (slot) => slotPlayer(p, slot));
    for (let slot = 0; slot < p.maxClients; slot++) {
      const e = p.entities[slot + 1];
      if (!e || e.cls.name !== 'CCSPlayer') continue;
      const id = slotPlayer(p, slot);
      if (id === undefined) continue;
      const s = p.b.state(id), v = e.v;
      const xyz = v.xyz as number[] | undefined, xy = v.xy as number[] | undefined;
      // CS:S sends 3D origins (cslocaldata/csnonlocaldata), newer builds may split XY and Z like CS:GO
      if (xy) { s.x = xy[0]!; s.y = xy[1]!; s.z = xy.length > 2 ? xy[2]! : Number(v.z ?? s.z); } else if (xyz) { s.x = xyz[0]!; s.y = xyz[1]!; s.z = xyz[2]!; }
      s.pitch = Number(v.pitch ?? 0); s.yaw = Number(v.yaw ?? 0);
      s.hp = Number(v.hp ?? 0); s.armor = Number(v.armor ?? 0); s.money = Number(v.money ?? 0);
      s.team = (Number(v.team ?? 0) & 3) as TeamId;
      let f = e.dormant ? 0 : PF.Present;
      if (Number(v.life ?? 0) === 0 && s.hp > 0) f |= PF.Alive;
      if (v.helmet) f |= PF.Helmet;
      if (v.defuser) f |= PF.Defuser;
      if (Number(v.flash ?? 0) > 0.5) f |= PF.Flashed;
      if (Number(v.fflags ?? 0) & 2) f |= PF.Ducking;
      if (v.fflags !== undefined && !(Number(v.fflags) & 1)) f |= PF.Air;
      blindFromProps(p.b, id, v);
      const we = p.entities[Number(v.weapon ?? 0xfff) & 0x7ff];
      s.weapon = we ? weaponFromClass(we.cls.name) : '';
      s.flags = f;
    }
    for (const e of p.entities) {
      if (!e || e.cls.name !== 'CCSTeam') continue;
      const team = Number(e.v.team ?? 0);
      if (team === 2 || team === 3) { if (e.v.score !== undefined) p.b.score(team, Number(e.v.score)); }
    }
  },
};

/** CS:S has no player_blind event: a new flash duration on the player entity means a fresh blinding */
const lastFlash = new WeakMap<ReplayBuilder, Map<number, { dur: number; t: number }>>();
function blindFromProps(b: ReplayBuilder, id: number, v: Record<string, unknown>): void {
  if (v.flash === undefined) return;
  let m = lastFlash.get(b);
  if (!m) lastFlash.set(b, (m = new Map()));
  const dur = Number(v.flash), prev = m.get(id);
  if (prev && prev.dur === dur) return;
  m.set(id, { dur, t: b.t });
  if (dur > 0.1) {
    // attribute to the latest flashbang that went off within a second
    const g = [...b.events].reverse().find((e) => e.type === 'grenade' && e.kind === 'flash' && b.t - e.t < 1);
    const attacker = g && g.type === 'grenade' ? g.player : b.recentThrower('flash');
    b.event({ type: 'blind', t: b.t, tick: b.tick, player: id, attacker, duration: dur, alpha: v.alpha !== undefined ? Number(v.alpha) : undefined });
  }
}

export const cssEngine: DemoEngine = createSource1Engine([cssGame]);
export default { game: cssGame, engine: cssEngine };
