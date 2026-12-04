// Source 1 demo parser. CS:GO (protobuf net messages) is handled here; old branches (CS:S, TF2, HL2) — in legacy.ts.

import {
  BitReader, ByteReader, DemoError, ReplayBuilder, Ticker, pbDecode, type DemoInfo, type ParseOptions, type PbSchema, type Replay,
} from '@gdrjs/core';
import { HEADER_SIZE, headerInfo, readHeader, type S1Header } from './header';
import { makeDecoder } from './props';
import { FLAGS_NEW, flattenClasses, type PropFlags, type SendProp, type SendTable, type ServerClass } from './sendtables';

// ---- protobuf schemas (netmessages.proto, cstrike15_usermessages.proto) ----
const PROP: PbSchema = { 1: ['type', 'int'], 2: ['name', 'string'], 3: ['flags', 'int'], 4: ['priority', 'int'], 5: ['dtName', 'string'], 6: ['numElements', 'int'], 7: ['low', 'float'], 8: ['high', 'float'], 9: ['bits', 'int'] };
const SEND_TABLE: PbSchema = { 1: ['isEnd', 'bool'], 2: ['name', 'string'], 3: ['needsDecoder', 'bool'], 4: ['props', PROP, 'r'] };
const SERVER_INFO: PbSchema = { 1: ['protocol', 'int'], 8: ['mapCrc', 'fixed32'], 11: ['maxClients', 'int'], 12: ['maxClasses', 'int'], 13: ['playerSlot', 'int'], 14: ['tickInterval', 'float'], 15: ['gameDir', 'string'], 16: ['map', 'string'], 19: ['host', 'string'] };
const CREATE_ST: PbSchema = { 1: ['name', 'string'], 2: ['maxEntries', 'int'], 3: ['numEntries', 'int'], 4: ['fixedSize', 'bool'], 5: ['userDataSize', 'int'], 6: ['userDataBits', 'int'], 7: ['flags', 'int'], 8: ['data', 'bytes'] };
const UPDATE_ST: PbSchema = { 1: ['tableId', 'int'], 2: ['numChanged', 'int'], 3: ['data', 'bytes'] };
const GE_LIST: PbSchema = { 1: ['descriptors', { 1: ['id', 'int'], 2: ['name', 'string'], 3: ['keys', { 1: ['type', 'int'], 2: ['name', 'string'] }, 'r'] }, 'r'] };
const GE_KEY: PbSchema = { 1: ['type', 'int'], 2: ['s', 'string'], 3: ['f', 'float'], 4: ['l', 'int'], 5: ['sh', 'int'], 6: ['b', 'int'], 7: ['bo', 'bool'], 8: ['u64', 'uint64'] };
const GAME_EVENT: PbSchema = { 1: ['name', 'string'], 2: ['id', 'int'], 3: ['keys', GE_KEY, 'r'] };
const PACKET_ENTS: PbSchema = { 1: ['maxEntries', 'int'], 2: ['updated', 'int'], 3: ['isDelta', 'bool'], 4: ['updateBaseline', 'bool'], 5: ['baseline', 'int'], 6: ['deltaFrom', 'int'], 7: ['data', 'bytes'] };
const USER_MSG: PbSchema = { 1: ['type', 'int'], 2: ['data', 'bytes'] };
const NET_TICK: PbSchema = { 1: ['tick', 'uint'] };

export const SVC_CSGO = { Tick: 4, ServerInfo: 8, SendTable: 9, CreateStringTable: 12, UpdateStringTable: 13, UserMessage: 23, GameEvent: 25, PacketEntities: 26, GameEventList: 30 } as const;

export const DemoCmd = { Signon: 1, Packet: 2, SyncTick: 3, ConsoleCmd: 4, UserCmd: 5, DataTables: 6, Stop: 7, CustomData: 8, StringTables: 9 } as const;

export interface PlayerInfo {
  name: string;
  userId: number;
  xuid: string;
  guid: string;
  fake: boolean;
  hltv: boolean;
}

