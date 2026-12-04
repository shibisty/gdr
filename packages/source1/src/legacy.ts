// Old Source branches, demo protocol 3 (HL2, CS:S, TF2, Portal, DoD:S): bit-packed net messages without protobuf.
// Message formats follow the 2007/2013 engines (netmessages.cpp); tables follow the "SteamPipe" (24), old (8..23) and
// original (≤7) message lists.

import { BitReader, ByteReader, DemoError, Ticker, snappyDecompress, type ParseOptions, type Replay } from '@gdrjs/core';
import { HEADER_SIZE } from './header';
import { readGamma, readUBitVarOld, type Source1Parser } from './parser';
import { FLAGS_OLD, type SendProp, type SendTable, type ServerClass } from './sendtables';

const enum M {
  Nop, Disconnect, File, Tick, StringCmd, SetConVar, SignOnState, Print, ServerInfo, SendTable, ClassInfo, SetPause,
  CreateStringTable, UpdateStringTable, VoiceInit, VoiceData, Sounds, SetView, FixAngle, CrosshairAngle, BspDecal,
  TerrainMod, UserMessage, EntityMessage, GameEvent, PacketEntities, TempEntities, Prefetch, Menu, GameEventList,
  GetCvarValue, CmdKeyValues, Invalid,
}

const OLD_LIST: M[] = [
  M.Nop, M.Disconnect, M.File, M.Tick, M.StringCmd, M.SetConVar, M.SignOnState, M.Print, M.ServerInfo, M.SendTable, M.ClassInfo,
  M.SetPause, M.CreateStringTable, M.UpdateStringTable, M.VoiceInit, M.VoiceData, M.Invalid, M.Sounds, M.SetView, M.FixAngle,
  M.CrosshairAngle, M.BspDecal, M.Invalid, M.UserMessage, M.EntityMessage, M.GameEvent, M.PacketEntities, M.TempEntities,
  M.Prefetch, M.Menu, M.GameEventList, M.GetCvarValue,
];
const OE_LIST: M[] = OLD_LIST.map((m, i) => (i === 22 ? M.TerrainMod : m));
const STEAMPIPE_LIST: M[] = [...OLD_LIST, M.CmdKeyValues];

const MAX_EDICT_BITS = 11;
const LDEBUG = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GDR_DEBUG;

interface LegacyTable { name: string; maxEntries: number; fixedSize: boolean; userDataBits: number; flags: number }

/** Valve compressed buffers: "LZSS" + size + LZSS stream, or "SNAP" + snappy block (newer TF2-branch engines) */
export function lzssDecompress(src: Uint8Array): Uint8Array {
  const id = String.fromCharCode(src[0]!, src[1]!, src[2]!, src[3]!);
  if (id === 'SNAP') return snappyDecompress(src.subarray(4));
  if (id !== 'LZSS') return src;
  const size = (src[4]! | (src[5]! << 8) | (src[6]! << 16)) + src[7]! * 16777216;
  const out = new Uint8Array(size);
  let ip = 8, op = 0, cmd = 0, bit = 0;
  for (;;) {
    if (bit === 0) cmd = src[ip++] ?? 0;
    bit = (bit + 1) & 7;
    if (cmd & 1) {
      const b0 = src[ip++] ?? 0, b1 = src[ip++] ?? 0;
      const pos = (b0 << 4) | (b1 >> 4);
      const count = (b1 & 15) + 1;
      if (count === 1) break;
      let s = op - pos - 1;
      for (let i = 0; i < count && op < size; i++) out[op++] = out[s++] ?? 0;
    } else {
      if (ip >= src.length || op >= size) break;
      out[op++] = src[ip++]!;
    }
    cmd >>= 1;
  }
  return out;
}

class Legacy {
  readonly netProto: number;
  readonly list: M[];
  readonly typeBits: number;
  readonly propNumBits: number;
  readonly flagBits: number;
  readonly propCountBits: number;
  readonly hl2oe: boolean;
  private readonly tables: LegacyTable[] = [];
  private readonly events = new Map<number, { name: string; keys: { name: string; type: number }[] }>();
  readonly unknown: Map<number, number> = new Map();
  private readonly keyStore = new Map<string, string[]>();
  /** entity index deltas use the 6-bit "UBitInt" (newer TF2-branch builds) instead of the 2-bit-selector UBitVar */
  entIdxUBitInt = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GDR_UBITINT;
  /** CreateStringTable length is a varint (decided on the first table) */
  private stVarint: boolean | undefined;

