// Source 2 demo parser (PBDEMS2): commands → packets → messages → string tables, serializers, entities, game events.

import {
  BitReader, ByteReader, DemoError, ReplayBuilder, Ticker, pbDecode, snappyDecompress,
  type DemoInfo, type ParseOptions, type Replay,
} from '@gdrjs/core';
import { FieldPath, readFieldPaths } from './fieldpath';
import { buildSerializers, type Decode, type Field, type Serializer } from './fields';
import {
  CLASS_INFO, CREATE_ST, DEM, FILE_HEADER, FILE_INFO, FLAT_SERIALIZER, FULL_PACKET, GAME_EVENT, GE_LIST, MSG, PACKET, PACKET_ENTS,
  PLAYER_INFO, SEND_TABLES, SERVER_INFO, UPDATE_ST,
} from './proto';

export interface S2Class { id: number; name: string; ser: Serializer | null }

/** a node of the per-class path trie: field and watch key */
interface PathNode { field: Field | null; decode: Decode | null; key: string | undefined; kids: (PathNode | undefined)[] }

export interface S2Entity {
  index: number;
  cls: S2Class;
  /** watched values by key */
  v: Record<string, unknown>;
}

export interface S2PlayerInfo { name: string; xuid: bigint; userid: number; steamid: bigint; fake: boolean; hltv: boolean }

export interface Source2Game {
  id: string;
  dirs: string[];
  /** watched fields of a class: dotted field name → key; null = skip the class when possible */
  watch(cls: S2Class): Record<string, string> | null;
  entityCreated?(p: Source2Parser, e: S2Entity): void;
  entityDeleted?(p: Source2Parser, e: S2Entity): void;
  gameEvent?(p: Source2Parser, name: string, data: Record<string, unknown>): void;
  message?(p: Source2Parser, type: number, buf: Uint8Array): void;
  beforeSample?(p: Source2Parser): void;
  playerInfo?(p: Source2Parser, idx: number, info: S2PlayerInfo | null): void;
}

interface StringTable { name: string; fixedSize: boolean; userDataBits: number; flags: number; varint: boolean; keys: string[] }

export function readS2Info(data: Uint8Array): { info: DemoInfo; header: Record<string, unknown> } {
  if (data.length < 16) throw new DemoError('PBDEMS2: file is too short', 'format');
  const r = new ByteReader(data);
  if (r.fixedString(8) !== 'PBDEMS2') throw new DemoError('not a PBDEMS2 file', 'format');
  const fileInfoOffset = r.u32();
  r.u32();
  let header: Record<string, unknown> = {};
  // the first command is the file header
  try {
    const cmd = r.varU32() & ~DEM.IsCompressed;
    r.varU32();
    const size = r.varU32();
    if (cmd === DEM.FileHeader) header = pbDecode(data, FILE_HEADER, r.pos, r.pos + size);
  } catch { /* broken header: keep defaults */ }
  let time = 0, ticks = 0, frames = 0;
  if (fileInfoOffset > 0 && fileInfoOffset < data.length) {
    try {
      const fr = new ByteReader(data, fileInfoOffset);
      const raw = fr.varU32();
      fr.varU32();
      const size = fr.varU32();
      let body = data.subarray(fr.pos, fr.pos + size);
      if (raw & DEM.IsCompressed) body = snappyDecompress(body);
      const fi = pbDecode<{ time?: number; ticks?: number; frames?: number }>(body, FILE_INFO);
      time = fi.time ?? 0; ticks = fi.ticks ?? 0; frames = fi.frames ?? 0;
    } catch { /* unfinished demo */ }
  }
  const gameDir = String(header.gameDir ?? '');
  const dirName = gameDir.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const info: DemoInfo = {
    engine: 'source2',
    format: 'PBDEMS2',
    game: dirName === 'csgo' || String(header.game ?? '').includes('cs') ? 'cs2' : dirName || 'source2',
    gameDir,
    map: String(header.map ?? ''),
    server: String(header.server ?? ''),
    client: String(header.client ?? ''),
    demoProtocol: Number(header.patch ?? 0),
    netProtocol: Number(header.build ?? 0),
    build: header.build !== undefined ? Number(header.build) : undefined,
    duration: time,
    ticks,
    frames,
    tickRate: time > 0 ? Math.round(ticks / time) : 64,
    hltv: /GOTV|SourceTV|TV/i.test(String(header.client ?? '')) || undefined,
    extra: header.versionName ? { version: String(header.versionName) } : undefined,
  };
  return { info, header };
}

