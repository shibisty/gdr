// GoldSrc demo parser: frames → server messages (svc_*) → delta-encoded entities and user messages → ReplayBuilder.

import { BitReader, ByteReader, DemoError, PF, ReplayBuilder, Ticker, type ParseOptions, type Replay } from '@gdrjs/core';
import { readDelta, readDeltaDescription, type DeltaState, type DeltaTable } from './delta';
import { FrameType, HEADER_SIZE, NETMSG_INFO_SIZE, headerInfo, readDirectory, readHeader } from './demo';

const DEBUG = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GDR_DEBUG;

export const SVC = {
  bad: 0, nop: 1, disconnect: 2, event: 3, version: 4, setview: 5, sound: 6, time: 7, print: 8, stufftext: 9,
  setangle: 10, serverinfo: 11, lightstyle: 12, updateuserinfo: 13, deltadescription: 14, clientdata: 15, stopsound: 16,
  pings: 17, particle: 18, damage: 19, spawnstatic: 20, event_reliable: 21, spawnbaseline: 22, temp_entity: 23,
  setpause: 24, signonnum: 25, centerprint: 26, killedmonster: 27, foundsecret: 28, spawnstaticsound: 29,
  intermission: 30, finale: 31, cdtrack: 32, restore: 33, cutscene: 34, weaponanim: 35, decalname: 36, roomtype: 37,
  addangle: 38, newusermsg: 39, packetentities: 40, deltapacketentities: 41, choke: 42, resourcelist: 43,
  newmovevars: 44, resourcerequest: 45, customization: 46, crosshairangle: 47, soundfade: 48, filetxferfailed: 49,
  hltv: 50, director: 51, voiceinit: 52, voicedata: 53, sendextrainfo: 54, timescale: 55, resourcelocation: 56,
  sendcvarvalue: 57, sendcvarvalue2: 58,
} as const;

/** fixed body sizes of temp entities (TE_*), -1 = special */
const TE_SIZE: Record<number, number> = {
  0: 24, 1: 20, 2: 6, 3: 11, 4: 6, 5: 10, 6: 12, 7: 17, 8: 16, 9: 6, 10: 6, 11: 6, 12: 8, 13: -1, 14: 9, 15: 19, 17: 10, 18: 16,
  19: 24, 20: 24, 21: 24, 22: 10, 23: 11, 24: 16, 25: 19, 27: 12, 28: 16, 29: -1, 30: 17, 31: 17, 99: 2, 100: 10, 101: 14,
  102: 12, 103: 14, 104: 9, 105: 5, 106: 17, 107: 13, 108: 24, 109: 9, 110: 17, 111: 7, 112: 10, 113: 19, 114: 19, 115: 12,
  116: 7, 117: 7, 118: 9, 119: 16, 120: 18, 121: 5, 122: 10, 123: 9, 124: 7, 125: 1, 126: 18, 127: 15,
};

export interface UserMessageDef { name: string; size: number }

/** game-specific handling of user messages (≥ 64) */
export interface GoldSrcGame {
  id: string;
  dirs: string[];
  userMessage(p: GoldSrcParser, name: string, r: ByteReader): void;
  /** called before each sample point */
  beforeSample?(p: GoldSrcParser): void;
  /** weapon name from the weapon model name ("ak47" from models/p_ak47.mdl); default: the model name */
  weaponName?(model: string): string;
}

export interface Slot {
  player: number;
  userid: number;
  hltv: boolean;
  name: string;
  /** player model from the userinfo ("leet", "gign", "militia"…): the team when no TeamInfo came (POV demos) */
  model?: string;
}

export class GoldSrcParser {
  readonly b: ReplayBuilder;
  readonly data: Uint8Array;
  readonly game: GoldSrcGame | null;
  maxClients = 32;
  playerNum = -1;
  serverTime = 0;
  /** frame time of the playback segment */
  time = 0;
  frame = 0;
  readonly deltas: Map<string, DeltaTable> = new Map();
  readonly userMsgs: Map<number, UserMessageDef> = new Map();
  readonly baselines: Map<number, DeltaState> = new Map();
  instanced: DeltaState[] = [];
  /** current entity states */
  ents: Map<number, DeltaState> = new Map();
  private readonly history = new Map<number, Map<number, DeltaState>>();
  private seq = 0;
  readonly slots: (Slot | undefined)[] = [];
  readonly hosts: { name: string; map: string; gameDir: string } = { name: '', map: '', gameDir: '' };
  readonly unknown: Map<number, number> = new Map();
  recorderView: { org: [number, number, number]; ang: [number, number, number] } | null = null;
  private playback = false;