  constructor(readonly p: Source1Parser) {
    const np = p.header.netProtocol;
    this.netProto = np;
    this.hl2oe = np <= 7;
    this.list = np <= 7 ? OE_LIST : np < 24 ? OLD_LIST : STEAMPIPE_LIST;
    this.typeBits = np <= 14 ? 5 : 6;
    this.propNumBits = np <= 14 ? 6 : 7;
    this.flagBits = this.hl2oe ? 13 : 16;
    this.propCountBits = this.hl2oe ? 9 : 10;
    p.flags = FLAGS_OLD;
    p.legacyIndices = !(globalThis as { process?: { env?: Record<string, string> } }).process?.env?.GDR_NEWIDX;
    p.tickInterval = 0.015;
    if (this.hl2oe) p.legacyStep = readGamma;
  }

  /** prop types: protocol ≤ 14 has no VectorXY */
  private propType(t: number): number {
    return this.netProto <= 14 && t >= 3 ? t + 1 : t;
  }

  dataTables(buf: Uint8Array): void {
    const r = new BitReader(buf);
    const tables: SendTable[] = [];
    while (r.readBit()) {
      const needsDecoder = r.readBit();
      const name = r.readString();
      const n = r.readBits(this.propCountBits);
      const props: SendProp[] = [];
      for (let i = 0; i < n; i++) {
        const type = this.propType(r.readBits(5));
        const pname = r.readString();
        const flags = r.readBits(this.flagBits);
        const prop: SendProp = { type, name: pname, flags, priority: 128, dtName: '', numElements: 0, low: 0, high: 0, bits: 0 };
        if (type === 6 || flags & FLAGS_OLD.Exclude) prop.dtName = r.readString();
        else if (type === 5) prop.numElements = r.readBits(10);
        else { prop.low = r.readF32(); prop.high = r.readF32(); prop.bits = r.readBits(this.propNumBits); }
        props.push(prop);
      }
      tables.push({ name, needsDecoder, props });
    }
    const count = r.readBits(16);
    const classes: ServerClass[] = [];
    for (let i = 0; i < count; i++) {
      const id = r.readBits(16);
      classes.push({ id, name: r.readString(), dtName: r.readString(), props: [], bases: [] });
    }
    // old branches have no priorities (all = 128, the CS:GO default): ChangesOften props move to the front by the same swap pass
    this.p.setClasses(tables, classes, true);
  }

  packet(buf: Uint8Array): void {
    const r = new BitReader(buf);
    const trace: string[] = [];
    while (r.bitsLeft >= this.typeBits) {
      const id = r.readBits(this.typeBits);
      const m = this.list[id] ?? M.Invalid;
      if (LDEBUG) trace.push(`${id}@${r.pos - this.typeBits}`);
      try {
        if (!this.message(m, r)) {
          this.unknown.set(id, (this.unknown.get(id) ?? 0) + 1);
          return;
        }
      } catch (e) {
        if (e instanceof DemoError && e.code === 'aborted') throw e;
        this.p.b.warn(`message ${id}: ${(e as Error).message}`);
        if (LDEBUG) console.log('packet', buf.length, (e as Error).message, trace.join(' '));
        return;
      }
    }
  }

