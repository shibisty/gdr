import { describe, expect, it } from 'vitest';
import { quake3Game, teamArenaGame } from '@gdrjs/quake3';
import { readSample } from '@gdrjs/test-utils/samples';
import { parseDemo } from '@gdrjs/core';
import { quake3Engine } from '@gdrjs/quake3';

describe('Quake III game modules', () => {
  it('Team Arena by fs_game, base game otherwise', () => {
    expect(quake3Game.match(68, {})).toBe(1);
    expect(teamArenaGame.match(68, { fs_game: 'missionpack' })).toBe(1);
    expect(quake3Game.match(73, {})).toBe(0);
    expect(quake3Game.mods[23]).toBe('grappling_hook');
    expect(teamArenaGame.mods[28]).toBe('grappling_hook');
  });
  it('real dm_68 demo (when a sample is present)', () => {
    const data = readSample(/\.dm_6[678]$/);
    if (!data) return;
    const rep = parseDemo(data, [quake3Engine]);
    expect(rep.warnings).toEqual([]);
    expect(rep.players.length).toBeGreaterThan(0);
  });
});