  constructor(data: Uint8Array, opts: ParseOptions, games: readonly GoldSrcGame[]) {
    this.data = data;
    const info = headerInfo(data);
    this.b = new ReplayBuilder(info, opts);
    const dir = info.gameDir.toLowerCase();
    this.game = games.find((g) => g.dirs.includes(dir)) ?? null;
  }

  /** player id for an engine slot (0-based), if known */
  slotPlayer(slot: number): number | undefined {
    const s = this.slots[slot];
    return s && !s.hltv ? s.player : undefined;
  }

  /** player id for an entity number (1..maxClients) */
  entPlayer(ent: number): number | undefined {
    return ent >= 1 && ent <= this.maxClients ? this.slotPlayer(ent - 1) : undefined;
  }

  run(opts: ParseOptions): Replay {
    const data = this.data;
    const h = readHeader(data);
    const dir = readDirectory(data, h);
    const ticker = new Ticker(opts, data.length);
    const segments: [number, number][] = dir
      ? dir.map((e) => [e.offset, Math.min(data.length, e.offset + Math.max(0, e.length) || data.length)])
      : [[HEADER_SIZE, data.length]];
    let lastT = 0;
    for (let si = 0; si < segments.length; si++) {
      const [start] = segments[si]!;
      this.playback = si > 0 || !dir;
      const r = new ByteReader(data, start, dir ? (h.dirOffset > start ? h.dirOffset : data.length) : data.length);
      try {
        lastT = this.frames(r, ticker, lastT);
      } catch (e) {
        if (e instanceof DemoError && e.code === 'aborted') throw e;
        this.b.warn(`frames stopped at ${r.pos}: ${(e as Error).message}`);
      }
    }
    for (const [id, n] of this.unknown) this.b.warn(`unknown message ${id} ×${n}`);
    const info = this.b.info;
    info.server = info.server || this.hosts.name;
    return this.b.finish(info.duration || lastT);
  }

  private frames(r: ByteReader, ticker: Ticker, t0: number): number {
    let last = t0;
    while (r.left >= 9) {
      const type = r.u8();
      const time = r.f32();
      const frame = r.i32();
      ticker.check(r.pos);
      if (this.playback && Number.isFinite(time) && time >= 0 && time < 1e6) {
        this.time = time;
        last = time;
        this.frame = frame;
        this.game?.beforeSample?.(this);
        this.applyRecorder();
        this.b.time(time, frame);
      }
      switch (type) {
        case FrameType.NetMsgStart:
        case FrameType.NetMsg: {
          const info = r.pos;
          r.skip(4); // timestamp
          const org: [number, number, number] = [r.f32(), r.f32(), r.f32()];
          const ang: [number, number, number] = [r.f32(), r.f32(), r.f32()];
          this.recorderView = { org, ang };
          r.pos = info + NETMSG_INFO_SIZE;
          const incoming = r.i32();
          r.skip(24);
          const len = r.i32();
          if (len < 0 || len > 65536) throw new DemoError(`bad net message length ${len}`);
          const msg = r.bytes(len);
          this.seq = incoming;
          try {
            this.messages(msg);
          } catch (e) {
            this.b.warn(`net message: ${(e as Error).message}`);
            if (DEBUG) console.log('frame', this.frame, 'len', msg.length, (e as Error).message, this.trace.join(' '));
          }
          break;
        }
        case FrameType.DemoStart: break;
        case FrameType.ConsoleCommand: r.skip(64); break;
        case FrameType.ClientData: r.skip(32); break;
        case FrameType.NextSection: return last;
        case FrameType.Event: r.skip(84); break;
        case FrameType.WeaponAnim: r.skip(8); break;
        case FrameType.Sound: { r.skip(4); const n = r.i32(); r.skip(n + 16); break; }
        case FrameType.DemoBuffer: { const n = r.i32(); r.skip(n); break; }
        default: throw new DemoError(`unknown frame type ${type}`);
      }
    }
    return last;
  }

