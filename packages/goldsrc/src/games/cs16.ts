/**
 * Counter-Strike 1.6 / Condition Zero on GoldSrc: user messages → kills, rounds, teams, money, the bomb, chat; thrown
 * grenades and weapons on the ground from entities; shots from svc_event and sounds.
 *
 * @example
 * ```ts
 * import { parseDemo } from '@gdrjs/core';
 * import { cs16Engine } from '@gdrjs/goldsrc/cs16';
 *
 * const replay = parseDemo(bytes, [cs16Engine]);
 * ```
 * @module
 */

import { PF, weaponName, type ByteReader, type GrenadeKind, type TeamId, type DemoEngine } from '@gdrjs/core';
import { createGoldSrcEngine } from '../engine';
import type { GoldSrcGame, GoldSrcParser } from '../parser';

const TEAMS: Record<string, TeamId> = { TERRORIST: 2, CT: 3, SPECTATOR: 1, UNASSIGNED: 0 };

/** TextMsg / SendAudio → round result */
const ROUND_END: Record<string, [TeamId, string]> = {
  '#Terrorists_Win': [2, 'ter_win'], '#CTs_Win': [3, 'ct_win'], '#Round_Draw': [0, 'draw'],
  '#Target_Bombed': [2, 'bomb_exploded'], '#Bomb_Defused': [3, 'bomb_defused'], '#Target_Saved': [3, 'target_saved'],
  '#All_Hostages_Rescued': [3, 'hostages_rescued'], '#Hostages_Not_Rescued': [2, 'hostages_not_rescued'],
  '#VIP_Escaped': [3, 'vip_escaped'], '#VIP_Assassinated': [2, 'vip_killed'], '#VIP_Not_Escaped': [2, 'vip_not_escaped'],
  '#Terrorists_Escaped': [2, 'ter_escaped'], '#CTs_PreventEscape': [3, 'cts_prevent_escape'],
  '#Escaping_Terrorists_Neutralized': [3, 'escape_neutralized'], '#Terrorists_Not_Escaped': [3, 'ter_not_escaped'],
};
const AUDIO_END: Record<string, TeamId> = { '%!MRAD_terwin': 2, '%!MRAD_ctwin': 3, '%!MRAD_rounddraw': 0 };

interface CsState { lastEnd: number; restart: boolean; bombCarrier: number | undefined; freezeUntil: number; open: Set<string> }

const THROWN: Record<string, GrenadeKind> = { hegrenade: 'he', flashbang: 'flash', smokegrenade: 'smoke' };
/** world models that are not weapons to show on the ground (bomb: shown by events; ammo boxes) */
const NOT_ITEMS = /^(c4|backpack|\w*clip|\w*ammo\w*|shield|kevlar|assault|battery|medkit)$/;

/**
 * Entities with "models/w_*.mdl": thrown grenades fly with MOVETYPE_BOUNCE (10), weapons on the ground
 * (weaponbox, armoury_entity) lie with MOVETYPE_TOSS (6). HLTV demos carry no inventories.
 */
function collectEntities(p: GoldSrcParser, s: CsState): void {
  const b = p.b, seen = new Set<string>(), due = b.due(p.time);
  for (const [num, e] of p.ents) {
    const model = p.models[Number(e.modelindex ?? 0)] ?? '';
    const m = /models\/w_(\w+)\.mdl$/i.exec(model);
    if (!m) continue;
    const raw = m[1]!.toLowerCase();
    const x = Number(e['origin[0]'] ?? 0), y = Number(e['origin[1]'] ?? 0), z = Number(e['origin[2]'] ?? 0);
    if (Number(e.movetype ?? 0) === 10 && THROWN[raw]) {
      const key = `p${num}:${e.modelindex}`;
      seen.add(key);
      const owner = Number(e.owner ?? 0);
      b.projectile(key, THROWN[raw]!, owner >= 1 && owner <= p.maxClients ? p.slotPlayer(owner - 1) : undefined, x, y, z);
    } else if (due) {
      const name = raw === 'thighpack' ? 'defuser' : weaponName(raw);
      if (NOT_ITEMS.test(raw)) continue;
      const key = `w${num}:${e.modelindex}`;
      seen.add(key);
      b.groundItem(key, name, x, y, z);
    }
  }
  for (const k of s.open) {
    if (seen.has(k)) continue;
    if (k.startsWith('p')) b.projectileGone(k);
    else if (due) b.groundItemGone(k); else { seen.add(k); }
  }
  s.open = seen;
}
const st = new WeakMap<GoldSrcParser, CsState>();
const S = (p: GoldSrcParser): CsState => {
  let s = st.get(p);
  if (!s) { s = { lastEnd: -1e9, restart: false, bombCarrier: undefined, freezeUntil: 0, open: new Set() }; st.set(p, s); }
  return s;
};