export interface Entity {
  index: number;
  serial: number;
  cls: ServerClass;
  /** values of watched props by key */
  v: Record<string, unknown>;
  /** prop index → watch key (shared per class) */
  watch: (string | undefined)[];
  /** the entity left the PVS (still known, not updated) */
  dormant: boolean;
}

export interface GameEventDesc { name: string; keys: { name: string; type: number }[] }

/** game-specific logic on top of the generic Source 1 state */
export interface Source1Game {
  id: string;
  dirs: string[];
  /** watched props of a class: flattened prop name → key (null — the class is not interesting) */
  watch(cls: ServerClass): Record<string, string> | null;
  entityCreated?(p: Source1Parser, e: Entity): void;
  entityDeleted?(p: Source1Parser, e: Entity): void;
  gameEvent?(p: Source1Parser, name: string, data: Record<string, unknown>): void;
  userMessage?(p: Source1Parser, type: number, data: Uint8Array): void;
  /** copy entity state into player states before a sample */
  beforeSample?(p: Source1Parser): void;
  playerInfo?(p: Source1Parser, slot: number, info: PlayerInfo | null): void;
}

interface StringTable {
  name: string;
  maxEntries: number;
  fixedSize: boolean;
  userDataBits: number;
  entries: { key: string; data?: Uint8Array }[];
}

export class Source1Parser {
  readonly data: Uint8Array;
  readonly header: S1Header;
  readonly b: ReplayBuilder;
  readonly game: Source1Game | null;
  readonly protobuf: boolean;
  flags: PropFlags = FLAGS_NEW;
  /** old engine branches: prop indices are "bit + UBitVar" deltas (see legacy.ts) */
  legacyIndices = false;
  /** legacy prop / entity index increment: 1 + UBitVar, or an Elias-gamma code in the 2004–2008 engine */
  legacyStep: (r: BitReader) => number = (r) => 1 + readUBitVarOld(r);
  tickInterval = 1 / 64;
  maxClients = 64;
  tick = 0;
  firstTick = -1;
  classes: ServerClass[] = [];
  classBits = 0;
  readonly entities: (Entity | undefined)[] = [];
  readonly baselines: Map<number, Uint8Array> = new Map();
  private readonly baselineCache = new Map<number, Map<number, unknown>>();
  /**
   * entity baselines (two sets, as in the engine): a packet with "update baseline" stores the state of the entities it
   * creates in the other set; a later delta packet that brings an entity back into view starts it from that state, not
   * from the class baseline — otherwise values sent only once (the team of a player who left the view) are lost
   */
  private entBaselines: [Map<number, { cls: number; v: Record<string, unknown> }>, Map<number, { cls: number; v: Record<string, unknown> }>] = [new Map(), new Map()];
  private pe = { baseline: 0, update: false, delta: false };
  readonly tables: StringTable[] = [];
  readonly players: (PlayerInfo | undefined)[] = [];
  readonly events: Map<number, GameEventDesc> = new Map();
  private readonly watchCache = new Map<number, (string | undefined)[]>();
  readonly unknownMsgs: Map<number, number> = new Map();
  modelPrecache: string[] = [];

  constructor(data: Uint8Array, opts: ParseOptions, games: readonly Source1Game[]) {
    this.data = data;
    this.header = readHeader(data);
    const info: DemoInfo = headerInfo(this.header);
    this.b = new ReplayBuilder(info, opts);
    const dir = this.header.gameDir.toLowerCase();
    this.game = games.find((g) => g.dirs.includes(dir)) ?? games.find((g) => g.dirs.includes('*')) ?? null;
    this.protobuf = dir === 'csgo';
    if (info.ticks > 0 && info.duration > 0) this.tickInterval = info.duration / info.ticks;
  }

  get time(): number { return Math.max(0, (this.tick - Math.max(0, this.firstTick)) * this.tickInterval); }