  private applyRecorder(): void {
    if (this.playerNum < 0 || !this.recorderView) return;
    const id = this.slotPlayer(this.playerNum);
    if (id === undefined) return;
    const s = this.b.state(id);
    s.flags |= PF.Recorder;
    // the recorder's own entity often carries no origin (the client knows it from client data): the view is the truth
    const own = this.ents.get(this.playerNum + 1);
    if (!own || (!Number(own['origin[0]'] ?? 0) && !Number(own['origin[1]'] ?? 0))) {
      const v = this.recorderView;
      s.x = v.org[0]; s.y = v.org[1]; s.z = v.org[2] - 17;
      s.pitch = v.ang[0]; s.yaw = v.ang[1];
      s.flags |= PF.Present;
    }
  }

  /** ids of the messages of the current buffer, for diagnostics */
  trace: string[] = [];

  private messages(msg: Uint8Array): void {
    const r = new ByteReader(msg);
    this.trace = [];
    while (r.left > 0) {
      const id = r.u8();
      this.trace.push(id >= 64 ? `${this.userMsgs.get(id)?.name ?? id}@${r.pos - 1}` : `${id}@${r.pos - 1}`);
      if (id >= 64) { this.userMessage(id, r); continue; }
      if (!this.svc(id, r)) {
        this.unknown.set(id, (this.unknown.get(id) ?? 0) + 1);
        return; // the rest of the buffer cannot be parsed
      }
    }
  }

  private bits(r: ByteReader): BitReader {
    return new BitReader(r.data, r.pos, r.end);
  }

  private endBits(r: ByteReader, br: BitReader): void {
    br.alignByte();
    r.pos = br.bytePos;
  }

  /** returns false for an unknown message */
  private svc(id: number, r: ByteReader): boolean {
    switch (id) {
      case SVC.nop: case SVC.intermission: case SVC.choke: case SVC.killedmonster: case SVC.foundsecret: return true;
      case SVC.disconnect: case SVC.print: case SVC.stufftext: case SVC.centerprint: case SVC.finale: case SVC.cutscene:
      case SVC.filetxferfailed: case SVC.resourcelocation: case SVC.sendcvarvalue:
        { const s = r.cstring(); if (id === SVC.print) this.print(s); return true; }
      case SVC.event: this.event(r); return true;
      case SVC.version: r.skip(4); return true;
      case SVC.setview: r.skip(2); return true;
      case SVC.sound: this.sound(r); return true;
      case SVC.time: this.serverTime = r.f32(); return true;
      case SVC.setangle: r.skip(6); return true;
      case SVC.serverinfo: this.serverInfo(r); return true;
      case SVC.lightstyle: r.skip(1); r.cstring(); return true;
      case SVC.updateuserinfo: this.userInfo(r); return true;
      case SVC.deltadescription: {
        const name = r.cstring();
        const n = r.u16();
        const br = this.bits(r);
        this.deltas.set(name, readDeltaDescription(br, n));
        this.endBits(r, br);
        return true;
      }
      case SVC.clientdata: this.clientData(r); return true;
      case SVC.stopsound: r.skip(2); return true;
      case SVC.pings: {
        const br = this.bits(r);
        while (br.readBit()) br.skip(5 + 12 + 7);
        this.endBits(r, br);
        return true;
      }
      case SVC.particle: r.skip(11); return true;
      case SVC.spawnstatic: {
        r.skip(2 + 1 + 1 + 2 + 1 + 9);
        if (r.u8() !== 0) r.skip(5);
        return true;
      }
      case SVC.event_reliable: {
        const br = this.bits(r);
        br.skip(10);
        readDelta(br, this.delta('event_t'), {}, this.serverTime);
        if (br.readBit()) br.skip(16);
        this.endBits(r, br);
        return true;
      }
      case SVC.spawnbaseline: this.spawnBaseline(r); return true;
      case SVC.temp_entity: this.tempEntity(r); return true;
      case SVC.setpause: case SVC.signonnum: r.skip(1); return true;
      case SVC.spawnstaticsound: r.skip(14); return true;
      case SVC.cdtrack: r.skip(2); return true;
      case SVC.restore: { r.cstring(); const n = r.u8(); for (let i = 0; i < n; i++) r.cstring(); return true; }
      case SVC.weaponanim: r.skip(2); return true;
      case SVC.decalname: r.skip(1); r.cstring(); return true;
      case SVC.roomtype: r.skip(2); return true;
      case SVC.addangle: r.skip(2); return true;
      case SVC.newusermsg: {
        const idx = r.u8(), size = r.u8();
        const name = r.fixedString(16);
        this.userMsgs.set(idx, { name, size });
        return true;
      }
      case SVC.packetentities: this.packetEntities(r, false); return true;
      case SVC.deltapacketentities: this.packetEntities(r, true); return true;
      case SVC.resourcelist: this.resourceList(r); return true;
      case SVC.newmovevars: r.skip(16 * 4 + 1 + 2 * 4 + 6 * 4); r.cstring(); return true;
      case SVC.resourcerequest: r.skip(8); return true;
      case SVC.customization: {
        r.skip(2); r.cstring(); r.skip(2 + 4);
        if (r.u8() & 4) r.skip(16);
        return true;
      }
      case SVC.crosshairangle: r.skip(2); return true;
      case SVC.soundfade: r.skip(4); return true;
      case SVC.hltv: {
        const mode = r.u8();
        if (mode === 2) r.skip(8); // HLTV_STATUS: clients, proxies, slots... (u16 + u16 + u16 + u16)
        else if (mode === 3) r.skip(4);
        return true;
      }
      case SVC.director: { const n = r.u8(); r.skip(n); return true; }
      case SVC.voiceinit: r.cstring(); if (this.b.info.netProtocol >= 47) r.skip(1); return true;
      case SVC.voicedata: { r.skip(1); const n = r.u16(); r.skip(n); return true; }
      case SVC.sendextrainfo: r.cstring(); r.skip(1); return true;
      case SVC.timescale: r.skip(4); return true;
      case SVC.sendcvarvalue2: r.skip(4); r.cstring(); return true;
      default: return false;
    }
  }