export class Source2Parser {
  readonly data: Uint8Array;
  readonly b: ReplayBuilder;
  readonly game: Source2Game | null;
  tickInterval = 1 / 64;
  tick = -1;
  firstTick = -1;
  serializers: Map<string, Serializer> = new Map();
  classes: S2Class[] = [];
  classBits = 0;
  readonly entities: (S2Entity | undefined)[] = [];
  readonly baselines: Map<number, Uint8Array> = new Map();
  readonly tables: StringTable[] = [];
  readonly players: (S2PlayerInfo | undefined)[] = [];
  readonly events: Map<number, { name: string; keys: { name: string; type: number }[] }> = new Map();
  private readonly tries = new Map<number, PathNode>();
  private readonly watched = new Map<number, boolean>();
  private readonly fp = new FieldPath();
  private readonly paths: number[] = [];
  private pendingSerializers: Uint8Array | null = null;
  private pendingClassInfo: { id: number; name: string }[] | null = null;
  private entitiesSeen = false;

  constructor(data: Uint8Array, opts: ParseOptions, games: readonly Source2Game[]) {
    this.data = data;
    const { info } = readS2Info(data);
    this.b = new ReplayBuilder(info, opts);
    const dir = info.gameDir.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase() ?? '';
    this.game = games.find((g) => g.dirs.includes(dir)) ?? games[0] ?? null;
  }

  get time(): number { return Math.max(0, (this.tick - Math.max(0, this.firstTick)) * this.tickInterval); }

  run(opts: ParseOptions): Replay {
    const r = new ByteReader(this.data, 16);
    const ticker = new Ticker(opts, this.data.length);
    try {
      loop: while (r.left > 0) {
        ticker.check(r.pos);
        const raw = r.varU32();
        const tick = r.varU32();
        const size = r.varU32();
        const cmd = raw & ~DEM.IsCompressed;
        let body = r.bytes(size);
        if (cmd === DEM.Stop) break loop;
        if (tick !== 0xffffffff) this.setTick(tick);
        if (cmd !== DEM.Packet && cmd !== DEM.SignonPacket && cmd !== DEM.SendTables && cmd !== DEM.ClassInfo && cmd !== DEM.FullPacket) continue;
        if (raw & DEM.IsCompressed) body = snappyDecompress(body);
        switch (cmd) {
          case DEM.Packet:
          case DEM.SignonPacket: {
            const m = pbDecode<{ data?: Uint8Array }>(body, PACKET);
            if (m.data) this.packet(m.data);
            break;
          }
          case DEM.SendTables: {
            const m = pbDecode<{ data?: Uint8Array }>(body, SEND_TABLES);
            if (m.data) { const br = new ByteReader(m.data); const n = br.varU32(); this.pendingSerializers = m.data.subarray(br.pos, br.pos + n); }
            this.tryBuildClasses();
            break;
          }
          case DEM.ClassInfo: {
            const m = pbDecode<{ classes: { id: number; name: string }[] }>(body, CLASS_INFO);
            this.pendingClassInfo = m.classes;
            this.tryBuildClasses();
            break;
          }
          case DEM.FullPacket: {
            // full packets repeat the state for seeking; needed only if the demo starts with one
            if (this.entitiesSeen) break;
            const m = pbDecode<{ tables?: { tables: { name: string; items: { str?: string; data?: Uint8Array }[] }[] }; packet?: { data?: Uint8Array } }>(body, FULL_PACKET);
            for (const t of m.tables?.tables ?? []) t.items.forEach((it, i) => this.tableEntry(t.name, i, it.str ?? '', it.data));
            if (m.packet?.data) this.packet(m.packet.data);
            break;
          }
        }
      }
    } catch (e) {
      if (e instanceof DemoError && e.code === 'aborted') throw e;
      this.b.warn(`stopped at byte ${r.pos}: ${(e as Error).message}`);
    }
    return this.b.finish(this.time);
  }

