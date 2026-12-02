// Protobuf tables of Source 2 demos (demo.proto, netmessages.proto, gameevents.proto) — only the fields we read.

import type { PbSchema } from '@gdrjs/core';

export const DEM = {
  Stop: 0, FileHeader: 1, FileInfo: 2, SyncTick: 3, SendTables: 4, ClassInfo: 5, StringTables: 6, Packet: 7, SignonPacket: 8,
  ConsoleCmd: 9, CustomData: 10, CustomDataCallbacks: 11, UserCmd: 12, FullPacket: 13, SaveGame: 14, SpawnGroups: 15,
  AnimationData: 16, AnimationHeader: 17, Recovery: 18, IsCompressed: 64,
} as const;

export const MSG = {
  NetTick: 4, ServerInfo: 40, FlattenedSerializer: 41, ClassInfo: 42, CreateStringTable: 44, UpdateStringTable: 45,
  ClearAllStringTables: 51, PacketEntities: 55, UserMessageSayText2: 118, GameEventList: 205, GameEvent: 207,
} as const;

export const FILE_HEADER: PbSchema = {
  1: ['stamp', 'string'], 2: ['patch', 'int'], 3: ['server', 'string'], 4: ['client', 'string'], 5: ['map', 'string'],
  6: ['gameDir', 'string'], 7: ['fullpacketsVersion', 'int'], 11: ['versionName', 'string'], 12: ['versionGuid', 'string'],
  13: ['build', 'int'], 14: ['game', 'string'], 15: ['serverStartTick', 'int'],
};
export const FILE_INFO: PbSchema = { 1: ['time', 'float'], 2: ['ticks', 'int'], 3: ['frames', 'int'] };
export const PACKET: PbSchema = { 3: ['data', 'bytes'] };
export const SEND_TABLES: PbSchema = { 1: ['data', 'bytes'] };
export const CLASS_INFO: PbSchema = { 1: ['classes', { 1: ['id', 'int'], 2: ['name', 'string'], 3: ['table', 'string'] }, 'r'] };
const ST_ITEM: PbSchema = { 1: ['str', 'string'], 2: ['data', 'bytes'] };
export const STRING_TABLES: PbSchema = { 1: ['tables', { 1: ['name', 'string'], 2: ['items', ST_ITEM, 'r'], 4: ['flags', 'int'] }, 'r'] };
export const FULL_PACKET: PbSchema = { 1: ['tables', STRING_TABLES], 2: ['packet', PACKET] };

export const SERVER_INFO: PbSchema = {
  1: ['protocol', 'int'], 10: ['maxClients', 'int'], 11: ['maxClasses', 'int'], 13: ['tickInterval', 'float'], 14: ['gameDir', 'string'],
  15: ['map', 'string'], 17: ['host', 'string'],
};
export const CREATE_ST: PbSchema = {
  1: ['name', 'string'], 2: ['numEntries', 'int'], 3: ['fixedSize', 'bool'], 4: ['userDataSize', 'int'], 5: ['userDataBits', 'int'],
  6: ['flags', 'int'], 7: ['data', 'bytes'], 8: ['uncompressedSize', 'int'], 9: ['compressed', 'bool'], 10: ['varintBits', 'bool'],
};
export const UPDATE_ST: PbSchema = { 1: ['tableId', 'int'], 2: ['numChanged', 'int'], 3: ['data', 'bytes'] };
export const PACKET_ENTS: PbSchema = {
  1: ['maxEntries', 'int'], 2: ['updated', 'int'], 3: ['isDelta', 'bool'], 4: ['updateBaseline', 'bool'], 5: ['baseline', 'int'],
  6: ['deltaFrom', 'int'], 7: ['data', 'bytes'], 8: ['pendingFullFrame', 'bool'], 12: ['serverTick', 'uint'], 13: ['offsets', 'bytes'],
  16: ['pvsBits', 'uint'],
};
export const FLAT_SERIALIZER: PbSchema = {
  1: ['serializers', { 1: ['name', 'int'], 2: ['version', 'int'], 3: ['fields', 'int', 'r'] }, 'r'],
  2: ['symbols', 'string', 'r'],
  3: ['fields', {
    1: ['type', 'int'], 2: ['name', 'int'], 3: ['bits', 'int'], 4: ['low', 'float'], 5: ['high', 'float'], 6: ['flags', 'int'],
    7: ['serializer', 'int'], 8: ['serializerVersion', 'int'], 9: ['sendNode', 'int'], 10: ['encoder', 'int'],
  }, 'r'],
};
export const PLAYER_INFO: PbSchema = { 1: ['name', 'string'], 2: ['xuid', 'fixed64'], 3: ['userid', 'int'], 4: ['steamid', 'fixed64'], 5: ['fake', 'bool'], 6: ['hltv', 'bool'] };
export const GE_LIST: PbSchema = { 1: ['descriptors', { 1: ['id', 'int'], 2: ['name', 'string'], 3: ['keys', { 1: ['type', 'int'], 2: ['name', 'string'] }, 'r'] }, 'r'] };
export const GAME_EVENT: PbSchema = {
  1: ['name', 'string'], 2: ['id', 'int'],
  3: ['keys', { 1: ['type', 'int'], 2: ['s', 'string'], 3: ['f', 'float'], 4: ['l', 'int'], 5: ['sh', 'int'], 6: ['b', 'int'], 7: ['bo', 'bool'], 8: ['u64', 'uint64'] }, 'r'],
};
export const SAY_TEXT2: PbSchema = { 1: ['ent', 'int'], 2: ['chat', 'bool'], 3: ['msg', 'string'], 4: ['p1', 'string'], 5: ['p2', 'string'], 6: ['p3', 'string'], 7: ['p4', 'string'] };