  delta(name: string): DeltaTable {
    const d = this.deltas.get(name);
    if (!d) throw new DemoError(`delta "${name}" is not described yet`);
    return d;
  }

  private print(s: string): void {
    const t = s.trim();
    if (t) this.b.event({ type: 'text', t: this.b.t, tick: this.b.tick, text: t });
  }

  private serverInfo(r: ByteReader): void {
    r.skip(4 + 4); // protocol, spawn count
    // CRC of the map file, scrambled by the server with a one-byte key (COM_Munge3); the demo header keeps it plain
    const crc = r.i32() >>> 0;
    r.skip(16); // client.dll hash
    this.maxClients = r.u8();
    this.playerNum = r.u8();
    r.skip(1); // deathmatch / coop
    this.hosts.gameDir = r.cstring();
    this.hosts.name = r.cstring();
    this.hosts.map = r.cstring();
    r.cstring(); // map cycle
    r.skip(1);
    const info = this.b.info;
    info.server = this.hosts.name;
    if (crc && !info.mapCrc) info.mapCrcMunged = crc;
    info.extra = { ...info.extra, maxClients: this.maxClients };
    // new map in the same demo (changelevel): entity state starts over
    this.ents = new Map();
    this.history.clear();
  }

  private userInfo(r: ByteReader): void {
    const slot = r.u8();
    const userid = r.i32();
    const s = r.cstring();
    r.skip(16);
    const kv = parseInfo(s);
    const name = kv.name ?? '';
    const old = this.slots[slot];
    if (!s || !name) {
      if (old && !old.hltv) {
        const st = this.b.state(old.player);
        st.flags = 0;
        st.team = 0; // gone: no longer on a team
        this.b.event({ type: 'player', action: 'disconnect', t: this.b.t, tick: this.b.tick, player: old.player });
      }
      this.slots[slot] = undefined;
      return;
    }
    const hltv = '*hltv' in kv;
    if (hltv) {
      this.slots[slot] = { player: -1, userid, hltv: true, name };
      if (!this.b.info.client) this.b.info.client = name;
      this.b.info.hltv = true;
      return;
    }
    const sid = kv['*sid'];
    const key = sid && sid !== '0' ? `sid:${sid}` : `uid:${userid}`;
    const fresh = this.b.findPlayer(key) === undefined;
    const id = this.b.player(key, { name, steamId: sid && sid !== '0' ? sid : undefined, bot: kv['*bot'] === '1' || undefined });
    if (fresh || old?.player !== id) {
      this.b.event({ type: 'player', action: 'connect', t: this.b.t, tick: this.b.tick, player: id });
    }
    this.slots[slot] = { player: id, userid, hltv: false, name, model: kv.model?.toLowerCase() };
    if (slot === this.playerNum && !this.b.info.client) this.b.info.client = name;
  }

