// Fallback for other Source games (TF2, HL2DM, Portal, DoD:S…): players' positions, health, teams and kills.

import { PF, type TeamId } from '@gdrjs/core';
import type { Source1Game } from '../parser';
import { registerPlayer, slotPlayer, userPlayer } from '../players';

const ORIGIN_RE = /(^|\.)m_vecOrigin$/;
const Z_RE = /(^|\.)m_vecOrigin\[2\]$/;
const EYE0_RE = /(^|\.)m_angEyeAngles\[0\]$/;
const EYE1_RE = /(^|\.)m_angEyeAngles\[1\]$/;

export const genericSourceGame: Source1Game = {
  id: 'source',
  dirs: ['*'],
  watch(cls) {
    if (!/Player$/.test(cls.name) || cls.name === 'CBasePlayer') return null;
    const out: Record<string, string> = { m_iHealth: 'hp', m_iTeamNum: 'team', m_lifeState: 'life' };
    for (const f of cls.props) {
      if (ORIGIN_RE.test(f.name)) out[f.name] = 'o';
      else if (Z_RE.test(f.name)) out[f.name] = 'z';
      else if (EYE0_RE.test(f.name)) out[f.name] = 'pitch';
      else if (EYE1_RE.test(f.name)) out[f.name] = 'yaw';
    }
    return out;
  },
  playerInfo(p, slot, info) { registerPlayer(p, slot, info); },
  gameEvent(p, name, d) {
    // the events every Source game has: deaths and chat
    if (name === 'player_death') {
      const victim = userPlayer(p, d.userid);
      if (victim !== undefined) p.b.kill(victim, d.attacker !== undefined ? userPlayer(p, d.attacker) : undefined, String(d.weapon ?? 'world') || 'world');
    }
  },
  beforeSample(p) {
    for (let slot = 0; slot < p.maxClients; slot++) {
      const e = p.entities[slot + 1];
      if (!e || !/Player$/.test(e.cls.name)) continue;
      const id = slotPlayer(p, slot);
      if (id === undefined) continue;
      const s = p.b.state(id), v = e.v;
      const o = v.o as number[] | undefined;
      if (o) { s.x = o[0]!; s.y = o[1]!; s.z = o.length > 2 ? o[2]! : Number(v.z ?? s.z); }
      s.pitch = Number(v.pitch ?? 0); s.yaw = Number(v.yaw ?? 0);
      s.hp = Number(v.hp ?? 0);
      const team = Number(v.team ?? 0);
      s.team = (team === 2 || team === 3 ? team : team === 1 ? 1 : 0) as TeamId;
      let f = e.dormant ? 0 : PF.Present;
      if (Number(v.life ?? 0) === 0 && s.hp > 0) f |= PF.Alive;
      s.flags = f;
    }
  },
};
