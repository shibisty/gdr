// Weapon ids of different games → common short names used by the viewer (icons, kill feed).

export type WeaponKind = 'pistol' | 'smg' | 'rifle' | 'sniper' | 'shotgun' | 'mg' | 'knife' | 'grenade' | 'bomb' | 'world' | 'other';

const ALIASES: Record<string, string> = {
  // GoldSrc names
  d3au1: 'g3sg1', mp5navy: 'mp5', '228compact': 'p228', km45: 'usp', '9x19mm': 'glock', nighthawk: 'deagle',
  glock18: 'glock', hegrenade: 'hegrenade', grenade: 'hegrenade', worldspawn: 'world', trigger_hurt: 'world',
  // Source / CS2 class-ish names
  knife_t: 'knife', knife_ct: 'knife', bayonet: 'knife', knifegg: 'knife', knife_default_ct: 'knife', knife_default_t: 'knife',
  usp_silencer: 'usp_s', m4a1_silencer: 'm4a1_s', inferno: 'molotov', incgrenade: 'incgrenade',
  planted_c4: 'c4', c4: 'c4', taser: 'zeus',
};

const KINDS: Record<string, WeaponKind> = {
  glock: 'pistol', usp: 'pistol', usp_s: 'pistol', p228: 'pistol', p250: 'pistol', deagle: 'pistol', elite: 'pistol', fiveseven: 'pistol',
  hkp2000: 'pistol', tec9: 'pistol', cz75a: 'pistol', revolver: 'pistol', zeus: 'other',
  mac10: 'smg', tmp: 'smg', mp5: 'smg', mp5sd: 'smg', ump45: 'smg', p90: 'smg', mp7: 'smg', mp9: 'smg', bizon: 'smg',
  galil: 'rifle', galilar: 'rifle', famas: 'rifle', ak47: 'rifle', m4a1: 'rifle', m4a1_s: 'rifle', sg552: 'rifle', sg553: 'rifle', sg556: 'rifle', aug: 'rifle',
  scout: 'sniper', ssg08: 'sniper', awp: 'sniper', g3sg1: 'sniper', sg550: 'sniper', scar20: 'sniper',
  m3: 'shotgun', xm1014: 'shotgun', nova: 'shotgun', mag7: 'shotgun', sawedoff: 'shotgun',
  m249: 'mg', negev: 'mg',
  knife: 'knife',
  hegrenade: 'grenade', flashbang: 'grenade', smokegrenade: 'grenade', molotov: 'grenade', incgrenade: 'grenade', decoy: 'grenade',
  c4: 'bomb', world: 'world',
};

/** normalized weapon id: "weapon_ak47" → "ak47" */
export function weaponName(raw: string): string {
  let s = raw.toLowerCase().trim();
  if (s.startsWith('weapon_')) s = s.slice(7);
  if (s.startsWith('item_')) s = s.slice(5);
  if (s.startsWith('knife') || s.startsWith('bayonet')) return 'knife';
  return ALIASES[s] ?? s;
}

export function weaponKind(name: string): WeaponKind {
  return KINDS[weaponName(name)] ?? 'other';
}

/** CS:GO / CS2 item definition indices of weapons */
const ITEM_DEFS: Record<number, string> = {
  1: 'deagle', 2: 'elite', 3: 'fiveseven', 4: 'glock', 7: 'ak47', 8: 'aug', 9: 'awp', 10: 'famas', 11: 'g3sg1', 13: 'galilar',
  14: 'm249', 16: 'm4a1', 17: 'mac10', 19: 'p90', 20: 'repulsor', 23: 'mp5sd', 24: 'ump45', 25: 'xm1014', 26: 'bizon', 27: 'mag7', 28: 'negev',
  29: 'sawedoff', 30: 'tec9', 31: 'zeus', 32: 'hkp2000', 33: 'mp7', 34: 'mp9', 35: 'nova', 36: 'p250', 37: 'shield', 38: 'scar20',
  39: 'sg556', 40: 'ssg08', 41: 'knife', 42: 'knife', 43: 'flashbang', 44: 'hegrenade', 45: 'smokegrenade', 46: 'molotov',
  47: 'decoy', 48: 'incgrenade', 49: 'c4', 50: 'kevlar', 51: 'assaultsuit', 52: 'heavyassaultsuit', 55: 'defuser', 57: 'healthshot',
  59: 'knife', 60: 'm4a1_s', 61: 'usp_s', 63: 'cz75a', 64: 'revolver', 68: 'tagrenade', 69: 'fists', 70: 'breachcharge', 72: 'tablet',
  74: 'melee', 75: 'axe', 76: 'hammer', 78: 'spanner', 80: 'knife', 81: 'firebomb', 82: 'diversion', 83: 'fraggrenade', 84: 'snowball', 85: 'bumpmine',
};

export function itemDefName(def: number): string {
  if (def >= 500 && def < 600) return 'knife';
  return ITEM_DEFS[def] ?? '';
}

/** CS:GO / CS2 round end reasons (game event round_end.reason) */
const ROUND_REASONS: Record<number, string> = {
  1: 'bomb_exploded', 2: 'vip_escaped', 3: 'vip_killed', 4: 'ter_escaped', 5: 'cts_prevent_escape', 6: 'escape_neutralized',
  7: 'bomb_defused', 8: 'ct_win', 9: 'ter_win', 10: 'draw', 11: 'hostages_rescued', 12: 'target_saved', 13: 'hostages_not_rescued',
  14: 'ter_not_escaped', 15: 'vip_not_escaped', 16: 'game_start', 17: 't_surrender', 18: 'ct_surrender', 19: 't_planted', 20: 'cts_reached_hostage',
};

export function roundEndReason(n: number): string { return ROUND_REASONS[n] ?? String(n); }