  /** false — unknown message (the rest of the packet is skipped) */
  private message(m: M, r: BitReader): boolean {
    const p = this.p;
    switch (m) {
      case M.Nop: return true;
      case M.Disconnect: case M.Print: case M.StringCmd: r.readString(); return true;
      case M.File: r.skip(32); r.readString(); r.skip(1); return true;
      case M.Tick: r.skip(32); if (!this.hl2oe) r.skip(32); return true;
      case M.SetConVar: { const n = r.readBits(8); for (let i = 0; i < n; i++) { r.readString(); r.readString(); } return true; }
      case M.SignOnState: r.skip(8 + 32); return true;
      case M.ServerInfo: {
        const proto = r.readBits(16);
        r.skip(32 + 1 + 1 + 32 + 16); // server count, HLTV, dedicated, client CRC, max classes
        // the map file: CRC32 (protocol ≤ 17) or MD5 (newer)
        let mapCrc = 0, mapMd5 = '';
        if (proto > 17) { for (let i = 0; i < 16; i++) mapMd5 += r.readBits(8).toString(16).padStart(2, '0'); } else mapCrc = r.readBits(32) >>> 0;
        r.skip(8);
        p.maxClients = r.readBits(8);
        const ti = r.readF32();
        if (ti > 0 && ti < 1) p.tickInterval = ti;
        r.skip(8);
        r.readString(); r.readString(); r.readString();
        const host = r.readString();
        if (proto > 15) r.skip(1);
        const info = p.b.info;
        info.tickRate = Math.round(1 / p.tickInterval);
        if (host && !info.server) info.server = host;
        if (mapCrc) info.mapCrc = mapCrc;
        if (mapMd5 && !/^0+$/.test(mapMd5)) info.mapMd5 = mapMd5;
        return true;
      }
      case M.SendTable: { r.skip(1); const n = r.readBits(16); r.skip(n); return true; }
      case M.ClassInfo: {
        const n = r.readBits(16);
        const bits = Math.floor(Math.log2(Math.max(1, n))) + 1;
        if (!r.readBit()) for (let i = 0; i < n; i++) { r.skip(bits); r.readString(); r.readString(); }
        return true;
      }
      case M.SetPause: r.skip(1); return true;
      case M.CreateStringTable: {
        const name = r.readString();
        const maxEntries = r.readBits(16);
        const hb = Math.floor(Math.log2(Math.max(1, maxEntries)));
        const num = r.readBits(hb + 1);
        // the data length is 20 bits in older engines and a varint in newer TF2-branch builds: take the one that parses
        const at = r.pos;
        for (const varint of this.stVarint === undefined ? [false, true] : [this.stVarint]) {
          r.pos = at;
          try {
            const len = varint ? r.readVarU32() : r.readBits(20);
            const fixedSize = r.readBit();
            let userDataBits = 0;
            if (fixedSize) { r.skip(12); userDataBits = r.readBits(4); }
            const flags = this.netProto >= 15 ? r.readBits(1) : 0;
            const sub = r.sub(len);
            const t: LegacyTable = { name, maxEntries, fixedSize, userDataBits, flags };
            this.tableUpdate(t, sub, num, true);
            if (sub.bitsLeft >= 8 && !(flags & 1)) throw new DemoError('string table: data left');
            this.tables.push(t);
            this.stVarint = varint;
            return true;
          } catch (e) {
            if (this.stVarint !== undefined) throw e;
          }
        }
        throw new DemoError(`string table ${name}: unknown layout`);
      }
      case M.UpdateStringTable: {
        const id = r.readBits(5);
        const n = r.readBit() ? r.readBits(16) : 1;
        const len = r.readBits(this.hl2oe ? 16 : 20);
        const sub = r.sub(len);
        const t = this.tables[id];
        if (t) this.tableUpdate(t, sub, n, false);
        return true;
      }
      case M.VoiceInit: { r.readString(); const q = r.readBits(8); if (q === 255 && this.netProto >= 24) r.skip(16); return true; }
      case M.VoiceData: { r.skip(this.hl2oe ? 8 : 16); const n = r.readBits(16); r.skip(n); return true; }
      case M.Sounds: {
        const reliable = r.readBit();
        if (!reliable) r.skip(8);
        r.skip(r.readBits(reliable ? 8 : 16));
        return true;
      }
      case M.SetView: r.skip(MAX_EDICT_BITS); return true;
      case M.FixAngle: r.skip(1 + 48); return true;
      case M.CrosshairAngle: r.skip(48); return true;
      case M.BspDecal: {
        const has = [r.readBit(), r.readBit(), r.readBit()];
        for (const h of has) if (h) skipCoord(r);
        r.skip(9);
        if (r.readBit()) r.skip(MAX_EDICT_BITS + (this.netProto >= 24 ? 13 : 11));
        r.skip(1);
        return true;
      }
      case M.UserMessage: {
        const type = r.readBits(8);
        const len = r.readBits(11);
        this.userMessage(type, r.sub(len));
        return true;
      }
      case M.EntityMessage: { r.skip(MAX_EDICT_BITS + 9); r.skip(r.readBits(11)); return true; }
      case M.GameEvent: { const len = r.readBits(11); this.gameEvent(r.sub(len)); return true; }
      case M.PacketEntities: {
        r.skip(MAX_EDICT_BITS);
        const isDelta = r.readBit();
        if (isDelta) r.skip(32);
        const baseline = r.readBit();
        const updated = r.readBits(MAX_EDICT_BITS);
        const len = r.readBits(20);
        const updateBaseline = r.readBit();
        this.p.beginEntities(baseline ? 1 : 0, !!updateBaseline, !!isDelta);
        this.packetEntities(r.sub(len), updated, isDelta);
        return true;
      }
      case M.TempEntities: {
        r.skip(8);
        r.skip(this.netProto >= 24 ? r.readVarU32() : r.readBits(17));
        return true;
      }
      case M.Prefetch: r.skip(this.netProto >= 23 ? 14 : 13); return true;
      case M.Menu: { r.skip(16); const n = r.readBits(16); r.skip(n * 8); return true; }
      case M.GameEventList: {
        const n = r.readBits(9);
        const len = r.readBits(20);
        const sub = r.sub(len);
        for (let i = 0; i < n; i++) {
          const id = sub.readBits(9);
          const name = sub.readString();
          const keys: { name: string; type: number }[] = [];
          for (let t = sub.readBits(3); t !== 0; t = sub.readBits(3)) keys.push({ type: t, name: sub.readString() });
          this.events.set(id, { name, keys });
        }
        return true;
      }
      case M.GetCvarValue: r.skip(32); r.readString(); return true;
      case M.CmdKeyValues: { const n = r.readBits(32); r.skip(n * 8); return true; }
      default: return false;
    }
  }