  run(opts: ParseOptions): Replay {
    if (!this.protobuf) throw new DemoError(`Source 1 game "${this.header.gameDir}" is handled by the legacy parser`, 'unsupported');
    const r = new ByteReader(this.data, HEADER_SIZE);
    const ticker = new Ticker(opts, this.data.length);
    const slotByte = this.header.demoProtocol >= 4;
    const cmdInfoSize = 152;
    try {
      loop: while (r.left > 0) {
        ticker.check(r.pos);
        const cmd = r.u8();
        const tick = r.i32();
        if (slotByte) r.u8();
        this.setTick(tick, cmd);
        switch (cmd) {
          case DemoCmd.Signon:
          case DemoCmd.Packet: {
            r.skip(cmdInfoSize + 8);
            const n = r.i32();
            this.packet(r.bytes(n));
            break;
          }
          case DemoCmd.SyncTick: break;
          case DemoCmd.ConsoleCmd: { const n = r.i32(); r.skip(n); break; }
          case DemoCmd.UserCmd: { r.skip(4); const n = r.i32(); r.skip(n); break; }
          case DemoCmd.DataTables: { const n = r.i32(); this.dataTables(r.bytes(n)); break; }
          case DemoCmd.Stop: break loop;
          case DemoCmd.CustomData: { r.skip(4); const n = r.i32(); r.skip(n); break; }
          case DemoCmd.StringTables: { const n = r.i32(); this.stringTablesFrame(r.bytes(n)); break; }
          default: throw new DemoError(`unknown demo command ${cmd} at ${r.pos}`);
        }
      }
    } catch (e) {
      if (e instanceof DemoError && e.code === 'aborted') throw e;
      this.b.warn(`stopped at byte ${r.pos}: ${(e as Error).message}`);
    }
    for (const [id, n] of this.unknownMsgs) if (n > 0) this.b.warn(`unhandled message ${id} ×${n}`);
    return this.b.finish(this.time);
  }

  /** the playback part of the demo has started (dem_synctick or the first dem_packet) */
  playing = false;

  private setTick(tick: number, cmd: number): void {
    if (cmd === DemoCmd.Packet || cmd === DemoCmd.SyncTick) this.playing = true;
    if (!this.playing || cmd === DemoCmd.Signon || tick < 0) return;
    if (this.firstTick < 0) this.firstTick = tick;
    if (tick > this.tick) {
      this.tick = tick;
      this.game?.beforeSample?.(this);
      this.b.time(this.time, tick);
    }
  }

  // ---- net messages ----

  private packet(buf: Uint8Array): void {
    const r = new ByteReader(buf);
    while (r.left > 0) {
      const type = r.varU32();
      const size = r.varU32();
      const s = r.pos;
      r.skip(size);
      try {
        this.message(type, buf, s, s + size);
      } catch (e) {
        if (e instanceof DemoError && e.code === 'aborted') throw e;
        this.b.warn(`message ${type}: ${(e as Error).message}`);
      }
    }
  }

