// Counter-Strike on Source 1 (CS:GO and CS:S): weapons on the ground, full inventories and grenade projectiles.
// Weapons are found by their owner handle (m_hOwner), which is sent to every client, unlike m_hMyWeapons (local data in CS:S).

import type { GrenadeKind } from '@gdrjs/core';
import { itemDefName } from '@gdrjs/cstrike';
import type { Entity, ServerClass, Source1Parser } from '@gdrjs/source1';

const ORIGIN: Record<string, string> = { m_cellbits: 'cb', m_cellX: 'cx', m_cellY: 'cy', m_cellZ: 'cz', m_vecOrigin: 'org' };
export const WEAPON_WATCH: Record<string, string> = {
  ...ORIGIN, m_hOwner: 'owner', 'm_AttributeManager.m_Item.m_iItemDefinitionIndex': 'def', 'LocalWeaponData.m_iPrimaryAmmoType': 'atype',
};
export const PROJECTILE_WATCH: Record<string, string> = { ...ORIGIN, m_hThrower: 'thrower', m_nModelIndex: 'model' };

const PROJECTILES: Record<string, GrenadeKind | 'model'> = {
  CBaseCSGrenadeProjectile: 'model', CHEGrenadeProjectile: 'he', CFlashbangProjectile: 'flash',
  CSmokeGrenadeProjectile: 'smoke', CMolotovProjectile: 'molotov', CDecoyProjectile: 'decoy',
};

/** a carried / droppable weapon class (has an owner and a weapon state) */
export function isWeaponClass(cls: ServerClass): boolean {
  return cls.props.some((p) => p.name === 'm_hOwner') && cls.props.some((p) => p.name === 'm_iState');
}

export function isProjectileClass(cls: ServerClass): boolean { return cls.name in PROJECTILES; }

/** CS:S: the smoke cloud is a separate entity that lives exactly as long as the cloud */
export const SMOKE_CLOUD = 'ParticleSmokeGrenade';

interface ItemsState { weapons: Set<number>; projectiles: Set<number>; clouds: Map<number, number> }
const S = new WeakMap<Source1Parser, ItemsState>();
const st = (p: Source1Parser): ItemsState => { let s = S.get(p); if (!s) { s = { weapons: new Set(), projectiles: new Set(), clouds: new Map() }; S.set(p, s); } return s; };

export function itemsCreated(p: Source1Parser, e: Entity): void {
  if (isProjectileClass(e.cls)) st(p).projectiles.add(e.index);
  else if (e.cls.name === SMOKE_CLOUD) st(p).clouds.set(e.index, p.b.t);
  else if (isWeaponClass(e.cls)) st(p).weapons.add(e.index);
}

export function itemsDeleted(p: Source1Parser, e: Entity): void {
  const s = st(p);
  if (s.projectiles.delete(e.index)) p.b.projectileGone(`p${e.index}:${e.serial}`);
  if (s.weapons.delete(e.index)) p.b.groundItemGone(`w${e.index}:${e.serial}`);
  const t0 = s.clouds.get(e.index);
  if (t0 !== undefined) {
    s.clouds.delete(e.index);
    const o = entityOrigin(e.v);
    if (o) p.b.grenadeEffect('smoke', o[0], o[1], t0, p.b.t);
  }
}

/** world position of an entity: CS:GO splits it into a cell and an offset, CS:S sends it whole */
export function entityOrigin(v: Record<string, unknown>): [number, number, number] | null {
  const o = v.org as number[] | undefined;
  if (!o) return null;
  if (v.cx === undefined) return [o[0]!, o[1]!, o[2] ?? 0];
  const w = 1 << Number(v.cb ?? 5);
  return [Number(v.cx) * w - 16384 + o[0]!, Number(v.cy) * w - 16384 + o[1]!, Number(v.cz) * w - 16384 + (o[2] ?? 0)];
}

export type WeaponNamer = (e: Entity) => string;

export const defaultWeaponName = (fromClass: (n: string) => string): WeaponNamer => (e) => {
  const def = Number(e.v.def ?? 0);
  return (def ? itemDefName(def) : '') || fromClass(e.cls.name);
};

function grenadeKind(p: Source1Parser, e: Entity): GrenadeKind {
  const k = PROJECTILES[e.cls.name]!;
  if (k !== 'model') return k;
  const m = p.modelPrecache[Number(e.v.model ?? -1)] ?? '';
  return /flash/i.test(m) ? 'flash' : /smoke/i.test(m) ? 'smoke' : /molotov|incendiary/i.test(m) ? 'molotov' : /decoy/i.test(m) ? 'decoy' : 'he';
}

const GRENADES = new Set(['hegrenade', 'flashbang', 'smokegrenade', 'molotov', 'incgrenade', 'decoy']);

/**
 * Called before every tick: grenade paths every tick; ground items and inventories at sample points.
 * `slotPlayer` maps a player entity index − 1 to a replay player.
 */
export function collectItems(p: Source1Parser, name: WeaponNamer, slotPlayer: (slot: number) => number | undefined): void {
  const s = st(p), b = p.b;
  for (const i of s.projectiles) {
    const e = p.entities[i];
    if (!e || e.dormant) continue;
    const o = entityOrigin(e.v);
    if (!o) continue;
    const th = Number(e.v.thrower ?? 0x7ff) & 0x7ff;
    b.projectile(`p${e.index}:${e.serial}`, grenadeKind(p, e), th > 0 && th <= p.maxClients ? slotPlayer(th - 1) : undefined, o[0], o[1], o[2]);
  }
  if (!b.due(p.time)) return;
  const inv = new Map<number, string[]>();
  for (const i of s.weapons) {
    const e = p.entities[i];
    if (!e) continue;
    const key = `w${e.index}:${e.serial}`;
    const oi = Number(e.v.owner ?? 0x7ff) & 0x7ff;
    const owner = oi !== 0x7ff && oi > 0 && oi <= p.maxClients ? p.entities[oi] : undefined;
    const n = name(e);
    if (owner) {
      b.groundItemGone(key);
      let list = inv.get(oi);
      if (!list) inv.set(oi, (list = []));
      // grenades of one kind are one entity; the count is the player's ammo of its ammo type
      const count = GRENADES.has(n) && e.v.atype !== undefined ? Number(owner.v[`ammo${Number(e.v.atype)}`] ?? 1) : 1;
      for (let c = 0; c < Math.max(1, Math.min(4, count)); c++) list.push(n);
    } else if (!e.dormant && n && n !== 'c4') {
      const o = entityOrigin(e.v);
      if (o) b.groundItem(key, n, o[0], o[1], o[2]);
    }
  }
  for (let slot = 0; slot < p.maxClients; slot++) {
    const e = p.entities[slot + 1];
    if (!e || e.cls.name !== 'CCSPlayer') continue;
    const id = slotPlayer(slot);
    if (id !== undefined) b.inventory(id, inv.get(slot + 1) ?? []);
  }
}