  private keysOf(name: string): string[] {
    let k = this.keyStore.get(name);
    if (!k) { k = []; this.keyStore.set(name, k); }
    return k;
  }

  private tableUpdate(t: LegacyTable, r: BitReader, count: number, create: boolean): void {
    if (t.flags & 1 && create) {
      // compressed table: uncompressed size, compressed size, LZSS data
      r.readBits(32);
      const csize = r.readBits(32);
      r = new BitReader(lzssDecompress(r.readBytes(csize).slice()));
    }
    const bits = Math.floor(Math.log2(Math.max(1, t.maxEntries)));
    let idx = -1;
    const history: string[] = [];
    const keys = this.keysOf(t.name);
    for (let i = 0; i < count; i++) {
      idx++;
      if (!r.readBit()) idx = r.readBits(bits);
      if (r.readBit()) {
        if (r.readBit()) {
          const h = r.readBits(5), n = r.readBits(5);
          keys[idx] = (history[h] ?? '').slice(0, n) + r.readString(1024);
        } else keys[idx] = r.readString(1024);
      }
      let data: Uint8Array | undefined;
      if (r.readBit()) {
        const n = t.fixedSize ? t.userDataBits : r.readBits(this.hl2oe ? 12 : 14) * 8; // MAX_USERDATA_BITS: 12 in the 2004–2007 engine
        const out = new Uint8Array(Math.ceil(n / 8));
        for (let j = 0, left = n; left > 0; j++, left -= 8) out[j] = r.readBits(Math.min(8, left));
        data = out;
      }
      if (history.length >= 32) history.shift();
      history.push(keys[idx] ?? '');
      this.p.tableEntry(t.name, idx, keys[idx] ?? '', data);
    }
  }

  /** dem_stringtables frame (full snapshot) */
  stringTablesFrame(buf: Uint8Array): void {
    const r = new BitReader(buf);
    const n = r.readBits(8);
    for (let i = 0; i < n; i++) {
      const name = r.readString();
      const count = r.readBits(16);
      for (let j = 0; j < count; j++) {
        const key = r.readString();
        let data: Uint8Array | undefined;
        if (r.readBit()) data = r.readBytes(r.readBits(16)).slice();
        this.p.tableEntry(name, j, key, data);
      }
      if (r.readBit()) {
        const c = r.readBits(16);
        for (let j = 0; j < c; j++) { r.readString(); if (r.readBit()) r.readBytes(r.readBits(16)); }
      }
    }
  }

  private gameEvent(r: BitReader): void {
    const g = this.p.game;
    if (!g?.gameEvent) return;
    const id = r.readBits(9);
    const d = this.events.get(id);
    if (!d) return;
    const out: Record<string, unknown> = {};
    for (const k of d.keys) {
      switch (k.type) {
        case 1: out[k.name] = r.readString(); break;
        case 2: out[k.name] = r.readF32(); break;
        case 3: out[k.name] = r.readI32(); break;
        case 4: out[k.name] = r.readSBits(16); break;
        case 5: out[k.name] = r.readBits(8); break;
        case 6: out[k.name] = r.readBit(); break;
        case 7: out[k.name] = r.readU64(); break;
        default: throw new DemoError(`game event ${d.name}: key type ${k.type}`);
      }
    }
    g.gameEvent(this.p, d.name, out);
  }