  private setTick(tick: number): void {
    if (this.firstTick < 0) this.firstTick = tick;
    if (tick > this.tick) {
      this.tick = tick;
      this.game?.beforeSample?.(this);
      this.b.time(this.time, tick);
    }
  }

  private tryBuildClasses(): void {
    if (!this.pendingSerializers || !this.pendingClassInfo) return;
    const msg = pbDecode<Parameters<typeof buildSerializers>[0]>(this.pendingSerializers, FLAT_SERIALIZER);
    this.serializers = buildSerializers(msg);
    this.classes = [];
    for (const c of this.pendingClassInfo) this.classes[c.id] = { id: c.id, name: c.name, ser: this.serializers.get(c.name) ?? null };
    this.classBits = Math.ceil(Math.log2(Math.max(2, this.pendingClassInfo.length)));
    this.tries.clear();
    this.watched.clear();
  }

  // ---- packets ----

  private packet(buf: Uint8Array): void {
    const r = new BitReader(buf);
    while (r.bitsLeft > 8) {
      const type = r.readUBitVar();
      const size = r.readVarU32();
      const body = r.readBytes(size);
      try {
        this.message(type, body);
      } catch (e) {
        if (e instanceof DemoError && e.code === 'aborted') throw e;
        this.b.warn(`message ${type}: ${(e as Error).message}`);
      }
    }
  }

  private message(type: number, buf: Uint8Array): void {
    switch (type) {
      case MSG.ServerInfo: {
        const m = pbDecode<{ tickInterval?: number; host?: string; map?: string }>(buf, SERVER_INFO);
        if (m.tickInterval && m.tickInterval > 0) this.tickInterval = m.tickInterval;
        const info = this.b.info;
        if (!info.tickRate || info.tickRate > 1000) info.tickRate = Math.round(1 / this.tickInterval);
        if (m.host && !info.server) info.server = m.host;
        return;
      }
      case MSG.CreateStringTable: {
        const m = pbDecode<{ name: string; numEntries: number; fixedSize?: boolean; userDataBits?: number; flags?: number; data?: Uint8Array; compressed?: boolean; varintBits?: boolean }>(buf, CREATE_ST);
        const t: StringTable = { name: m.name, fixedSize: !!m.fixedSize, userDataBits: m.userDataBits ?? 0, flags: m.flags ?? 0, varint: !!m.varintBits, keys: [] };
        this.tables.push(t);
        let data = m.data ?? new Uint8Array(0);
        if (m.compressed) data = snappyDecompress(data);
        this.updateTable(t, data, m.numEntries ?? 0);
        return;
      }
      case MSG.UpdateStringTable: {
        const m = pbDecode<{ tableId?: number; numChanged?: number; data?: Uint8Array }>(buf, UPDATE_ST);
        const t = this.tables[m.tableId ?? 0];
        if (t && m.data) this.updateTable(t, m.data, m.numChanged ?? 0);
        return;
      }
      case MSG.ClearAllStringTables: this.tables.length = 0; return;
      case MSG.PacketEntities: {
        const m = pbDecode<{ updated?: number; data?: Uint8Array; offsets?: Uint8Array; pvsBits?: number }>(buf, PACKET_ENTS);
        if (m.data) this.packetEntities(m.data, m.updated ?? 0, m.offsets, !!m.pvsBits);
        return;
      }
      case MSG.GameEventList: {
        const m = pbDecode<{ descriptors: { id: number; name: string; keys: { name: string; type: number }[] }[] }>(buf, GE_LIST);
        for (const d of m.descriptors) this.events.set(d.id, { name: d.name, keys: d.keys });
        return;
      }
      case MSG.GameEvent: {
        if (!this.game?.gameEvent) return;
        const m = pbDecode<{ id?: number; name?: string; keys: Record<string, unknown>[] }>(buf, GAME_EVENT);
        const d = this.events.get(m.id ?? -1);
        const name = d?.name ?? m.name;
        if (!name) return;
        const out: Record<string, unknown> = {};
        m.keys.forEach((k, i) => {
          const kn = d?.keys[i]?.name ?? `k${i}`;
          switch (k.type) {
            case 1: out[kn] = k.s ?? ''; break;
            case 2: out[kn] = k.f ?? 0; break;
            case 3: out[kn] = k.l ?? 0; break;
            case 4: out[kn] = k.sh ?? 0; break;
            case 5: out[kn] = k.b ?? 0; break;
            case 6: out[kn] = !!k.bo; break;
            case 7: out[kn] = k.u64 ?? 0n; break;
            default: out[kn] = k.s ?? k.l ?? k.sh ?? k.b ?? k.f ?? k.bo;
          }
        });
        this.game.gameEvent(this, name, out);
        return;
      }
      default:
        this.game?.message?.(this, type, buf);
    }
  }

