// Death messages printed as text (Quake, Quake II): "<victim> was nailed by <killer>", "<killer> rips <victim> a new one",
// "<victim> sucks it down". Games give their phrase tables; another player's name in an unknown line also makes a kill.

export interface Obituary {
  /** slot of the other player named in the message */
  killer?: number;
  weapon: string;
  /** the message names the killer first ("<killer> rips <victim> a new one"): the caller swaps them */
  killerFirst?: boolean;
}

/** the name (slot) that starts at a position of the text, longest first */
export type NameAt = (from: number) => { slot: number; end: number } | null;

export interface ObituaryTable {
  /** "<victim><before><killer><after>" */
  withKiller: [before: string, after: string, weapon: string][];
  /** "<killer><before><victim><after>" */
  killerFirst?: [before: string, after: string, weapon: string][];
  /** "<victim><text>": deaths without a killer */
  alone: [text: string, weapon: string][];
  /** possessive nouns ("<killer>'s hammer") → weapon names for unknown lines */
  nouns?: Record<string, string>;
}

/** a death message after the first player's name (`from` = where the name ends), or null */
export function readObituary(text: string, from: number, nameAt: NameAt, t: ObituaryTable): Obituary | null {
  const trim = (s: string): string => s.replace(/[.!]?\s*$/, '');
  const rest = trim(text.slice(from));
  const first = t.killerFirst ?? [];
  for (const [before, after, weapon] of [...t.withKiller, ...first]) {
    if (!rest.startsWith(before)) continue;
    const k = nameAt(from + before.length);
    if (!k || trim(text.slice(k.end)) !== after) continue;
    return { killer: k.slot, weapon, killerFirst: first.some((x) => x[0] === before) || undefined };
  }
  for (const [s, weapon] of t.alone) if (rest === s) return { weapon };
  // other mods: another player's name in the line makes it a kill; the weapon is the possessive noun, else the verb
  for (let i = 1; i < rest.length; i++) {
    if (rest[i - 1] !== ' ') continue;
    const k = nameAt(from + i);
    if (!k) continue;
    const tail = trim(text.slice(k.end));
    if (tail && !tail.startsWith("'s ")) continue;
    const noun = tail ? tail.slice(3).toLowerCase() : rest.slice(0, i).trim().toLowerCase();
    return { killer: k.slot, weapon: t.nouns?.[noun] ?? noun };
  }
  // monsters: "<victim> was killed by a Grunt", "was slain by a Death Knight", "was mauled by a Rottweiler"…
  const m = /^ (?:was|were) [\w\s-]+? by (?:an? |the )(.+)$/.exec(rest);
  if (m) return { weapon: m[1]!.toLowerCase() };
  return null;
}
