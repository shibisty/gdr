// Source 2 flattened serializers: field types, field tree and value decoders.

import { DemoError, type BitReader } from '@gdrjs/core';

export type Decode = (r: BitReader) => unknown;

export interface FieldType { base: string; generic: FieldType | null; pointer: boolean; count: number | null }

/** `name` — the variable name with its send node ("m_AttributeManager.m_Item.m_iItemDefinitionIndex") */
export type Field =
  | { kind: 'value'; name: string; decode: Decode }
  | { kind: 'array'; name: string; length: number; elem: Field }
  | { kind: 'vector'; name: string; elem: Field; decode: Decode }
  | { kind: 'serializer'; name: string; ser: Serializer }
  | { kind: 'pointer'; name: string; ser: Serializer; decode: Decode };

export interface Serializer { name: string; fields: Field[] }

const TYPE_RE = /^([^<[*]+)(<\s(.*)\s>)?(\*)?(\[(.*)\])?$/;
const POINTER_TYPES = new Set(['CBodyComponent', 'CLightComponent', 'CPhysicsComponent', 'CRenderComponent', 'CPlayerLocalData']);

export function parseType(s: string): FieldType {
  const m = TYPE_RE.exec(s.trim());
  if (!m) return { base: s, generic: null, pointer: false, count: null };
  const base = m[1]!.trim();
  return {
    base,
    generic: m[3] ? parseType(m[3]) : null,
    pointer: m[4] === '*' || POINTER_TYPES.has(base),
    count: m[6] !== undefined ? Number(m[6]) || 0 : null,
  };
}

// ---- value readers ----

const readCoord = (r: BitReader): number => {
  const i = r.readBit(), f = r.readBit();
  if (!i && !f) return 0;
  const neg = r.readBit();
  const iv = i ? r.readBits(14) + 1 : 0;
  const fv = f ? r.readBits(5) : 0;
  const v = iv + fv / 32;
  return neg ? -v : v;
};
const readNormal = (r: BitReader): number => {
  const neg = r.readBit();
  const v = r.readBits(11) / 2047;
  return neg ? -v : v;
};
const readNormalVec = (r: BitReader): number[] => {
  const hx = r.readBit(), hy = r.readBit();
  const x = hx ? readNormal(r) : 0, y = hy ? readNormal(r) : 0;
  const nz = r.readBit();
  const s = x * x + y * y;
  const z = s < 1 ? Math.sqrt(1 - s) : 0;
  return [x, y, nz ? -z : z];
};
const noscale = (r: BitReader): number => r.readF32();
const readAngle = (n: number) => (r: BitReader): number => (r.readBits(n) * 360) / 2 ** n;

const QFF_ROUNDDOWN = 1, QFF_ROUNDUP = 2, QFF_ENCODE_ZERO = 4, QFF_ENCODE_INTEGERS = 8;

/** CNetworkedQuantizedFloat / quantized float32 */
export function quantizedFloat(bitCount: number, flagsIn: number, lowIn: number, highIn: number): Decode {
  if (bitCount === 0 || bitCount >= 32) return noscale;
  let low = lowIn, high = highIn, flags = flagsIn >>> 0, bits = bitCount;
  // validate flags (as in the engine)
  if (flags !== 0) {
    if ((low === 0 && flags & QFF_ROUNDDOWN) || (high === 0 && flags & QFF_ROUNDUP)) flags &= ~QFF_ENCODE_ZERO;
    if (low === 0 && flags & QFF_ENCODE_ZERO) { flags |= QFF_ROUNDDOWN; flags &= ~QFF_ENCODE_ZERO; }
    if (high === 0 && flags & QFF_ENCODE_ZERO) { flags |= QFF_ROUNDUP; flags &= ~QFF_ENCODE_ZERO; }
    if (low > 0 || high < 0) flags &= ~QFF_ENCODE_ZERO;
    if (flags & QFF_ENCODE_INTEGERS) flags &= ~(QFF_ROUNDUP | QFF_ROUNDDOWN | QFF_ENCODE_ZERO);
  }
  let steps = 2 ** bits;
  if (flags & QFF_ROUNDDOWN) { const off = (high - low) / steps; high -= off; }
  else if (flags & QFF_ROUNDUP) { const off = (high - low) / steps; low += off; }
  if (flags & QFF_ENCODE_INTEGERS) {
    let delta = high - low;
    if (delta < 1) delta = 1;
    const range2 = 2 ** Math.ceil(Math.log2(delta));
    let bc = bits;
    while (2 ** bc <= range2) bc++;
    if (bc > bits) { bits = bc; steps = 2 ** bits; }
    const off = range2 / steps;
    high = low + range2 - off;
  }
  // multipliers (float32 math as in the engine)
  const f = Math.fround;
  const maxv = bits === 32 ? 0xfffffffe : 2 ** bits - 1;
  const range = f(high - low);
  let highMul = Math.abs(range) <= 0 ? f(maxv) : f(f(maxv) / range);
  if (f(highMul * range) > f(maxv)) {
    for (const m of [0.9999, 0.99, 0.9, 0.8, 0.7]) {
      highMul = f(f(f(maxv) / range) * f(m));
      if (!(f(highMul * range) > f(maxv))) break;
    }
  }
  const decMul = f(1 / (steps - 1));
  const quantize = (v: number): number => {
    if (v < low) return low;
    if (v > high) return high;
    const i = Math.trunc(f(f(v - low) * highMul));
    return f(low + f(f(high - low) * f(f(i) * decMul)));
  };
  if (flags & QFF_ROUNDDOWN && quantize(low) === low) flags &= ~QFF_ROUNDDOWN;
  if (flags & QFF_ROUNDUP && quantize(high) === high) flags &= ~QFF_ROUNDUP;
  if (flags & QFF_ENCODE_ZERO && quantize(0) === 0) flags &= ~QFF_ENCODE_ZERO;
  const lo = low, span = high - low, b = bits, rd = flags & QFF_ROUNDDOWN, ru = flags & QFF_ROUNDUP, ez = flags & QFF_ENCODE_ZERO;
  if (!rd && !ru && !ez) return (r) => lo + span * r.readBits(b) * decMul;
  return (r) => {
    if (rd && r.readBit()) return lo;
    if (ru && r.readBit()) return lo + span;
    if (ez && r.readBit()) return 0;
    return lo + span * r.readBits(b) * decMul;
  };
}

const BASE_DECODERS: Record<string, Decode> = {};
const unsigned: Decode = (r) => r.readVarU32();
const signed: Decode = (r) => r.readVarS32();
const bool: Decode = (r) => r.readBit();
const string: Decode = (r) => r.readString(4096);
const u64: Decode = (r) => r.readVarU64();
for (const k of ['int8', 'int16', 'int32', 'int64']) BASE_DECODERS[k] = signed;
for (const k of ['uint8', 'uint16', 'uint32', 'color32', 'CGameSceneNodeHandle', 'Color', 'CUtlStringToken', 'CHandle', 'CEntityHandle', 'CBaseVRHandAttachmentHandle']) BASE_DECODERS[k] = unsigned;
BASE_DECODERS.bool = bool;
for (const k of ['char', 'CUtlString', 'CUtlSymbolLarge', 'CGlobalSymbol']) BASE_DECODERS[k] = string;
BASE_DECODERS.GameTime_t = noscale;
BASE_DECODERS.Quaternion = noscale;
BASE_DECODERS.CTransform = noscale;
for (const k of ['CBodyComponent', 'CPhysicsComponent', 'CRenderComponent']) BASE_DECODERS[k] = bool;
BASE_DECODERS.CUtlBinaryBlock = (r) => r.readBytes(r.readVarU32()).slice();
for (const k of [
  'HSequence', 'AttachmentHandle_t', 'CEntityIndex', 'MoveCollide_t', 'MoveType_t', 'RenderMode_t', 'RenderFx_t', 'SolidType_t',
  'SurroundingBoundsType_t', 'ModelConfigHandle_t', 'NPC_STATE', 'StanceType_t', 'AbilityPathType_t', 'WeaponState_t', 'DoorState_t',
  'RagdollBlendDirection', 'BeamType_t', 'BeamClipStyle_t', 'EntityDisolveType_t', 'tablet_skin_state_t', 'CStrongHandle', 'CSWeaponMode',
  'ESurvivalSpawnTileState', 'SpawnStage_t', 'ESurvivalGameRuleDecision_t', 'RelativeDamagedDirection_t', 'CSPlayerState', 'MedalRank_t',
  'CSPlayerBlockingUseAction_t', 'MoveMountingAmount_t', 'QuestProgress::Reason',
]) BASE_DECODERS[k] = u64;

export interface FieldDef {
  name: string;
  /** dotted parent path of flattened embedded structs, '' at the root */
  node: string;
  type: FieldType;
  typeName: string;
  bits: number;
  low: number;
  high: number;
  flags: number;
  serializer: string | null;
  encoder: string;
}

function floatDecoder(f: FieldDef): Decode {
  if (f.name === 'm_flSimulationTime' || f.name === 'm_flAnimTime') return (r) => r.readVarU32() / 64;
  if (f.encoder === 'coord') return readCoord;
  if (f.encoder === 'm_flSimulationTime') return (r) => r.readVarU32() / 64;
  if (f.bits <= 0 || f.bits >= 32) return noscale;
  return quantizedFloat(f.bits, f.flags, f.low, f.high);
}

function vectorDecoder(f: FieldDef, n: number): Decode {
  if (n === 3 && f.encoder === 'normal') return readNormalVec;
  const d = floatDecoder(f);
  if (n === 2) return (r) => [d(r), d(r)];
  if (n === 4) return (r) => [d(r), d(r), d(r), d(r)];
  return (r) => [d(r), d(r), d(r)];
}

function qangleDecoder(f: FieldDef): Decode {
  if (f.encoder === 'qangle_precise') {
    return (r) => {
      const hx = r.readBit(), hy = r.readBit(), hz = r.readBit();
      const a = (bits: boolean) => (bits ? (r.readBits(20) * 360) / 1048576 - 180 : 0);
      return [a(hx), a(hy), a(hz)];
    };
  }
  if (f.encoder === 'qangle_pitch_yaw') { const ra = readAngle(f.bits); return (r) => [ra(r), ra(r), 0]; }
  if (f.bits > 0 && f.bits < 32) { const ra = readAngle(f.bits); return (r) => [ra(r), ra(r), ra(r)]; }
  if (f.bits === 32) return (r) => [noscale(r), noscale(r), noscale(r)];
  return (r) => {
    const hx = r.readBit(), hy = r.readBit(), hz = r.readBit();
    return [hx ? readCoord(r) : 0, hy ? readCoord(r) : 0, hz ? readCoord(r) : 0];
  };
}

function uint64Decoder(f: FieldDef): Decode {
  return f.encoder === 'fixed64' ? (r) => r.readU64() : u64;
}

/** decoder of a value field (the element type for arrays and vectors) */
export function valueDecoder(f: FieldDef): Decode {
  let d: Decode;
  const t = f.type;
  if (f.name === 'm_iClip1') d = (r) => { const v = r.readVarU32(); return v > 0 ? v - 1 : v; };
  else if (BASE_DECODERS[t.base]) d = BASE_DECODERS[t.base]!;
  else {
    const name = t.generic ? t.generic.base : t.base;
    switch (name) {
      case 'float32': case 'CNetworkedQuantizedFloat': d = floatDecoder(f); break;
      case 'Vector': case 'VectorWS': d = vectorDecoder(f, 3); break;
      case 'Vector2D': d = vectorDecoder(f, 2); break;
      case 'Vector4D': d = vectorDecoder(f, 4); break;
      case 'uint64': case 'CStrongHandle': case 'ResourceId_t': d = uint64Decoder(f); break;
      case 'CEntityHandle': case 'CHandle': d = unsigned; break;
      case 'QAngle': d = qangleDecoder(f); break;
      default: d = BASE_DECODERS[name] ?? unsigned;
    }
  }
  if (f.name === 'm_PredFloatVariables' || f.name === 'm_OwnerOnlyPredNetFloatVariables') d = noscale;
  if (f.name === 'm_PredVectorVariables' || f.name === 'm_OwnerOnlyPredNetVectorVariables') d = (r) => [noscale(r), noscale(r), noscale(r)];
  if (f.name === 'm_pGameModeRules') d = (r) => { const b = r.readBit(); r.readUBitVar(); return b; };
  if (f.encoder === 'qangle_precise' && t.base === 'QAngle') d = qangleDecoder(f);
  if (f.encoder === 'fixed8') {
    if (d === signed) d = (r) => r.readSBits(8);
    else if (d === u64) d = (r) => BigInt(r.readBits(8));
    else d = (r) => r.readBits(8);
  }
  return d;
}

/** build all serializers from CSVCMsg_FlattenedSerializer */
export function buildSerializers(msg: {
  serializers: { name: number; version?: number; fields: number[] }[];
  symbols: string[];
  fields: { type?: number; name?: number; bits?: number; low?: number; high?: number; flags?: number; serializer?: number; encoder?: number; sendNode?: number }[];
}): Map<string, Serializer> {
  const sym = (i: number | undefined) => (i === undefined ? '' : msg.symbols[i] ?? '');
  const defs: FieldDef[] = msg.fields.map((f) => {
    const typeName = sym(f.type);
    const node = sym(f.sendNode);
    return {
      name: sym(f.name), node: node === '(root)' ? '' : node, typeName, type: parseType(typeName), bits: f.bits ?? 0, low: f.low ?? 0, high: f.high ?? 0,
      flags: f.flags ?? 0, serializer: f.serializer !== undefined ? sym(f.serializer) : null, encoder: f.encoder !== undefined ? sym(f.encoder) : '',
    };
  });
  const built: (Field | undefined)[] = new Array(defs.length);
  const out = new Map<string, Serializer>();
  for (const s of msg.serializers) {
    const name = sym(s.name);
    const fields: Field[] = [];
    for (const fi of s.fields) {
      let f = built[fi];
      if (!f) {
        const d = defs[fi];
        if (!d) throw new DemoError(`serializer ${name}: bad field index ${fi}`);
        f = makeField(d, out);
        built[fi] = f;
      }
      fields.push(f);
    }
    out.set(name, { name, fields });
  }
  return out;
}

function makeField(d0: FieldDef, sers: Map<string, Serializer>): Field {
  const d = { ...d0, name: d0.node ? `${d0.node}.${d0.name}` : d0.name };
  const t = d.type;
  const isPointer = t.pointer;
  const isVector = d.serializer !== null || t.base === 'CUtlVector' || t.base === 'CNetworkUtlVectorBase' || t.base === 'CUtlVectorEmbeddedNetworkVar';
  const isArray = t.count !== null && t.base !== 'char';
  let elem: Field;
  if (d.serializer !== null) {
    const ser = sers.get(d.serializer);
    if (!ser) throw new DemoError(`unknown serializer ${d.serializer} for ${d.name}`);
    elem = isPointer
      ? { kind: 'pointer', name: d.name, ser, decode: d.serializer === 'CCSGameModeRules' ? (r) => { const b = r.readBit(); r.readUBitVar(); return b; } : bool }
      : { kind: 'serializer', name: d.name, ser };
  } else {
    elem = { kind: 'value', name: d.name, decode: valueDecoder(d0) };
  }
  if (isPointer) return elem;
  if (isVector) return { kind: 'vector', name: d.name, elem, decode: unsigned };
  if (isArray) return { kind: 'array', name: d.name, length: t.count ?? 0, elem };
  return elem;
}