function strings(r: ByteReader): string[] {
  const out: string[] = [];
  while (r.left > 0) out.push(r.cstring());
  return out;
}

/** the same bomb event was already added a moment ago (TextMsg, SendAudio and BombDrop all report a plant) */
function recentBomb(p: GoldSrcParser, action: string, within = 3) {
  for (let i = p.b.events.length - 1; i >= 0; i--) {
    const e = p.b.events[i]!;
    if (p.b.t - e.t > within) break;
    if (e.type === 'bomb' && e.action === action) return e;
  }
  return undefined;
}

function roundEnd(p: GoldSrcParser, winner: TeamId, reason: string): void {
  const s = S(p);
  if (p.b.t - s.lastEnd < 3) return;
  s.lastEnd = p.b.t;
  p.b.roundEnd(winner, reason);
}

/** a new round begins: everybody on a team is alive again */
function roundStart(p: GoldSrcParser): void {
  p.b.roundStart();
  for (let slot = 0; slot < p.maxClients; slot++) {
    const id = p.slotPlayer(slot);
    if (id === undefined) continue;
    const s = p.b.state(id);
    if (s.team === 2 || s.team === 3) { s.flags |= PF.Alive; s.hp = 100; }
  }
}

export const cs16Game: GoldSrcGame = {
  id: 'cs16',
  dirs: ['cstrike', 'czero'],
  userMessage(p, name, r) {
    const b = p.b;
    switch (name) {
      case 'DeathMsg': {
        const killer = r.u8(), victim = r.u8(), hs = r.u8() !== 0;
        const weapon = r.left > 0 ? r.cstring() : '';
        const v = p.entPlayer(victim);
        if (v === undefined) return;
        const k = p.entPlayer(killer);
        b.kill(v, k, weaponName(weapon || 'world'), { headshot: hs || undefined });
        return;
      }
      case 'TeamInfo': {
        const ent = r.u8();
        const team = TEAMS[r.cstring().toUpperCase()] ?? 0;
        const id = p.entPlayer(ent);
        if (id === undefined) return;
        const s = b.state(id);
        if (s.team !== team) {
          b.event({ type: 'player', action: 'team', t: b.t, tick: b.tick, player: id, team });
          if (team < 2) s.flags &= ~PF.Alive;
        }
        s.team = team;
        b.players[id]!.team = team;
        return;
      }
      case 'ScoreInfo': {
        const id = p.entPlayer(r.u8());
        if (id === undefined) return;
        r.i16(); r.i16(); // frags, deaths: we count them from DeathMsg
        return;
      }
      case 'ScoreAttrib': {
        const id = p.entPlayer(r.u8());
        if (id === undefined) return;
        const f = r.u8();
        const s = b.state(id);
        if (f & 1) { s.flags &= ~PF.Alive; s.hp = 0; } else if (s.team >= 2) s.flags |= PF.Alive;
        if (f & 2) s.flags |= PF.Bomb; else s.flags &= ~PF.Bomb;
        return;
      }
      case 'TeamScore': {
        const team = TEAMS[r.cstring().toUpperCase()];
        const score = r.i16();
        if (team === 2 || team === 3) b.score(team, score);
        return;
      }
      case 'TextMsg': {
        r.u8(); // destination
        const msg = r.cstring();
        const end = ROUND_END[msg];
        if (end) {
          roundEnd(p, end[0], end[1]);
          if (msg === '#Target_Bombed' && !recentBomb(p, 'exploded')) b.event({ type: 'bomb', action: 'exploded', t: b.t, tick: b.tick });
          if (msg === '#Bomb_Defused' && !recentBomb(p, 'defused')) b.event({ type: 'bomb', action: 'defused', t: b.t, tick: b.tick });
        } else if (msg === '#Game_Commencing' || msg === '#Game_will_restart_in') {
          S(p).restart = true;
          b.event({ type: 'text', t: b.t, tick: b.tick, text: msg === '#Game_Commencing' ? 'game_commencing' : 'restart' });
        } else if (msg === '#Bomb_Planted') {
          if (!recentBomb(p, 'planted')) b.event({ type: 'bomb', action: 'planted', t: b.t, tick: b.tick, player: S(p).bombCarrier });
        }
        return;
      }
      case 'SendAudio': {
        r.u8();
        const a = r.cstring();
        const w = AUDIO_END[a];
        if (w !== undefined) roundEnd(p, w, w === 2 ? 'ter_win' : w === 3 ? 'ct_win' : 'draw');
        else if (a === '%!MRAD_BOMBPL') {
          if (!recentBomb(p, 'planted')) b.event({ type: 'bomb', action: 'planted', t: b.t, tick: b.tick, player: S(p).bombCarrier });
        } else if (a === '%!MRAD_BOMBDEF') {
          if (!recentBomb(p, 'defused')) b.event({ type: 'bomb', action: 'defused', t: b.t, tick: b.tick });
        }
        return;
      }
      case 'RoundTime': {
        // sent when the freeze time starts (new round) and again when it ends
        const s = S(p);
        if (b.t - s.lastEnd < 15 || s.restart || !b.rounds.length) {
          s.restart = false;
          s.lastEnd = -1e9;
          roundStart(p);
        } else {
          b.freezeEnd();
        }
        return;
      }
      case 'BombDrop': {
        const x = r.i16() / 8, y = r.i16() / 8, z = r.i16() / 8;
        const planted = r.left > 0 ? r.u8() : 0;
        const s = S(p);
        if (planted) {
          const last = recentBomb(p, 'planted');
          if (last && last.type === 'bomb') last.pos = [x, y, z];
          else b.event({ type: 'bomb', action: 'planted', t: b.t, tick: b.tick, player: s.bombCarrier, pos: [x, y, z] });
        } else {
          b.event({ type: 'bomb', action: 'dropped', t: b.t, tick: b.tick, player: s.bombCarrier, pos: [x, y, z] });
        }
        return;
      }
      case 'BombPickup': {
        b.event({ type: 'bomb', action: 'pickup', t: b.t, tick: b.tick });
        return;
      }
      case 'SayText': {
        const ent = r.u8();
        const parts = strings(r).filter((x) => x !== '');
        const id = p.entPlayer(ent);
        const fmt = parts[0] ?? '';
        let text = parts[parts.length - 1] ?? '';
        if (!fmt.startsWith('#')) text = parts.join(' ');
        b.event({ type: 'chat', t: b.t, tick: b.tick, player: id, text: text.replace(/[\x01-\x04]/g, '').trim(), team: /_(T|CT|Spec)$/.test(fmt) || undefined });
        return;
      }
      case 'Health': {
        // only for the observed / recording player
        return;
      }
      case 'Money': {
        if (p.playerNum >= 0) {
          const id = p.slotPlayer(p.playerNum);
          if (id !== undefined) b.state(id).money = r.i32();
        }
        return;
      }
      default:
    }
  },
  beforeSample(p) {
    // carrier of the bomb for bomb events
    const s = S(p);
    s.bombCarrier = undefined;
    for (let i = 0; i < p.b.states.length; i++) if (p.b.states[i]!.flags & PF.Bomb) s.bombCarrier = i;
    collectEntities(p, s);
  },
};

export const cs16Engine: DemoEngine = createGoldSrcEngine([cs16Game]);
export default { game: cs16Game, engine: cs16Engine };