  private message(type: number, buf: Uint8Array, s: number, e: number): void {
    switch (type) {
      case SVC_CSGO.ServerInfo: {
        const m = pbDecode<{ tickInterval?: number; maxClients?: number; maxClasses?: number; host?: string; map?: string; mapCrc?: number }>(buf, SERVER_INFO, s, e);
        if (m.tickInterval && m.tickInterval > 0) this.tickInterval = m.tickInterval;
        if (m.maxClients) this.maxClients = m.maxClients;
        const info = this.b.info;
        info.tickRate = Math.round(1 / this.tickInterval);
        if (m.host && !info.server) info.server = m.host;
        if (m.mapCrc) info.mapCrc = m.mapCrc >>> 0;
        return;
      }
      case SVC_CSGO.CreateStringTable: {
        const m = pbDecode<{ name: string; maxEntries: number; numEntries: number; fixedSize?: boolean; userDataBits?: number; data: Uint8Array }>(buf, CREATE_ST, s, e);
        const t: StringTable = { name: m.name, maxEntries: m.maxEntries, fixedSize: !!m.fixedSize, userDataBits: m.userDataBits ?? 0, entries: [] };
        this.tables.push(t);
        this.updateTable(t, new BitReader(m.data), m.numEntries);
        return;
      }
      case SVC_CSGO.UpdateStringTable: {
        const m = pbDecode<{ tableId: number; numChanged: number; data: Uint8Array }>(buf, UPDATE_ST, s, e);
        const t = this.tables[m.tableId ?? 0];
        if (t) this.updateTable(t, new BitReader(m.data), m.numChanged);
        return;
      }
      case SVC_CSGO.GameEventList: {
        const m = pbDecode<{ descriptors: { id: number; name: string; keys: { name: string; type: number }[] }[] }>(buf, GE_LIST, s, e);
        for (const d of m.descriptors) this.events.set(d.id, { name: d.name, keys: d.keys });
        return;
      }
      case SVC_CSGO.GameEvent: {
        const m = pbDecode<{ id: number; keys: Record<string, unknown>[] }>(buf, GAME_EVENT, s, e);
        const d = this.events.get(m.id);
        if (!d || !this.game?.gameEvent) return;
        const out: Record<string, unknown> = {};
        m.keys.forEach((k, i) => {
          const name = d.keys[i]?.name ?? `k${i}`;
          switch (k.type) {
            case 1: out[name] = k.s ?? ''; break;
            case 2: out[name] = k.f ?? 0; break;
            case 3: out[name] = k.l ?? 0; break;
            case 4: out[name] = k.sh ?? 0; break;
            case 5: out[name] = k.b ?? 0; break;
            case 6: out[name] = !!k.bo; break;
            case 7: out[name] = k.u64 ?? 0n; break;
            default: out[name] = k.s ?? k.l ?? k.sh ?? k.b ?? k.f;
          }
        });
        this.game.gameEvent(this, d.name, out);
        return;
      }
      case SVC_CSGO.PacketEntities: {
        const m = pbDecode<{ updated: number; data: Uint8Array; isDelta?: boolean; updateBaseline?: boolean; baseline?: number }>(buf, PACKET_ENTS, s, e);
        this.beginEntities(m.baseline ?? 0, !!m.updateBaseline, !!m.isDelta);
        this.packetEntities(new BitReader(m.data), m.updated ?? 0);
        return;
      }
      case SVC_CSGO.UserMessage: {
        if (!this.game?.userMessage) return;
        const m = pbDecode<{ type: number; data?: Uint8Array }>(buf, USER_MSG, s, e);
        this.game.userMessage(this, m.type, m.data ?? new Uint8Array(0));
        return;
      }
      case SVC_CSGO.Tick: return;
      default:
    }
  }

  // ---- data tables ----

  private dataTables(buf: Uint8Array): void {
    const r = new ByteReader(buf);
    const tables: SendTable[] = [];
    for (;;) {
      const type = r.varU32();
      if (type !== SVC_CSGO.SendTable) throw new DemoError(`data tables: expected SendTable, got ${type}`);
      const size = r.varU32();
      const t = pbDecode<{ isEnd?: boolean; name: string; needsDecoder?: boolean; props: SendProp[] }>(buf, SEND_TABLE, r.pos, r.pos + size);
      r.skip(size);
      if (t.isEnd) break;
      tables.push({
        name: t.name, needsDecoder: !!t.needsDecoder,
        props: t.props.map((p) => ({ type: p.type ?? 0, name: p.name ?? '', flags: p.flags ?? 0, priority: p.priority ?? 0, dtName: p.dtName ?? '', numElements: p.numElements ?? 0, low: p.low ?? 0, high: p.high ?? 0, bits: p.bits ?? 0 })),
      });
    }
    const br = new BitReader(buf, r.pos);
    const n = br.readBits(16);
    const classes: ServerClass[] = [];
    for (let i = 0; i < n; i++) {
      const id = br.readBits(16);
      const name = br.readString();
      const dtName = br.readString();
      classes.push({ id, name, dtName, props: [], bases: [] });
    }
    this.setClasses(tables, classes, true);
  }