  /** the demo was recorded by an HLTV proxy: the server sends it svc_clientdata without a body */
  get hltvRecorder(): boolean {
    return this.playerNum >= 0 && !!this.slots[this.playerNum]?.hltv;
  }

  private clientData(r: ByteReader): void {
    if (this.hltvRecorder) return;
    const br = this.bits(r);
    if (br.readBit()) br.skip(8);
    readDelta(br, this.delta('clientdata_t'), {}, this.serverTime);
    while (br.readBit()) {
      br.skip(6);
      readDelta(br, this.delta('weapon_data_t'), {}, this.serverTime);
    }
    this.endBits(r, br);
  }

  private event(r: ByteReader): void {
    const br = this.bits(r);
    const n = br.readBits(5);
    for (let i = 0; i < n; i++) {
      const index = br.readBits(10);
      let packetIndex = -1, args: Record<string, number> | null = null;
      if (br.readBit()) {
        packetIndex = br.readBits(11);
        if (br.readBit()) args = readDelta(br, this.delta('event_t'), {}, this.serverTime) as Record<string, number>;
      }
      if (br.readBit()) br.skip(16);
      // weapon events ("events/ak47.sc") are the shots of CS 1.6
      const w = eventWeapon(this.events[index] ?? '');
      if (!w || !this.playback) continue;
      // the shooter: entindex of the arguments, else the entity at that place of the current packet (sorted by number)
      let ent = args?.entindex ?? 0;
      if (!ent && packetIndex >= 0) ent = [...this.ents.keys()].sort((a, b) => a - b)[packetIndex] ?? 0;
      const id = ent >= 1 && ent <= this.maxClients ? this.slotPlayer(ent - 1) : undefined;
      const st = id !== undefined ? this.b.state(id) : undefined;
      this.b.event({ type: 'shot', t: this.b.t, tick: this.b.tick, player: id, weapon: w, pos: st ? [st.x, st.y, st.z] : undefined });
    }
    this.endBits(r, br);
  }

  /** precached client events by index (svc_resourcelist type 5) */
  readonly events: string[] = [];

  private sound(r: ByteReader): void {
    const br = this.bits(r);
    const flags = br.readBits(9);
    if (flags & 1) br.skip(8);
    if (flags & 2) br.skip(8);
    br.skip(3);
    const ent = br.readBits(11);
    const index = br.readBits(flags & 4 ? 16 : 8);
    const o: number[] = [];
    for (const on of [br.readBit(), br.readBit(), br.readBit()]) o.push(on ? readBitCoord(br) : 0);
    if (flags & 8) br.skip(8);
    this.endBits(r, br);
    // weapon fire sounds → shots (for playback sounds)
    const name = this.sounds[index];
    const w = name ? shotWeapon(name) : '';
    if (w && this.playback) {
      const id = ent >= 1 && ent <= this.maxClients ? this.slotPlayer(ent - 1) : undefined;
      this.b.event({ type: 'shot', t: this.b.t, tick: this.b.tick, player: id, weapon: w, pos: [o[0]!, o[1]!, o[2]!] });
    }
  }

  /** precached sounds by index (svc_resourcelist) */
  readonly sounds: string[] = [];

  private tempEntity(r: ByteReader): void {
    const type = r.u8();
    const size = TE_SIZE[type];
    if (size === undefined) throw new DemoError(`unknown temp entity ${type}`);
    if (size >= 0) { r.skip(size); return; }
    if (type === 13) { // TE_BSPDECAL
      r.skip(8);
      if (r.u16() !== 0) r.skip(2);
    } else if (type === 29) { // TE_TEXTMESSAGE
      r.skip(5);
      const effect = r.u8();
      r.skip(14);
      if (effect === 2) r.skip(2);
      const text = r.cstring();
      void text;
    }
  }

  /** precached models by index (svc_resourcelist): weapon models of players */
  readonly models: string[] = [];

