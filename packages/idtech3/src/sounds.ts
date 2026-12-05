// What the id Tech 3 client plays for the game events (cgame cg_event.c, cg_weapons.c): the sample files are the same in
// Quake III, Team Arena and Quake Live (sound/… in the pk3 files). '*' sounds are the player model's own
// (sound/player/<model>/…).

/** weapon → the sound of a shot (flashSound) */
export const FIRE_SOUND: Readonly<Record<string, string>> = {
  gauntlet: 'sound/weapons/melee/fstatck.wav',
  machinegun: 'sound/weapons/machinegun/machgf1b.wav',
  shotgun: 'sound/weapons/shotgun/sshotf1b.wav',
  grenade_launcher: 'sound/weapons/grenade/grenlf1a.wav',
  rocket_launcher: 'sound/weapons/rocket/rocklf1a.wav',
  lightning: 'sound/weapons/lightning/lg_fire.wav',
  railgun: 'sound/weapons/railgun/railgf1a.wav',
  plasmagun: 'sound/weapons/plasma/hyprbf1a.wav',
  bfg: 'sound/weapons/bfg/bfg_fire.wav',
  nailgun: 'sound/weapons/nailgun/wnalfire.wav',
  prox_launcher: 'sound/weapons/proxmine/wstbfire.wav',
  chaingun: 'sound/weapons/vulcan/vulcanf1b.wav',
  heavy_machinegun: 'sound/weapons/hmg/machgf1b.wav',
};

/** weapon → the sound of its projectile hitting (CG_MissileHitWall) */
export const IMPACT_SOUND: Readonly<Record<string, string>> = {
  rocket_launcher: 'sound/weapons/rocket/rocklx1a.wav',
  grenade_launcher: 'sound/weapons/rocket/rocklx1a.wav',
  prox_launcher: 'sound/weapons/rocket/rocklx1a.wav',
  bfg: 'sound/weapons/rocket/rocklx1a.wav',
  plasmagun: 'sound/weapons/plasma/plasmx1a.wav',
  railgun: 'sound/weapons/plasma/plasmx1a.wav',
  nailgun: 'sound/weapons/nailgun/wnalimpd.wav',
};

/** the event kinds the parser knows sounds or pictures for */
export type EvKind =
  | 'footstep' | 'footstepMetal' | 'fallShort' | 'fallMedium' | 'fallFar' | 'jumpPad' | 'jump' | 'itemPickup' | 'globalItemPickup'
  | 'fireWeapon' | 'itemRespawn' | 'teleportIn' | 'teleportOut' | 'grenadeBounce' | 'generalSound' | 'globalSound'
  | 'globalTeamSound' | 'bulletHitFlesh' | 'bulletHitWall' | 'missileHit' | 'missileMiss' | 'missileMissMetal' | 'railTrail'
  | 'shotgun' | 'pain' | 'death1' | 'death2' | 'death3' | 'obituary' | 'gibPlayer' | 'noAmmo' | 'changeWeapon';

/** entity_event_t of Quake III and Team Arena (bg_public.h, 1.32) */
export const Q3_EVENTS: Readonly<Partial<Record<EvKind, number>>> = {
  footstep: 1, footstepMetal: 2, fallShort: 10, fallMedium: 11, fallFar: 12, jumpPad: 13, jump: 14, itemPickup: 19,
  globalItemPickup: 20, noAmmo: 21, changeWeapon: 22, fireWeapon: 23, itemRespawn: 40, teleportIn: 42, teleportOut: 43,
  grenadeBounce: 44, generalSound: 45, globalSound: 46, globalTeamSound: 47, bulletHitFlesh: 48, bulletHitWall: 49,
  missileHit: 50, missileMiss: 51, missileMissMetal: 52, railTrail: 53, shotgun: 54, pain: 56, death1: 57, death2: 58,
  death3: 59, obituary: 60, gibPlayer: 64,
};

/** entity_event_t of Quake Live (wolfcamql bg_public.h) */
export const QL_EVENTS: Readonly<Partial<Record<EvKind, number>>> = {
  footstep: 1, footstepMetal: 2, fallShort: 6, fallMedium: 7, fallFar: 8, jumpPad: 9, jump: 10, itemPickup: 15,
  globalItemPickup: 16, noAmmo: 17, changeWeapon: 18, fireWeapon: 20, itemRespawn: 37, teleportIn: 39, teleportOut: 40,
  grenadeBounce: 41, generalSound: 42, globalSound: 43, globalTeamSound: 44, bulletHitFlesh: 45, bulletHitWall: 46,
  missileHit: 47, missileMiss: 48, missileMissMetal: 49, railTrail: 50, shotgun: 51, pain: 53, death1: 54, death2: 55,
  death3: 56, obituary: 58, gibPlayer: 63,
};