  private userMessage(type: number, r: BitReader): void {
    const g = this.p.game;
    if (!g?.userMessage) return;
    g.userMessage(this.p, type, r.readBytes(Math.floor(r.bitsLeft / 8)).slice());
  }

  private packetEntities(r: BitReader, updated: number, isDelta: boolean): void {
    const p = this.p;
    if (!p.classes.length) return;
    let idx = -1;
    for (let i = 0; i < updated; i++) {
      idx += this.hl2oe ? readGamma(r) : 1 + (this.entIdxUBitInt ? r.readUBitVar() : readUBitVarOld(r));
      if (idx >= 1 << MAX_EDICT_BITS) throw new DemoError(`entity index ${idx} out of range`);
      const kind = r.readBits(2);
      if (kind === 0) {
        const e = p.entities[idx];
        if (!e) throw new DemoError(`update of unknown entity ${idx}`);
        e.dormant = false;
        p.applyUpdate(e, r);
      } else if (kind === 2) {
        const cls = r.readBits(p.classBits);
        const serial = r.readBits(10);
        const e = p.createEntity(idx, cls, serial);
        p.applyUpdate(e, r);
        p.entityEntered(e);
      } else if (kind === 3) {
        p.deleteEntity(idx);
      } else {
        const e = p.entities[idx];
        if (e) e.dormant = true;
      }
    }
    if (isDelta) {
      while (r.bitsLeft > 0 && r.readBit()) p.deleteEntity(r.readBits(MAX_EDICT_BITS));
    }
  }
}

function skipCoord(r: BitReader): void {
  const i = r.readBit(), f = r.readBit();
  if (!i && !f) return;
  r.skip(1);
  if (i) r.skip(14);
  if (f) r.skip(5);
}

export function parseLegacy(p: Source1Parser, opts: ParseOptions): Replay {
  const L = new Legacy(p);
  const r = new ByteReader(p.data, HEADER_SIZE);
  const ticker = new Ticker(opts, p.data.length);
  const proto = p.header.demoProtocol;
  const slotByte = proto >= 4;
  const cmdInfo = proto >= 4 ? 4 * 76 : 76;
  try {
    loop: while (r.left >= 5) {
      ticker.check(r.pos);
      const cmd = r.u8();
      const tick = r.i32();
      if (slotByte) r.u8();
      // signon frames carry server ticks; the playback clock starts with dem_synctick / the first packet
      if (cmd === 2 || cmd === 3) p.playing = true;
      if (p.playing && cmd !== 1 && tick > p.tick) {
        if (p.firstTick < 0) p.firstTick = tick;
        p.tick = tick;
        p.game?.beforeSample?.(p);
        p.b.time(p.time, tick);
      }
      switch (cmd) {
        case 1: case 2: { r.skip(cmdInfo + 8); const n = r.i32(); L.packet(r.bytes(n)); break; }
        case 3: break;
        case 4: r.skip(r.i32()); break;
        case 5: r.skip(4); r.skip(r.i32()); break;
        case 6: {
          const n = r.i32();
          const buf = r.bytes(n);
          try { L.dataTables(buf); } catch (e) { p.b.warn(`data tables: ${(e as Error).message}`); }
          break;
        }
        case 7: break loop;
        case 8:
          if (proto >= 4 && p.header.netProtocol > 2000) { r.skip(4); r.skip(r.i32()); }
          else { const n = r.i32(); L.stringTablesFrame(r.bytes(n)); }
          break;
        case 9: { const n = r.i32(); L.stringTablesFrame(r.bytes(n)); break; }
        default: throw new DemoError(`unknown demo command ${cmd}`);
      }
    }
  } catch (e) {
    if (e instanceof DemoError && e.code === 'aborted') throw e;
    p.b.warn(`frames: ${(e as Error).message}`);
  }
  for (const [id, n] of L.unknown) p.b.warn(`unknown message ${id} ×${n}`);
  if (!p.classes.length) p.b.warn('entities of this Source branch are not decoded yet');
  return p.b.finish(p.time);
}
