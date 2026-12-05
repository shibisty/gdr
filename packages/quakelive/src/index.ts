/**
 * Quake Live (`.dm_73`, `.dm_90`, `.dm_91`) on the id Tech 3 engine layer: kills by means of death (heavy machine gun,
 * railgun headshots), shots, weapons, health and armour of every player (protocol 91), teams and team scores, and the
 * Quake Live game types (clan arena, freeze tag, race…).
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { quakeLiveEngine } from '@gdrjs/quakelive';
 *
 * const replay = parseDemo(bytes, [quakeLiveEngine]);
 * ```
 * @module
 */

import type { DemoEngine } from '@gdrjs/core';
import { createIdTech3Engine, QL_ITEMS, QL_EVENTS, type IdTech3Game } from '@gdrjs/idtech3';

export const quakeLiveGame: IdTech3Game = {
  id: 'quakelive',
  title: 'Quake Live',
  match: (protocol) => (protocol >= 73 ? 1 : 0),
  cs: { players: 529, scores1: 6, scores2: 7, levelStartTime: 13 },
  // obituary 58 (wolfcamql bg_public.h: 57 is EV_DROWN)
  ev: { ...QL_EVENTS, obituary: 58, fireWeapon: 20, itemPickup: 15 },
  csSounds: 273,
  items: QL_ITEMS,
  mods: [
    'unknown', 'shotgun', 'gauntlet', 'machinegun', 'grenade_launcher', 'grenade_launcher', 'rocket_launcher', 'rocket_launcher',
    'plasmagun', 'plasmagun', 'railgun', 'lightning', 'bfg', 'bfg', 'water', 'slime', 'lava', 'crush', 'telefrag', 'falling',
    'suicide', 'target_laser', 'trigger_hurt', 'nailgun', 'chaingun', 'prox_launcher', 'kamikaze', 'juiced', 'grappling_hook',
    'switch_teams', 'thaw', 'lightning_discharge', 'heavy_machinegun', 'railgun_headshot',
  ],
  weapons: ['', 'gauntlet', 'machinegun', 'shotgun', 'grenade_launcher', 'rocket_launcher', 'lightning', 'railgun', 'plasmagun', 'bfg', 'grappling_hook', 'nailgun', 'prox_launcher', 'chaingun', 'heavy_machinegun'],
  statArmor: 4,
  gametypes: ['ffa', 'duel', 'race', 'tdm', 'ca', 'ctf', '1fctf', 'obelisk', 'harvester', 'freezetag', 'domination', 'ad', 'rr'],
  teamGame: (gt) => gt >= 3 && gt !== 2,
};

export const quakeLiveEngine: DemoEngine = createIdTech3Engine([quakeLiveGame]);
export default quakeLiveEngine;