/** the plain sound of an event kind (null: none or it depends on the event) */
export const EVENT_SOUND: Readonly<Partial<Record<EvKind, string>>> = {
  fallShort: 'sound/player/land1.wav', fallMedium: '*fall1.wav', fallFar: '*fall1.wav', jumpPad: 'sound/world/jumppad.wav',
  jump: '*jump1.wav', itemPickup: 'sound/misc/w_pkup.wav', itemRespawn: 'sound/items/respawn1.wav',
  teleportIn: 'sound/world/telein.wav', teleportOut: 'sound/world/teleout.wav', grenadeBounce: 'sound/weapons/grenade/hgrenb1a.wav',
  death1: '*death1.wav', death2: '*death2.wav', death3: '*death3.wav', gibPlayer: 'sound/player/gibsplt1.wav',
  noAmmo: 'sound/weapons/noammo.wav', changeWeapon: 'sound/weapons/change.wav',
};

/** bg_itemlist of Quake III (index 0 is none): item class names */
export const Q3_ITEMS: readonly string[] = ['', 'item_armor_shard', 'item_armor_combat', 'item_armor_body', 'item_health_small', 'item_health',
  'item_health_large', 'item_health_mega', 'weapon_gauntlet', 'weapon_shotgun', 'weapon_machinegun', 'weapon_grenadelauncher',
  'weapon_rocketlauncher', 'weapon_lightning', 'weapon_railgun', 'weapon_plasmagun', 'weapon_bfg', 'weapon_grapplinghook', 'ammo_shells',
  'ammo_bullets', 'ammo_grenades', 'ammo_cells', 'ammo_lightning', 'ammo_rockets', 'ammo_slugs', 'ammo_bfg', 'holdable_teleporter',
  'holdable_medkit', 'item_quad', 'item_enviro', 'item_haste', 'item_invis', 'item_regen', 'item_flight', 'team_CTF_redflag',
  'team_CTF_blueflag', 'holdable_kamikaze', 'holdable_portal', 'holdable_invulnerability', 'ammo_nails', 'ammo_mines', 'ammo_belt',
  'item_scout', 'item_guard', 'item_doubler', 'item_ammoregen', 'team_CTF_neutralflag', 'item_redcube', 'item_bluecube', 'weapon_nailgun',
  'weapon_prox_launcher', 'weapon_chaingun'];

/** bg_itemlist of Quake Live (wolfcamql bg_itemlistQldm91): a green armour after the red one */
export const QL_ITEMS: readonly string[] = ['', 'item_armor_shard', 'item_armor_combat', 'item_armor_body', 'item_armor_jacket',
  'item_health_small', 'item_health', 'item_health_large', 'item_health_mega', 'weapon_gauntlet', 'weapon_shotgun', 'weapon_machinegun',
  'weapon_grenadelauncher', 'weapon_rocketlauncher', 'weapon_lightning', 'weapon_railgun', 'weapon_plasmagun', 'weapon_bfg',
  'weapon_grapplinghook', 'ammo_shells', 'ammo_bullets', 'ammo_grenades', 'ammo_cells', 'ammo_lightning', 'ammo_rockets', 'ammo_slugs',
  'ammo_bfg', 'holdable_teleporter', 'holdable_medkit', 'item_quad', 'item_enviro', 'item_haste', 'item_invis', 'item_regen', 'item_flight',
  'team_CTF_redflag', 'team_CTF_blueflag', 'holdable_kamikaze', 'holdable_portal', 'holdable_invulnerability', 'ammo_nails', 'ammo_mines',
  'ammo_belt', 'item_scout', 'item_guard', 'item_doubler', 'item_armorregen', 'team_CTF_neutralflag', 'item_redcube', 'item_bluecube',
  'weapon_nailgun', 'weapon_prox_launcher', 'weapon_chaingun', 'item_spawnarmor', 'weapon_hmg', 'ammo_hmg', 'ammo_pack'];

/** an item class name → the name the replay uses (the same in all Quake games) */
export function itemName(cls: string): string {
  const m: Record<string, string> = {
    item_armor_shard: 'shard', item_armor_jacket: 'green_armor', item_armor_combat: 'yellow_armor', item_armor_body: 'red_armor',
    item_health_small: 'health', item_health: 'health', item_health_large: 'health', item_health_mega: 'mega_health', item_quad: 'quad',
    item_enviro: 'battle_suit', item_haste: 'haste', item_invis: 'invisibility', item_regen: 'regeneration', item_flight: 'flight',
  };
  if (m[cls]) return m[cls]!;
  if (cls.startsWith('weapon_')) return 'weapon';
  if (cls.startsWith('ammo_')) return 'ammo';
  return cls.replace(/^(item|holdable|team)_/, '').toLowerCase();
}
