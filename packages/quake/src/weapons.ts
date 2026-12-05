// What Quake's weapons sound like and fire (id1 weapons.qc; the same in QuakeWorld): the weapon sound of a shot, and the
// models of the projectiles.

/** weapon sounds (sound/…) → the weapon that made the shot */
export const SHOT_SOUNDS: Readonly<Record<string, string>> = {
  'weapons/ax1.wav': 'axe',
  'weapons/guncock.wav': 'shotgun',
  'weapons/shotgn2.wav': 'super_shotgun',
  'weapons/rocket1i.wav': 'nailgun',
  'weapons/spike2.wav': 'super_nailgun',
  'weapons/grenade.wav': 'grenade_launcher',
  'weapons/sgun1.wav': 'rocket_launcher',
  'weapons/lstart.wav': 'lightning',
  // mission packs
  'plasma/fire.wav': 'plasma_gun',
  'hipweap/laserg.wav': 'laser_cannon',
  'hipweap/proxbomb.wav': 'proximity_gun',
  'hipweap/mjolslap.wav': 'mjolnir',
};

/** projectile models → the weapon that fired them */
export const MISSILE_MODELS: Readonly<Record<string, string>> = {
  'progs/missile.mdl': 'rocket_launcher',
  'progs/grenade.mdl': 'grenade_launcher',
  'progs/spike.mdl': 'nailgun',
  'progs/s_spike.mdl': 'super_nailgun',
  'progs/lspike.mdl': 'lava_nailgun',
  'progs/plasma.mdl': 'plasma_gun',
  'progs/lasrspik.mdl': 'laser_cannon',
  'progs/proxbomb.mdl': 'proximity_gun',
};

/** weapons whose shots hit at once (their tracers go to the impact puffs of the same frame) */
export const HITSCAN = new Set(['shotgun', 'super_shotgun']);

/**
 * item sounds (items.qc) → the item picked up; all three armours sound the same (the armour value tells them apart:
 * 100 green, 150 yellow, 200 red)
 */
export const PICKUP_SOUNDS: Readonly<Record<string, string>> = {
  'items/armor1.wav': 'armor',
  'items/r_item2.wav': 'mega_health',
  'items/health1.wav': 'health',
  'items/r_item1.wav': 'health',
  'items/damage.wav': 'quad',
  'items/protect.wav': 'pentagram',
  'items/inv1.wav': 'ring',
  'items/suit.wav': 'biosuit',
  'weapons/pkup.wav': 'weapon',
  'weapons/lock4.wav': 'ammo',
};

/** the armour by the value right after picking it up */
export const armorName = (v: number): string => (v >= 190 ? 'red_armor' : v >= 140 ? 'yellow_armor' : v >= 90 ? 'green_armor' : 'armor');

/** the items bits (STAT_ITEMS, defs.qc IT_*) → what the player carries: weapons, the armour, powerups */
const ITEM_BITS: [number, string][] = [
  [4096, 'axe'], [1, 'shotgun'], [2, 'super_shotgun'], [4, 'nailgun'], [8, 'super_nailgun'], [16, 'grenade_launcher'],
  [32, 'rocket_launcher'], [64, 'lightning'], [8192, 'green_armor'], [16384, 'yellow_armor'], [32768, 'red_armor'],
  [131072, 'silver_key'], [262144, 'gold_key'], [524288, 'ring'], [1048576, 'pentagram'], [2097152, 'biosuit'], [4194304, 'quad'],
];
export function itemsOf(bits: number): string[] {
  const out: string[] = [];
  for (const [b, n] of ITEM_BITS) if (bits & b) out.push(n);
  return out;
}