  private resourceList(r: ByteReader): void {
    const br = this.bits(r);
    const n = br.readBits(12);
    for (let i = 0; i < n; i++) {
      const type = br.readBits(4);
      const name = br.readString();
      const index = br.readBits(12);
      if (type === 2) this.models[index] = name;
      else if (type === 0) this.sounds[index] = name.toLowerCase();
      else if (type === 5) this.events[index] = name.toLowerCase();
      br.skip(24);
      const flags = br.readBits(3);
      if (flags & 4) br.skip(128);
      if (br.readBit()) br.skip(256);
    }
    if (br.readBit()) {
      while (br.readBit()) br.skip(br.readBit() ? 5 : 10);
    }
    this.endBits(r, br);
  }

  private entityDelta(num: number, custom: boolean): DeltaTable {
    if (custom) return this.delta('custom_entity_state_t');
    if (num > 0 && num <= this.maxClients) return this.delta('entity_state_player_t');
    return this.delta('entity_state_t');
  }

  private spawnBaseline(r: ByteReader): void {
    const br = this.bits(r);
    for (;;) {
      const num = br.readBits(11);
      if (num === 0x7ff) break;
      const type = br.readBits(2);
      const d = readDelta(br, this.entityDelta(num, (type & 1) === 0), {}, this.serverTime);
      this.baselines.set(num, d);
    }
    if (br.readBits(5) !== 0x1f) throw new DemoError('spawnbaseline: bad footer');
    const n = br.readBits(6);
    this.instanced = [];
    for (let i = 0; i < n; i++) this.instanced.push(readDelta(br, this.delta('entity_state_t'), {}, this.serverTime));
    this.endBits(r, br);
  }

  private packetEntities(r: ByteReader, isDelta: boolean): void {
    r.skip(2); // number of entities
    let base: Map<number, DeltaState>;
    if (isDelta) {
      const from = r.u8();
      base = this.history.get(from) ?? this.ents;
    } else {
      base = new Map();
    }
    const out = new Map<number, DeltaState>();
    const list: DeltaState[] = [];
    const br = this.bits(r);
    let num = 0;
    const seen = new Set<number>();
    for (;;) {
      if (br.bitsLeft < 16) break;
      const save = br.pos;
      if (br.readBits(16) === 0) break;
      br.pos = save;
      let remove = false;
      if (isDelta) {
        remove = br.readBit();
        num = br.readBit() ? br.readBits(11) : num + br.readBits(6);
      } else if (br.readBit()) {
        num++;
      } else {
        num = br.readBit() ? br.readBits(11) : num + br.readBits(6);
      }
      seen.add(num);
      if (remove) continue;
      const custom = br.readBit();
      let from: DeltaState | undefined;
      let instanced = false;
      if (this.instanced.length && br.readBit()) {
        instanced = true;
        from = this.instanced[br.readBits(6)];
      }
      if (!isDelta && !instanced && br.readBit()) {
        // baseline = an entity earlier in this packet's list
        from = list[list.length - br.readBits(6)];
      }
      if (!from) from = (isDelta ? base.get(num) : undefined) ?? this.baselines.get(num);
      const changes = readDelta(br, this.entityDelta(num, custom), {}, this.serverTime);
      const st = from ? { ...from, ...changes } : changes;
      out.set(num, st);
      list.push(st);
    }
    if (isDelta) {
      // entities not mentioned keep their state
      for (const [k, v] of base) if (!seen.has(k)) out.set(k, v);
    }
    this.endBits(r, br);
    this.ents = out;
    this.history.set(this.seq & 0xff, out);
    if (this.history.size > 256) this.history.delete(this.history.keys().next().value!);
    this.applyEntities();
  }

