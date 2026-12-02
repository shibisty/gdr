// Source 1 send tables: properties, server classes and flattening (the order in which entity props are sent).

import type { BitReader } from '@gdrjs/core';

export const PropType = { Int: 0, Float: 1, Vector: 2, VectorXY: 3, String: 4, Array: 5, DataTable: 6, Int64: 7 } as const;

/** SPROP_* flags of the CS:GO / new engine branch */
export const SPROP = {
  Unsigned: 1 << 0, Coord: 1 << 1, NoScale: 1 << 2, RoundDown: 1 << 3, RoundUp: 1 << 4, Normal: 1 << 5, Exclude: 1 << 6,
  XYZE: 1 << 7, InsideArray: 1 << 8, ProxyAlwaysYes: 1 << 9, IsVectorElement: 1 << 10, Collapsible: 1 << 11,
  CoordMp: 1 << 12, CoordMpLowPrecision: 1 << 13, CoordMpIntegral: 1 << 14, CellCoord: 1 << 15, CellCoordLowPrecision: 1 << 16,
  CellCoordIntegral: 1 << 17, ChangesOften: 1 << 18, VarInt: 1 << 19,
} as const;

export interface SendProp {
  type: number;
  name: string;
  flags: number;
  priority: number;
  dtName: string;
  numElements: number;
  low: number;
  high: number;
  bits: number;
}

export interface SendTable {
  name: string;
  needsDecoder: boolean;
  props: SendProp[];
}

export interface FlatProp {
  name: string;
  prop: SendProp;
  /** element of an array prop */
  elem?: SendProp;
  decode: (r: BitReader) => unknown;
}

export interface ServerClass {
  id: number;
  name: string;
  dtName: string;
  props: FlatProp[];
  /** class + base class names, for "is a" checks */
  bases: string[];
}

/** flags of the old engine branch (Orange Box / CS:S / TF2) differ from CS:GO above bit 10 */
export interface PropFlags {
  Unsigned: number; Coord: number; NoScale: number; RoundDown: number; RoundUp: number; Normal: number; Exclude: number;
  InsideArray: number; Collapsible: number; CoordMp: number; CoordMpLowPrecision: number; CoordMpIntegral: number;
  CellCoord: number; CellCoordLowPrecision: number; CellCoordIntegral: number; ChangesOften: number; VarInt: number;
}

export const FLAGS_NEW: PropFlags = { ...SPROP };

/** SPROP_* of demo protocol 3 (HL2, CS:S, TF2, Portal): no cell coords and var ints */
export const FLAGS_OLD: PropFlags = {
  Unsigned: 1 << 0, Coord: 1 << 1, NoScale: 1 << 2, RoundDown: 1 << 3, RoundUp: 1 << 4, Normal: 1 << 5, Exclude: 1 << 6,
  InsideArray: 1 << 8, ChangesOften: 1 << 10, Collapsible: 1 << 12, CoordMp: 1 << 13, CoordMpLowPrecision: 1 << 14,
  CoordMpIntegral: 1 << 15, CellCoord: 0, CellCoordLowPrecision: 0, CellCoordIntegral: 0,
  // newer TF2-branch engines (TF2, and CS:S / DoD:S / HL2DM since 2025) reuse SPROP_NORMAL as SPROP_VARINT for integers
  VarInt: 1 << 5,
};

export type Decoders = (p: SendProp, elem?: SendProp) => (r: BitReader) => unknown;

/**
 * Flatten the props of every server class, in send order.
 * `priorities`: CS:GO and the new branch sort by priority (with ChangesOften = 64 first); old branches keep table order with
 * the ChangesOften props moved to the front.
 */
export function flattenClasses(tables: SendTable[], classes: ServerClass[], f: PropFlags, makeDecoder: Decoders, sortByPriority: boolean): void {
  const byName = new Map(tables.map((t) => [t.name, t]));
  for (const sc of classes) {
    const table = byName.get(sc.dtName);
    if (!table) continue;
    const excludes = new Set<string>();
    const bases: string[] = [];
    gatherExcludes(table, byName, f, excludes, bases, true);
    sc.bases = [sc.dtName, ...bases];
    const props: FlatProp[] = [];
    gatherProps(table, byName, f, excludes, '', props, makeDecoder);
    if (sortByPriority) {
      const prios = new Set<number>([64]);
      for (const p of props) prios.add(p.prop.priority);
      const order = [...prios].sort((a, b) => a - b);
      let start = 0;
      for (const prio of order) {
        for (;;) {
          let cur = start;
          while (cur < props.length) {
            const p = props[cur]!.prop;
            if (p.priority === prio || (prio === 64 && p.flags & f.ChangesOften)) {
              if (start !== cur) { const t = props[start]!; props[start] = props[cur]!; props[cur] = t; }
              start++;
              break;
            }
            cur++;
          }
          if (cur === props.length) break;
        }
      }
    } else if (f.ChangesOften) {
      // stable partition: ChangesOften first
      const often = props.filter((p) => p.prop.flags & f.ChangesOften);
      const rest = props.filter((p) => !(p.prop.flags & f.ChangesOften));
      props.splice(0, props.length, ...often, ...rest);
    }
    sc.props = props;
  }
}

function gatherExcludes(t: SendTable, byName: Map<string, SendTable>, f: PropFlags, ex: Set<string>, bases: string[], collectBases: boolean): void {
  for (const p of t.props) if (p.flags & f.Exclude) ex.add(`${p.dtName}\u0000${p.name}`);
  for (const p of t.props) {
    if (p.type !== PropType.DataTable) continue;
    const sub = byName.get(p.dtName);
    if (!sub) continue;
    if (collectBases && p.name === 'baseclass') {
      gatherExcludes(sub, byName, f, ex, bases, true);
      bases.push(sub.name);
    } else gatherExcludes(sub, byName, f, ex, bases, false);
  }
}

function gatherProps(t: SendTable, byName: Map<string, SendTable>, f: PropFlags, ex: Set<string>, prefix: string, out: FlatProp[], mk: Decoders): void {
  const tmp: FlatProp[] = [];
  iterate(t, byName, f, ex, prefix, tmp, out, mk);
  out.push(...tmp);
}

function iterate(t: SendTable, byName: Map<string, SendTable>, f: PropFlags, ex: Set<string>, prefix: string, tmp: FlatProp[], out: FlatProp[], mk: Decoders): void {
  for (let i = 0; i < t.props.length; i++) {
    const p = t.props[i]!;
    if (p.flags & f.InsideArray || p.flags & f.Exclude || ex.has(`${t.name}\u0000${p.name}`)) continue;
    if (p.type === PropType.DataTable) {
      const sub = byName.get(p.dtName);
      if (!sub) continue;
      if (p.flags & f.Collapsible) iterate(sub, byName, f, ex, prefix, tmp, out, mk);
      else gatherProps(sub, byName, f, ex, prefix + (p.name ? p.name + '.' : ''), out, mk);
      continue;
    }
    const elem = p.type === PropType.Array ? t.props[i - 1] : undefined;
    tmp.push({ name: prefix + p.name, prop: p, elem, decode: mk(p, elem) });
  }
}
