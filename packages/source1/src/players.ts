// Players of Source 1 demos: userinfo slot → replay player, userid → slot.

import type { PlayerInfo, Source1Parser } from './parser';

interface PlayerSlots { userSlots: Map<number, number> }
const S = new WeakMap<Source1Parser, PlayerSlots>();
const st = (p: Source1Parser): PlayerSlots => { let s = S.get(p); if (!s) { s = { userSlots: new Map() }; S.set(p, s); } return s; };

/** builder player id of a slot (0-based), created on demand from userinfo */
export function slotPlayer(p: Source1Parser, slot: number): number | undefined {
  const info = p.players[slot];
  if (!info || info.hltv) return undefined;
  const sk = `s:${slot}:${info.userId}`;
  const xk = info.xuid && info.xuid !== '0' && !info.fake ? `x:${info.xuid}` : '';
  // the same user may first appear without a Steam id: keep one player for both keys
  const known = (xk ? p.b.findPlayer(xk) : undefined) ?? p.b.findPlayer(sk);
  const id = p.b.player(known !== undefined ? (xk && p.b.findPlayer(xk) !== undefined ? xk : sk) : xk || sk, { name: info.name, steamId: xk ? info.xuid : undefined, bot: info.fake || undefined });
  if (xk) p.b.alias(xk, id);
  p.b.alias(sk, id);
  return id;
}

/** remember userid → slot and create the replay player (userinfo string table entry) */
export function registerPlayer(p: Source1Parser, slot: number, info: PlayerInfo | null): void {
  if (!info) return;
  st(p).userSlots.set(info.userId, slot);
  if (info.hltv && !p.b.info.client) p.b.info.client = info.name;
  slotPlayer(p, slot);
}

export function userPlayer(p: Source1Parser, userid: unknown): number | undefined {
  const slot = st(p).userSlots.get(Number(userid));
  return slot === undefined ? undefined : slotPlayer(p, slot);
}

export function vec(v: unknown): [number, number, number] | null {
  return Array.isArray(v) ? [Number(v[0] ?? 0), Number(v[1] ?? 0), Number(v[2] ?? 0)] : null;
}