  // ---- string tables ----

  private updateTable(t: StringTable, data: Uint8Array, count: number): void {
    const r = new BitReader(data);
    let idx = -1;
    const history: string[] = [];
    for (let i = 0; i < count; i++) {
      idx = r.readBit() ? idx + 1 : r.readVarU32() + idx + 1;
      let key: string | undefined;
      if (r.readBit()) {
        if (r.readBit()) {
          const pos = r.readBits(5), len = r.readBits(5);
          key = (history[pos] ?? '').slice(0, len) + r.readString(4096);
        } else key = r.readString(4096);
        if (history.length >= 32) history.shift();
        history.push(key);
        t.keys[idx] = key;
      }
      let value: Uint8Array | undefined;
      if (r.readBit()) {
        if (t.fixedSize) {
          const bits = t.userDataBits;
          const out = new Uint8Array(Math.ceil(bits / 8));
          for (let j = 0, left = bits; left > 0; j++, left -= 8) out[j] = r.readBits(Math.min(8, left));
          value = out;
        } else {
          const compressed = (t.flags & 1) !== 0 && r.readBit();
          const n = t.varint ? r.readUBitVar() : r.readBits(17);
          value = r.readBytes(n).slice();
          if (compressed) value = snappyDecompress(value);
        }
      }
      this.tableEntry(t.name, idx, t.keys[idx] ?? '', value);
    }
  }

  private tableEntry(table: string, idx: number, key: string, data: Uint8Array | undefined): void {
    if (table === 'instancebaseline') {
      const cls = Number(key);
      if (data && Number.isFinite(cls)) this.baselines.set(cls, data);
    } else if (table === 'userinfo') {
      if (!data || !data.length) { this.players[idx] = undefined; this.game?.playerInfo?.(this, idx, null); return; }
      const m = pbDecode<{ name?: string; xuid?: bigint; userid?: number; steamid?: bigint; fake?: boolean; hltv?: boolean }>(data, PLAYER_INFO);
      const info: S2PlayerInfo = { name: m.name ?? '', xuid: m.xuid ?? 0n, userid: m.userid ?? -1, steamid: m.steamid ?? 0n, fake: !!m.fake, hltv: !!m.hltv };
      this.players[idx] = info;
      this.game?.playerInfo?.(this, idx, info);
    }
  }

  // ---- entities ----

  private isWatched(cls: S2Class): boolean {
    let w = this.watched.get(cls.id);
    if (w === undefined) { w = !!this.game?.watch(cls); this.watched.set(cls.id, w); }
    return w;
  }

  private trie(cls: S2Class): PathNode {
    let t = this.tries.get(cls.id);
    if (!t) {
      t = { field: null, decode: null, key: undefined, kids: [] };
      this.tries.set(cls.id, t);
    }
    return t;
  }

  /** field, decoder and watch key of a path (cached in the class trie) */
  private node(cls: S2Class, paths: number[], at: number): PathNode {
    const len = paths[at]!;
    let n = this.trie(cls);
    for (let i = 0; i < len; i++) {
      const k = paths[at + 1 + i]!;
      let c = n.kids[k];
      if (!c) {
        c = this.resolve(cls, paths, at, i);
        n.kids[k] = c;
      }
      n = c;
    }
    return n;
  }

