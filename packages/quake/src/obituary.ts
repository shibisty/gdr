// Death messages of Quake (id1 / QuakeWorld progs ClientObituary, the mission packs).

import { readObituary, type NameAt, type Obituary, type ObituaryTable } from '@gdrjs/core';

export const QUAKE_OBITUARIES: ObituaryTable = {
  withKiller: [
    [' was telefragged by ', '', 'telefrag'],
    [' was ax-murdered by ', '', 'axe'],
    [' was lead poisoned by ', '', 'shotgun'],
    [' chewed on ', "'s boomstick", 'super_shotgun'],
    [' ate 2 loads of ', "'s buckshot", 'super_shotgun'],
    [' was nailed by ', '', 'nailgun'],
    [' was punctured by ', '', 'super_nailgun'],
    [' eats ', "'s pineapple", 'grenade_launcher'],
    [' was gibbed by ', "'s grenade", 'grenade_launcher'],
    [' was brutalized by ', "'s quad rocket", 'rocket_launcher'],
    [' was smeared by ', "'s quad rocket", 'rocket_launcher'],
    [' rides ', "'s rocket", 'rocket_launcher'],
    [' was gibbed by ', "'s rocket", 'rocket_launcher'],
    [' accepts ', "'s shaft", 'lightning'],
    [' accepts ', "'s discharge", 'lightning'],
    [' was squished by ', '', 'squish'],
  ],
  killerFirst: [[' rips ', ' a new one', 'rocket_launcher'], [' squishes ', '', 'squish']],
  alone: [
    [' electrocutes himself', 'lightning'], [' tries to put the pin back in', 'grenade_launcher'], [' becomes bored with life', 'rocket_launcher'],
    [' discharges into the slime', 'lightning'], [' discharges into the lava', 'lightning'], [' discharges into the water', 'lightning'],
    [' sleeps with the fishes', 'water'], [' sucks it down', 'water'], [' gulped a load of slime', 'slime'], [" can't exist on slime alone", 'slime'],
    [' burst into flames', 'lava'], [' turned into hot slag', 'lava'], [' visits the Volcano God', 'lava'], [' blew up', 'explo_box'],
    [' fell to his death', 'falling'], [' cratered', 'falling'], [' was spiked', 'spikes'], [' was zapped', 'laser'], [' ate a lavaball', 'fireball'],
    [' tried to leave', 'changelevel'], [' was squished', 'squish'], [' died', 'world'],
  ],
  nouns: {
    hammer: 'mjolnir', bomb: 'proximity_gun', 'laser cannon': 'laser_cannon', 'plasma ball': 'plasma_gun', 'multi-rocket': 'multi_rocket',
    'multi-grenade': 'multi_grenade', 'lava nails': 'lava_nailgun', boomstick: 'super_shotgun', buckshot: 'super_shotgun', rocket: 'rocket_launcher',
    grenade: 'grenade_launcher', pineapple: 'grenade_launcher', shaft: 'lightning', discharge: 'lightning', 'quad rocket': 'rocket_launcher',
  },
};

export type { Obituary };
export const obituary = (text: string, from: number, nameAt: NameAt): Obituary | null => readObituary(text, from, nameAt, QUAKE_OBITUARIES);
