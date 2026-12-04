/**
 * Counter-Strike: Global Offensive on Source 1 (protobuf demos): players, teams, game rules, money, weapons, inventory,
 * thrown grenades, shots, flash blindness, stance.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { csgoEngine } from '@gdrjs/csgo';
 *
 * const replay = parseDemo(bytes, [csgoEngine]);
 * ```
 * @module
 */

import { PF, decodeText, pbDecode, type PbSchema, type TeamId, type DemoEngine } from '@gdrjs/core';
import { csGameEvent, itemDefName, weaponName } from '@gdrjs/cstrike';
import { createSource1Engine, registerPlayer, slotPlayer, userPlayer, vec, type Entity, type Source1Game, type Source1Parser } from '@gdrjs/source1';
import { PROJECTILE_WATCH, SMOKE_CLOUD, WEAPON_WATCH, collectItems, defaultWeaponName, isProjectileClass, isWeaponClass, itemsCreated, itemsDeleted } from './cstuff';

export * from './cstuff';
export { registerPlayer, slotPlayer, userPlayer, vec } from '@gdrjs/source1';

const PLAYER_PROPS: Record<string, string> = {
  // local and non-local origins share keys: whichever was sent last is the current one (GOTV sends "local" for everybody)
  'cslocaldata.m_vecOrigin': 'xy', 'cslocaldata.m_vecOrigin[2]': 'z',
  'csnonlocaldata.m_vecOrigin': 'xy', 'csnonlocaldata.m_vecOrigin[2]': 'z',
  'm_angEyeAngles[0]': 'pitch', 'm_angEyeAngles[1]': 'yaw',
  m_iHealth: 'hp', m_ArmorValue: 'armor', m_iTeamNum: 'team', m_lifeState: 'life', m_hActiveWeapon: 'weapon',
  m_iAccount: 'money', m_bHasHelmet: 'helmet', m_bHasDefuser: 'defuser', m_flFlashDuration: 'flash', m_fFlags: 'fflags',
  'm_iAmmo.#': 'ammo',
};
const TEAM_PROPS: Record<string, string> = { m_iTeamNum: 'team', m_scoreTotal: 'score', m_szClanTeamname: 'clan', m_szTeamname: 'tname' };
const RULES_PROPS: Record<string, string> = { 'cs_gamerules_data.m_bFreezePeriod': 'freeze', 'cs_gamerules_data.m_bWarmupPeriod': 'warmup', 'cs_gamerules_data.m_totalRoundsPlayed': 'rounds' };

const SAY_TEXT2: PbSchema = { 1: ['ent', 'int'], 2: ['chat', 'bool'], 3: ['msg', 'string'], 4: ['params', 'string', 'r'], 5: ['all', 'bool'] };
const SAY_TEXT: PbSchema = { 1: ['ent', 'int'], 2: ['text', 'string'], 3: ['chat', 'bool'], 4: ['all', 'bool'] };

/** class names of weapons without an item definition (old demos) */
export function weaponFromClass(name: string): string {
  let s = name.replace(/^CWeapon/, '').replace(/^C/, '');
  s = s.toLowerCase();
  const m: Record<string, string> = { ak47: 'ak47', deagle: 'deagle', knifegg: 'knife', flashbang: 'flashbang', hegrenade: 'hegrenade', smokegrenade: 'smokegrenade', molotovgrenade: 'molotov', incendiarygrenade: 'incgrenade', decoygrenade: 'decoy', c4: 'c4', taser: 'zeus' };
  return m[s] ?? weaponName(s);
}

const csgoWeapon = defaultWeaponName((n) => weaponFromClass(n));