  setClasses(tables: SendTable[], classes: ServerClass[], sortByPriority: boolean): void {
    flattenClasses(tables, classes, this.flags, makeDecoder(this.flags), sortByPriority);
    this.classes = [];
    for (const c of classes) this.classes[c.id] = c;
    this.classBits = Math.ceil(Math.log2(Math.max(2, classes.length)));
    this.watchCache.clear();
    this.baselineCache.clear();
    this.entBaselines = [new Map(), new Map()];
  }

  // ---- string tables ----

  /** CS:GO string table update (CreateStringTable / UpdateStringTable data) */
  private updateTable(t: StringTable, r: BitReader, count: number): void {
    if (r.bitsLeft > 0 && r.readBit()) throw new DemoError(`string table ${t.name}: dictionary encoding is not supported`);
    let bits = 0;
    for (let m = t.maxEntries; (m >>= 1) !== 0;) bits++;
    const history: string[] = [];
    let last = -1;
    for (let i = 0; i < count; i++) {
      let idx = last + 1;
      if (!r.readBit()) idx = r.readBits(bits);
      last = idx;
      let key: string | undefined;
      if (r.readBit()) {
        if (r.readBit()) {
          const h = r.readBits(5), len = r.readBits(5);
          key = (history[h] ?? '').slice(0, len) + r.readString(1024);
        } else key = r.readString(1024);
      }
      const entry = t.entries[idx] ?? (t.entries[idx] = { key: key ?? '' });
      if (key !== undefined) entry.key = key;
      if (history.length > 31) history.shift();
      history.push(entry.key);
      let data: Uint8Array | undefined;
      if (r.readBit()) {
        if (t.fixedSize) {
          const nb = t.userDataBits;
          const out = new Uint8Array(Math.ceil(nb / 8));
          for (let j = 0, left = nb; left > 0; j++, left -= 8) out[j] = r.readBits(Math.min(8, left));
          data = out;
        } else {
          data = r.readBytes(r.readBits(14)).slice();
        }
      }
      if (data) entry.data = data;
      this.tableEntry(t.name, idx, entry.key, data);
    }
  }

  /** dem_stringtables frame: full snapshot of all tables */
  private stringTablesFrame(buf: Uint8Array): void {
    const r = new BitReader(buf);
    const n = r.readBits(8);
    for (let i = 0; i < n; i++) {
      const name = r.readString();
      const count = r.readBits(16);
      for (let j = 0; j < count; j++) {
        const key = r.readString();
        let data: Uint8Array | undefined;
        if (r.readBit()) data = r.readBytes(r.readBits(16)).slice();
        this.tableEntry(name, j, key, data);
      }
      if (r.readBit()) {
        const c = r.readBits(16);
        for (let j = 0; j < c; j++) { r.readString(); if (r.readBit()) r.readBytes(r.readBits(16)); }
      }
    }
  }

  tableEntry(table: string, idx: number, key: string, data: Uint8Array | undefined): void {
    if (table === 'userinfo') {
      const info = data && data.length >= 32 ? (this.protobuf ? parsePlayerInfoCsgo(data) : parsePlayerInfoOld(data)) : null;
      this.players[idx] = info ?? undefined;
      this.game?.playerInfo?.(this, idx, info);
    } else if (table === 'instancebaseline') {
      const cls = Number(key);
      if (data && Number.isFinite(cls)) { this.baselines.set(cls, data); this.baselineCache.delete(cls); }
    } else if (table === 'modelprecache') {
      this.modelPrecache[idx] = key;
    }
  }

  // ---- entities ----

  watchOf(cls: ServerClass): (string | undefined)[] {
    let w = this.watchCache.get(cls.id);
    if (!w) {
      const map = this.game?.watch(cls) ?? null;
      // "m_iAmmo.#" in a watch map matches the array elements m_iAmmo.000 … and gives the keys "<key>0" …
      w = cls.props.map((p) => {
        if (!map) return undefined;
        const k = map[p.name];
        if (k !== undefined) return k;
        const m = /^(.*)\.(\d{3})$/.exec(p.name);
        const a = m ? map[`${m[1]}.#`] : undefined;
        return a !== undefined ? `${a}${Number(m![2])}` : undefined;
      });
      this.watchCache.set(cls.id, w);
    }
    return w;
  }

