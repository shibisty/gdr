// Death messages of Quake II (game/p_client.c ClientObituary and the mission packs).

import type { ObituaryTable } from '@gdrjs/core';

export const QUAKE2_OBITUARIES: ObituaryTable = {
  withKiller: [
    [' was blasted by ', '', 'blaster'], [' was gunned down by ', '', 'shotgun'], [' was blown away by ', "'s super shotgun", 'super_shotgun'],
    [' was machinegunned by ', '', 'machinegun'], [' was cut in half by ', "'s chaingun", 'chaingun'], [' was popped by ', "'s grenade", 'grenade_launcher'],
    [' was shredded by ', "'s shrapnel", 'grenade_launcher'], [' ate ', "'s rocket", 'rocket_launcher'], [' almost dodged ', "'s rocket", 'rocket_launcher'],
    [' was melted by ', "'s hyperblaster", 'hyperblaster'], [' was railed by ', '', 'railgun'], [' saw the pretty lights from ', "'s BFG", 'bfg'],
    [' was disintegrated by ', "'s BFG blast", 'bfg'], [" couldn't hide from ", "'s BFG", 'bfg'], [' caught ', "'s handgrenade", 'hand_grenade'],
    [" didn't see ", "'s handgrenade", 'hand_grenade'], [' feels ', "'s pain", 'hand_grenade'], [' tried to invade ', "'s personal space", 'telefrag'],
  ],
  alone: [
    [' suicides', 'suicide'], [' cratered', 'falling'], [' was squished', 'crush'], [' sank like a rock', 'water'], [' melted', 'slime'],
    [' does a back flip into the lava', 'lava'], [' blew up', 'explosive'], [' found a way out', 'exit'], [' saw the light', 'target_laser'],
    [' got blasted', 'target_blaster'], [' was in the wrong place', 'trigger_hurt'], [' tried to put the pin back in', 'hand_grenade'],
    [' tripped on its own grenade', 'grenade_launcher'], [' tripped on her own grenade', 'grenade_launcher'], [' tripped on his own grenade', 'grenade_launcher'],
    [' blew itself up', 'rocket_launcher'], [' blew herself up', 'rocket_launcher'], [' blew himself up', 'rocket_launcher'],
    [' should have used a smaller gun', 'bfg'], [' killed itself', 'suicide'], [' killed herself', 'suicide'], [' killed himself', 'suicide'], [' died', 'world'],
  ],
  nouns: {
    'super shotgun': 'super_shotgun', chaingun: 'chaingun', grenade: 'grenade_launcher', shrapnel: 'grenade_launcher', rocket: 'rocket_launcher',
    hyperblaster: 'hyperblaster', bfg: 'bfg', 'bfg blast': 'bfg', handgrenade: 'hand_grenade', 'ion ripper': 'ionripper', phalanx: 'phalanx',
    trap: 'trap', 'etf rifle': 'etf_rifle', 'disruptor': 'disruptor', 'heat beam': 'plasma_beam', 'tesla mine': 'tesla', 'prox mine': 'prox_launcher',
  },
};