export const csgoGame: Source1Game = {
  id: 'csgo',
  dirs: ['csgo'],
  watch(cls) {
    if (cls.name === 'CCSPlayer') return PLAYER_PROPS;
    if (cls.name === 'CCSTeam') return TEAM_PROPS;
    if (cls.name === 'CCSGameRulesProxy') return RULES_PROPS;
    if (isProjectileClass(cls) || cls.name === SMOKE_CLOUD) return PROJECTILE_WATCH;
    if (isWeaponClass(cls)) return WEAPON_WATCH;
    return null;
  },
  entityCreated(p, e) { itemsCreated(p, e); },
  playerInfo(p, slot, info) { registerPlayer(p, slot, info); },
  entityDeleted(p, e) {
    itemsDeleted(p, e);
    if (e.cls.name !== 'CCSPlayer') return;
    const id = slotPlayer(p, e.index - 1);
    if (id !== undefined) p.b.state(id).flags &= ~PF.Present;
  },
  gameEvent(p, name, d) {
    csGameEvent(p.b, name, d, (u) => userPlayer(p, u));
  },
  userMessage(p, type, data) {
    if (type !== 6 && type !== 5) return;
    const b = p.b;
    if (type === 6) {
      const m = pbDecode<{ ent?: number; msg?: string; params: string[] }>(data, SAY_TEXT2);
      const id = m.ent ? slotPlayer(p, m.ent - 1) : undefined;
      b.event({ type: 'chat', t: b.t, tick: b.tick, player: id, text: decodeText(new TextEncoder().encode(m.params[1] ?? '')), team: !/_All/.test(m.msg ?? '') || undefined });
    } else {
      const m = pbDecode<{ ent?: number; text?: string }>(data, SAY_TEXT);
      if (m.text) b.event({ type: 'text', t: b.t, tick: b.tick, text: m.text });
    }
  },
  beforeSample(p) {
    const b = p.b;
    collectItems(p, csgoWeapon, (slot) => slotPlayer(p, slot));
    for (let slot = 0; slot < p.maxClients; slot++) {
      const e = p.entities[slot + 1];
      if (!e || e.cls.name !== 'CCSPlayer') continue;
      const id = slotPlayer(p, slot);
      if (id === undefined) continue;
      applyPlayer(p, e, b.state(id));
    }
    for (const e of p.entities) {
      if (!e) continue;
      if (e.cls.name === 'CCSTeam') {
        const team = Number(e.v.team ?? 0);
        if (team === 2 || team === 3) {
          const name = String(e.v.clan || '');
          if (name) b.teamName(team, name);
          if (e.v.score !== undefined) b.score(team, Number(e.v.score));
        }
      }
    }
  },
};

function applyPlayer(p: Source1Parser, e: Entity, s: ReturnType<Source1Parser['b']['state']>): void {
  const v = e.v;
  const xy = v.xy as number[] | undefined;
  if (xy) { s.x = xy[0]!; s.y = xy[1]!; }
  const z = v.z as number | undefined;
  if (z !== undefined) s.z = z;
  s.pitch = Number(v.pitch ?? 0);
  s.yaw = Number(v.yaw ?? 0);
  s.hp = Number(v.hp ?? 0);
  s.armor = Number(v.armor ?? 0);
  s.money = Number(v.money ?? 0);
  s.team = (Number(v.team ?? 0) & 3) as TeamId;
  let f = s.flags & PF.Recorder;
  if (!e.dormant) f |= PF.Present;
  if (Number(v.life ?? 0) === 0 && s.hp > 0) f |= PF.Alive;
  if (v.helmet) f |= PF.Helmet;
  if (v.defuser) f |= PF.Defuser;
  if (Number(v.flash ?? 0) > 0.5) f |= PF.Flashed;
  if (Number(v.fflags ?? 0) & 2) f |= PF.Ducking;
    if (v.fflags !== undefined && !(Number(v.fflags) & 1)) f |= PF.Air;
  const wh = Number(v.weapon ?? 0x1fffff);
  const we = p.entities[wh & 0x7ff];
  if (we && (wh & 0x7ff) !== 0x7ff) {
    const def = Number(we.v.def ?? 0);
    s.weapon = (def ? itemDefName(def) : '') || weaponFromClass(we.cls.name);
    if (s.weapon === 'c4') f |= PF.Bomb;
  } else s.weapon = '';
  // carrying the bomb is shown even when the bomb is not the active weapon: find a C4 owned by this player
  s.flags = f;
}

export const csgoEngine: DemoEngine = createSource1Engine([csgoGame]);
export default { game: csgoGame, engine: csgoEngine };
