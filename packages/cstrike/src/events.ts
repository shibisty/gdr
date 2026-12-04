// Game events of Counter-Strike on the Source engines (CS:S, CS:GO, CS2 share names and keys).

import { PF, type ReplayBuilder, type TeamId, type Vec3 } from '@gdrjs/core';
import { roundEndReason, weaponName } from './weapons';

export type PlayerResolver = (userid: unknown) => number | undefined;

const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : typeof v === 'boolean' ? Number(v) : Number(v ?? 0));
const pos = (d: Record<string, unknown>): Vec3 => [num(d.x), num(d.y), num(d.z)];

const GRENADES: Record<string, 'he' | 'flash' | 'smoke' | 'molotov' | 'decoy'> = {
  hegrenade_detonate: 'he', flashbang_detonate: 'flash', smokegrenade_detonate: 'smoke', inferno_startburn: 'molotov', decoy_started: 'decoy',
};

/** apply a CS game event; returns true if it was recognized */
export function csGameEvent(b: ReplayBuilder, name: string, d: Record<string, unknown>, player: PlayerResolver): boolean {
  switch (name) {
    case 'weapon_fire': {
      const id = player(d.userid);
      const w = weaponName(String(d.weapon ?? ''));
      // grenade throws and the bomb are not shots
      if (!w || /grenade|flashbang|molotov|decoy|^c4$|incgrenade/.test(w)) return true;
      b.event({ type: 'shot', t: b.t, tick: b.tick, player: id, weapon: w === 'm4a1' && d.silenced ? 'm4a1_s' : w === 'usp_s' && d.silenced === false ? 'usp' : w, pos: b.pos(id) });
      return true;
    }
    case 'player_death': {
      const victim = player(d.userid);
      if (victim === undefined) return true;
      const killer = d.attacker !== undefined ? player(d.attacker) : undefined; // CS2: slot 0 is a valid user id
      const assister = d.assister !== undefined ? player(d.assister) : undefined;
      b.kill(victim, killer, weaponName(String(d.weapon ?? 'world') || 'world'), {
        headshot: !!d.headshot || undefined,
        assister: assister !== killer ? assister : undefined,
        penetrated: num(d.penetrated) || undefined,
        noscope: !!d.noscope || undefined,
        smoke: !!d.thrusmoke || undefined,
        blind: !!d.attackerblind || undefined,
      });
      return true;
    }
    case 'round_start': b.roundStart(); return true;
    case 'round_freeze_end': b.freezeEnd(); return true;
    case 'round_end': {
      const reason = num(d.reason);
      if (reason === 16) return true; // "game commencing" — not a real round
      b.roundEnd(num(d.winner) as TeamId, roundEndReason(reason));
      return true;
    }
    case 'bomb_planted': case 'bomb_defused': case 'bomb_exploded': case 'bomb_dropped': case 'bomb_pickup': case 'bomb_beginplant': case 'bomb_begindefuse': {
      const action = ({ bomb_planted: 'planted', bomb_defused: 'defused', bomb_exploded: 'exploded', bomb_dropped: 'dropped', bomb_pickup: 'pickup', bomb_beginplant: 'begin_plant', bomb_begindefuse: 'begin_defuse' } as const)[name];
      const p = player(d.userid);
      b.event({ type: 'bomb', action, t: b.t, tick: b.tick, player: p, pos: b.pos(p) });
      return true;
    }
    case 'hegrenade_detonate': case 'flashbang_detonate': case 'smokegrenade_detonate': case 'inferno_startburn': case 'decoy_started': {
      b.event({ type: 'grenade', kind: GRENADES[name]!, t: b.t, tick: b.tick, player: player(d.userid), pos: pos(d) });
      return true;
    }
    case 'player_blind': {
      const v = player(d.userid);
      const dur = num(d.blind_duration);
      if (v === undefined || !(dur > 0)) return true;
      b.event({ type: 'blind', t: b.t, tick: b.tick, player: v, attacker: d.attacker !== undefined ? player(d.attacker) : undefined, duration: dur });
      return true;
    }
    case 'player_hurt': {
      const v = player(d.userid);
      if (v === undefined) return true;
      b.event({ type: 'hurt', t: b.t, tick: b.tick, victim: v, attacker: d.attacker !== undefined ? player(d.attacker) : undefined, damage: num(d.dmg_health), weapon: d.weapon ? weaponName(String(d.weapon)) : undefined });
      return true;
    }
    case 'player_disconnect': {
      const p = player(d.userid);
      if (p !== undefined) {
        b.event({ type: 'player', action: 'disconnect', t: b.t, tick: b.tick, player: p, text: d.reason ? String(d.reason) : undefined });
        b.state(p).flags = 0;
      }
      return true;
    }
    case 'player_team': {
      const p = player(d.userid);
      if (p !== undefined && !d.disconnect) b.event({ type: 'player', action: 'team', t: b.t, tick: b.tick, player: p, team: num(d.team) as TeamId });
      return true;
    }
    case 'player_spawn': {
      const p = player(d.userid);
      if (p !== undefined) b.state(p).flags |= PF.Alive;
      return true;
    }
    case 'player_chat': {
      b.event({ type: 'chat', t: b.t, tick: b.tick, player: player(d.userid), text: String(d.text ?? ''), team: !!d.teamonly || undefined });
      return true;
    }
    default: return false;
  }
}