  /** read the list of changed prop indices (CS:GO "new way" or the classic encoding) */
  readFieldIndices(r: BitReader, out: number[]): void {
    if (this.legacyIndices) {
      let idx = -1;
      while (r.readBit()) { idx += this.legacyStep(r); out.push(idx); }
      return;
    }
    const newWay = r.readBit();
    let idx = -1;
    for (;;) {
      if (newWay && r.readBit()) { idx += 1; out.push(idx); continue; }
      let ret: number;
      if (newWay && r.readBit()) ret = r.readBits(3);
      else {
        ret = r.readBits(7);
        switch (ret & 96) {
          case 32: ret = (ret & ~96) | (r.readBits(2) << 5); break;
          case 64: ret = (ret & ~96) | (r.readBits(4) << 5); break;
          case 96: ret = (ret & ~96) | (r.readBits(7) << 5); break;
        }
      }
      if (ret === 0xfff) return;
      idx += 1 + ret;
      out.push(idx);
    }
  }

  private readonly idxBuf: number[] = [];

  /** apply a property update stream to an entity */
  applyUpdate(e: Entity, r: BitReader): void {
    if (this.legacyIndices) {
      // old branches interleave: bit, index delta, value, bit, index delta, value, …, 0
      const props = e.cls.props, watch = e.watch, v = e.v;
      let k = -1;
      while (r.readBit()) {
        k += this.legacyStep(r);
        const p = props[k];
        if (!p) throw new DemoError(`${e.cls.name}: prop index ${k} out of range`);
        const val = p.decode(r);
        const key = watch[k];
        if (key !== undefined) v[key] = val;
      }
      return;
    }
    const idx = this.idxBuf;
    idx.length = 0;
    this.readFieldIndices(r, idx);
    const props = e.cls.props, watch = e.watch, v = e.v;
    for (let i = 0; i < idx.length; i++) {
      const k = idx[i]!;
      const p = props[k];
      if (!p) throw new DemoError(`${e.cls.name}: prop index ${k} out of range`);
      const val = p.decode(r);
      const key = watch[k];
      if (key !== undefined) v[key] = val;
    }
  }

  private baseline(cls: ServerClass): Map<number, unknown> | null {
    const cached = this.baselineCache.get(cls.id);
    if (cached) return cached;
    const data = this.baselines.get(cls.id);
    if (!data) return null;
    const out = new Map<number, unknown>();
    const r = new BitReader(data);
    const idx: number[] = [];
    try {
      if (this.legacyIndices) {
        let k = -1;
        while (r.readBit()) { k += this.legacyStep(r); const p = cls.props[k]; if (!p) break; out.set(k, p.decode(r)); }
      } else {
        this.readFieldIndices(r, idx);
        for (const k of idx) { const p = cls.props[k]; if (!p) break; out.set(k, p.decode(r)); }
      }
    } catch (e) {
      this.b.warn(`baseline of ${cls.name}: ${(e as Error).message}`);
    }
    this.baselineCache.set(cls.id, out);
    return out;
  }

  createEntity(index: number, classId: number, serial: number): Entity {
    const cls = this.classes[classId];
    if (!cls) throw new DemoError(`unknown server class ${classId}`);
    if (index < 0 || index >= 1 << 14) throw new DemoError(`entity index ${index} out of range`);
    const watch = this.watchOf(cls);
    const e: Entity = { index, serial, cls, v: {}, watch, dormant: false };
    const eb = this.pe.delta ? this.entBaselines[this.pe.baseline]!.get(index) : undefined;
    if (eb && eb.cls === classId) Object.assign(e.v, eb.v);
    else {
      const bl = this.baseline(cls);
      if (bl) for (const [k, val] of bl) { const key = watch[k]; if (key !== undefined) e.v[key] = val; }
    }
    const old = this.entities[index];
    if (old) this.game?.entityDeleted?.(this, old);
    this.entities[index] = e;
    this.game?.entityCreated?.(this, e);
    return e;
  }

