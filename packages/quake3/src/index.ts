/**
 * Quake III Arena and Team Arena (`.dm_66`, `.dm_67`, `.dm_68`) on the id Tech 3 engine layer: kills by means of
 * death, shots, weapons, red / blue teams and team scores. Team Arena (fs_game `missionpack`) has three more weapons
 * and means of death, which shift the numbers.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { quake3Engine } from '@gdrjs/quake3';
 *
 * const replay = parseDemo(bytes, [quake3Engine]);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { createIdTech3Engine, Q3_ITEMS, Q3_EVENTS, type IdTech3Game } from '@gdrjs/idtech3';

const BASE_MODS = [
  'unknown', 'shotgun', 'gauntlet', 'machinegun', 'grenade_launcher', 'grenade_launcher', 'rocket_launcher', 'rocket_launcher',
  'plasmagun', 'plasmagun', 'railgun', 'lightning', 'bfg', 'bfg', 'water', 'slime', 'lava', 'crush', 'telefrag', 'falling',
  'suicide', 'target_laser', 'trigger_hurt',
];
const WEAPONS = ['', 'gauntlet', 'machinegun', 'shotgun', 'grenade_launcher', 'rocket_launcher', 'lightning', 'railgun', 'plasmagun', 'bfg', 'grappling_hook'];

const common = {
  cs: { players: 544, scores1: 6, scores2: 7, levelStartTime: 21 },
  ev: { ...Q3_EVENTS, obituary: 60, fireWeapon: 23, itemPickup: 19 },
  csSounds: 288,
  items: Q3_ITEMS,
  teamGame: (gt: number) => gt >= 3,
};

/** Quake III Arena (baseq3 and mods built without MISSIONPACK) */
export const quake3Game: IdTech3Game = {
  ...common,
  id: 'quake3',
  title: 'Quake III Arena',
  match: (protocol, si) => (protocol >= 66 && protocol <= 68 ? ((si.fs_game ?? '').toLowerCase() === 'missionpack' ? 0.5 : 1) : 0),
  mods: [...BASE_MODS, 'grappling_hook'],
  weapons: WEAPONS,
  statArmor: 3,
  gametypes: ['ffa', 'tournament', 'single_player', 'tdm', 'ctf'],
};

/** Quake III Team Arena (fs_game missionpack): nailgun, prox launcher, chaingun, kamikaze */
export const teamArenaGame: IdTech3Game = {
  ...common,
  id: 'quake3ta',
  title: 'Quake III Team Arena',
  match: (protocol, si) => (protocol >= 66 && protocol <= 68 && (si.fs_game ?? '').toLowerCase() === 'missionpack' ? 1 : 0),
  mods: [...BASE_MODS, 'nailgun', 'chaingun', 'prox_launcher', 'kamikaze', 'juiced', 'grappling_hook'],
  weapons: [...WEAPONS, 'nailgun', 'prox_launcher', 'chaingun'],
  statArmor: 4,
  gametypes: ['ffa', 'tournament', 'single_player', 'tdm', 'ctf', '1fctf', 'obelisk', 'harvester'],
};

export const quake3Games: readonly IdTech3Game[] = [quake3Game, teamArenaGame];
export const quake3Engine: DemoEngine = createIdTech3Engine(quake3Games);
export default quake3Engine;