  /** copy player entity positions into the replay */
  private applyEntities(): void {
    for (let slot = 0; slot < this.maxClients; slot++) {
      const id = this.slotPlayer(slot);
      if (id === undefined) continue;
      const e = this.ents.get(slot + 1);
      const s = this.b.state(id);
      if (!e) { s.flags &= ~PF.Present; continue; }
      const x = Number(e['origin[0]'] ?? 0), y = Number(e['origin[1]'] ?? 0), z = Number(e['origin[2]'] ?? 0);
      s.x = x; s.y = y; s.z = z;
      s.yaw = Number(e['angles[1]'] ?? 0);
      // the model pitch is a third of the view pitch, with the sign flipped; angles come as 0..360
      const ap = Number(e['angles[0]'] ?? 0);
      s.pitch = -(((ap + 180) % 360 + 360) % 360 - 180) * 3;
      s.flags |= PF.Present;
      if (!this.game) s.flags |= PF.Alive;
      // stance from the player animation: gait 6 = jump, the small hull (usehull 1) = ducked
      const gait = Number(e.gaitsequence ?? 0), hull = Number(e.usehull ?? 0);
      s.flags &= ~(PF.Air | PF.Ducking);
      if (gait === 6) s.flags |= PF.Air;
      if (hull === 1 || gait === 2 || gait === 5) s.flags |= PF.Ducking;
      // "models/p_ak47.mdl" → ak47
      const wm = this.models[Number(e.weaponmodel ?? 0)];
      const m = wm ? /p_([\w]+)\.mdl$/i.exec(wm) : null;
      s.weapon = m ? (this.game?.weaponName?.(m[1]!) ?? m[1]!.toLowerCase()) : '';
    }
  }

  private userMessage(id: number, r: ByteReader): void {
    const def = this.userMsgs.get(id);
    if (!def) throw new DemoError(`unknown user message ${id}`);
    const size = def.size === 255 ? r.u8() : def.size;
    const body = r.bytes(size);
    if (!this.game) return;
    try {
      this.game.userMessage(this, def.name, new ByteReader(body));
    } catch (e) {
      this.b.warn(`user message ${def.name}: ${(e as Error).message}`);
    }
  }
}

/** "events/ak47.sc" → "ak47": weapon events of CS 1.6 ('' for other events) */
export function eventWeapon(name: string): string {
  const m = /^events\/([a-z0-9_]+)\.sc$/.exec(name);
  if (!m) return '';
  const map: Record<string, string> = {
    ak47: 'ak47', aug: 'aug', awp: 'awp', deagle: 'deagle', elite_left: 'elite', elite_right: 'elite', famas: 'famas', fiveseven: 'fiveseven',
    g3sg1: 'g3sg1', galil: 'galil', glock18: 'glock', knife: 'knife', m249: 'm249', m3: 'm3', m4a1: 'm4a1', mac10: 'mac10', mp5n: 'mp5',
    p228: 'p228', p90: 'p90', scout: 'scout', sg550: 'sg550', sg552: 'sg552', tmp: 'tmp', ump45: 'ump45', usp: 'usp', xm1014: 'xm1014',
  };
  return map[m[1]!] ?? '';
}

/** "weapons/ak47-1.wav" → "ak47": fire sounds of CS 1.6 weapons ('' for other sounds) */
export function shotWeapon(sound: string): string {
  const m = /^weapons\/([a-z0-9_]+?)(?:-\d|\d|_fire-?\d?|_fire|-burst)\.wav$/.exec(sound.replace(/^\*/, ''));
  if (!m) return /^weapons\/knife_slash\d\.wav$/.test(sound) ? 'knife' : '';
  const s = m[1]!;
  const map: Record<string, string> = {
    usp: 'usp', usp_unsil: 'usp', glock18: 'glock', m4a1: 'm4a1_s', m4a1_unsil: 'm4a1', awp: 'awp', scout: 'scout', elite: 'elite',
    ak47: 'ak47', deagle: 'deagle', famas: 'famas', galil: 'galil', sg552: 'sg552', aug: 'aug', sg550: 'sg550', g3sg1: 'g3sg1',
    m249: 'm249', m3: 'm3', xm1014: 'xm1014', mac10: 'mac10', tmp: 'tmp', mp5: 'mp5', ump45: 'ump45', p90: 'p90', p228: 'p228', fiveseven: 'fiveseven',
  };
  return map[s] ?? '';
}

/** "\key\value\key\value" */
export function parseInfo(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = s.split('\\');
  for (let i = parts[0] === '' ? 1 : 0; i + 1 < parts.length; i += 2) out[parts[i]!] = parts[i + 1]!;
  return out;
}

export function readBitCoord(r: BitReader): number {
  const i = r.readBit(), f = r.readBit();
  if (!i && !f) return 0;
  const neg = r.readBit();
  const iv = i ? r.readBits(12) : 0;
  const fv = f ? r.readBits(3) : 0;
  const v = iv + fv / 8;
  return neg ? -v : v;
}