  private resolve(cls: S2Class, paths: number[], at: number, depth: number): PathNode {
    // walk from the root to depth to get the field and its dotted name
    if (!cls.ser) throw new DemoError(`class ${cls.name} has no serializer`);
    let ser: Serializer | null = cls.ser;
    let f: Field | null = null;
    const names: string[] = [];
    for (let i = 0; i <= depth; i++) {
      const k = paths[at + 1 + i]!;
      if (f === null) {
        f = ser!.fields[k] ?? null;
        if (!f) throw new DemoError(`${cls.name}: field index ${k} out of range`);
        names.push(f.name);
      } else {
        switch (f.kind) {
          case 'array': case 'vector': f = f.elem; names.push(String(k)); break;
          case 'serializer': case 'pointer': {
            const nf: Field | undefined = f.ser.fields[k];
            if (!nf) throw new DemoError(`${cls.name}: field ${names.join('.')}.${k} out of range`);
            f = nf;
            names.push(nf.name);
            break;
          }
          default: throw new DemoError(`${cls.name}: path goes below a value (${names.join('.')})`);
        }
      }
      void ser;
    }
    ser = null;
    const decode = f!.kind === 'value' || f!.kind === 'vector' || f!.kind === 'pointer' ? f!.decode : null;
    const map = this.game?.watch(cls);
    // array and vector elements: "m_hMyWeapons.3"; a watch map entry "m_hMyWeapons.#" gives the keys "<key>3"
    let key = map ? map[names.join('.')] : undefined;
    if (map && key === undefined && /^\d+$/.test(names[names.length - 1] ?? '')) {
      const a = map[[...names.slice(0, -1), '#'].join('.')];
      if (a !== undefined) key = `${a}${names[names.length - 1]}`;
    }
    return { field: f, decode, key, kids: [] };
  }

  private update(e: S2Entity, r: BitReader): void {
    const paths = this.paths;
    const n = readFieldPaths(r, this.fp, paths);
    let at = 0;
    for (let i = 0; i < n; i++) {
      const node = this.node(e.cls, paths, at);
      at += paths[at]! + 1;
      if (!node.decode) throw new DemoError(`${e.cls.name}: no decoder for a path`);
      const v = node.decode(r);
      if (node.key !== undefined) e.v[node.key] = v;
    }
  }

  private packetEntities(data: Uint8Array, updated: number, offsets: Uint8Array | undefined, pvsBits: boolean): void {
    this.entitiesSeen = true;
    const r = new BitReader(data);
    const off = offsets && offsets.length ? new ByteReader(offsets) : null;
    let idx = -1;
    for (let i = 0; i < updated; i++) {
      idx += 1 + r.readUBitVar();
      const cmd = r.readBits(2);
      if (cmd & 1) {
        // delete (or leave the PVS)
        const e = this.entities[idx];
        if (e) { this.entities[idx] = undefined; this.game?.entityDeleted?.(this, e); }
        continue;
      }
      if (cmd === 2) {
        const clsId = r.readBits(this.classBits);
        r.readBits(17); // serial
        r.readVarU32();
        const cls = this.classes[clsId];
        if (!cls) throw new DemoError(`unknown class ${clsId}`);
        const bits = off ? off.varU32() : -1;
        const old = this.entities[idx];
        if (old) this.game?.entityDeleted?.(this, old);
        const e: S2Entity = { index: idx, cls, v: {} };
        this.entities[idx] = e;
        if (bits >= 0 && !this.isWatched(cls)) { r.skip(bits); this.game?.entityCreated?.(this, e); continue; }
        const bl = this.baselines.get(clsId);
        if (bl && this.isWatched(cls)) {
          try { this.update(e, new BitReader(bl)); } catch (err) { this.b.warn(`baseline ${cls.name}: ${(err as Error).message}`); }
        }
        const start = r.pos;
        this.update(e, r);
        if (bits >= 0 && r.pos !== start + bits) { this.b.warn(`${cls.name}: entity size mismatch`); r.pos = start + bits; }
        this.game?.entityCreated?.(this, e);
        continue;
      }
      // update
      if (pvsBits && r.readBits(2) & 1) continue;
      const bits = off ? off.varU32() : -1;
      const e = this.entities[idx];
      if (!e) {
        if (bits >= 0) { r.skip(bits); continue; }
        throw new DemoError(`update of unknown entity ${idx}`);
      }
      if (bits >= 0 && !this.isWatched(e.cls)) { r.skip(bits); continue; }
      const start = r.pos;
      this.update(e, r);
      if (bits >= 0 && r.pos !== start + bits) { this.b.warn(`${e.cls.name}: entity size mismatch`); r.pos = start + bits; }
    }
  }
}