  /** a PacketEntities message starts: which baseline set it uses and whether it updates the other one */
  beginEntities(baseline: number, update: boolean, delta: boolean): void {
    this.pe = { baseline: baseline & 1, update, delta };
    if (update) this.entBaselines[this.pe.baseline ^ 1] = new Map(this.entBaselines[this.pe.baseline]);
  }

  /** an entity was created / brought into view and its fields read: keep it as a baseline when the packet asks */
  entityEntered(e: Entity): void {
    if (this.pe.update) this.entBaselines[this.pe.baseline ^ 1]!.set(e.index, { cls: e.cls.id, v: { ...e.v } });
  }

  deleteEntity(index: number): void {
    const e = this.entities[index];
    if (!e) return;
    this.entities[index] = undefined;
    this.game?.entityDeleted?.(this, e);
  }

  private packetEntities(r: BitReader, updated: number): void {
    let idx = -1;
    for (let i = 0; i < updated; i++) {
      idx += 1 + r.readUBitVar();
      if (!r.readBit()) {
        if (r.readBit()) {
          const cls = r.readBits(this.classBits);
          const serial = r.readBits(10);
          const e = this.createEntity(idx, cls, serial);
          this.applyUpdate(e, r);
          this.entityEntered(e);
        } else {
          const e = this.entities[idx];
          if (!e) throw new DemoError(`update of unknown entity ${idx}`);
          e.dormant = false;
          this.applyUpdate(e, r);
        }
      } else {
        const del = r.readBit();
        if (del) this.deleteEntity(idx);
        else { const e = this.entities[idx]; if (e) e.dormant = true; }
      }
    }
  }
}

/** Elias-gamma-like code (z zeros, a one, then the z low bits): index steps of the 2004–2008 engine */
export function readGamma(r: BitReader): number {
  let z = 0;
  while (!r.readBit()) if (++z > 31) throw new DemoError('bad index code');
  return (1 << z) | r.readBits(z);
}

/** UBitVar of the old engine branches: 2 bits select 4, 8, 12 or 32 more bits */
export function readUBitVarOld(r: BitReader): number {
  switch (r.readBits(2)) {
    case 0: return r.readBits(4);
    case 1: return r.readBits(8);
    case 2: return r.readBits(12);
    default: return r.readBits(32);
  }
}

/** CS:GO player_info_t (big-endian ints) */
export function parsePlayerInfoCsgo(d: Uint8Array): PlayerInfo {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const str = (o: number, n: number) => { const b = d.subarray(o, Math.min(d.length, o + n)); const z = b.indexOf(0); return new TextDecoder().decode(z < 0 ? b : b.subarray(0, z)); };
  const xuid = d.length >= 16 ? dv.getBigUint64(8, false) : 0n;
  return {
    name: str(16, 128),
    userId: d.length >= 148 ? dv.getInt32(144, false) : -1,
    guid: str(148, 33),
    xuid: xuid ? xuid.toString() : '',
    fake: d[316] === 1,
    hltv: d[317] === 1,
  };
}

/** old engines: player_info_t with a 32-byte name, little-endian */
export function parsePlayerInfoOld(d: Uint8Array): PlayerInfo {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const str = (o: number, n: number) => { const b = d.subarray(o, Math.min(d.length, o + n)); const z = b.indexOf(0); return new TextDecoder().decode(z < 0 ? b : b.subarray(0, z)); };
  const guid = str(36, 33);
  const friends = d.length >= 76 ? dv.getUint32(72, true) : 0;
  // older servers leave friendsID empty: take the account from a "STEAM_0:Y:Z" guid
  const m = /^STEAM_\d:([01]):(\d+)$/.exec(guid);
  const account = friends || (m ? Number(m[2]) * 2 + Number(m[1]) : 0);
  return {
    name: str(0, 32),
    userId: d.length >= 36 ? dv.getInt32(32, true) : -1,
    guid,
    xuid: account ? (76561197960265728n + BigInt(account)).toString() : '',
    fake: d[108] === 1,
    hltv: d[109] === 1,
  };
}
