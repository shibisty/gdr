/**
 * The core of gdr (Game Demo Reader): the replay model every engine fills in (players, per-tick tracks, events, rounds,
 * grenades, items, inventory, footsteps), the engine registry, and the low-level readers the engines share: bit and byte
 * readers, protobuf without code generation, snappy, bzip2, zip/gz unpacking.
 *
 * Engines live in their own packages (`@gdrjs/goldsrc`, `@gdrjs/source1`, `@gdrjs/source2`); `@gdrjs/all` lists them all.
 *
 * @example
 * ```ts
 * import { parseDemo, unpackDemo } from '@gdrjs/core';
 * import { allEngines } from '@gdrjs/all';
 *
 * const { data } = await unpackDemo(bytes, 'match.dem.bz2'); // .dem, .zip, .gz, .bz2
 * const replay = parseDemo(data, allEngines, { sampleRate: 8 });
 * console.log(replay.info.map, replay.rounds.length, replay.events.filter((e) => e.type === 'kill').length);
 * ```
 * @module
 */

export { BitReader, decodeText } from './bits';
export { ByteReader } from './bytes';
export { DemoError, type DemoErrorCode } from './errors';
export { PbReader, pbDecode, type PbSchema, type PbKind, type PbScalar } from './proto';
export { snappyDecompress, snappyUncompressedLength } from './snappy';
export { bunzip2 } from './bzip2';
export { unpackDemo, zipEntries, isZip, isGzip, isBzip2, type ArchiveEntry } from './archive';
export {
  ReplayBuilder, frameAt, lerpAngle, inventoryAt, grenadeAt, stepIndex, PF, STEP, Team,
  type Replay, type ReplayGrenade, type ReplayItem, type InventoryChange, type GrenadeKind, type DemoInfo, type EngineId, type ReplayPlayer, type PlayerTrack, type ReplayFrames, type ReplayEvent,
  type Round, type TeamInfo, type TeamId, type PlayerState, type BuilderOptions, type Vec3,
} from './replay';
export { detectEngine, parseDemo, readDemoInfo, startsWith, Ticker, type DemoEngine, type ParseOptions } from './engine';
export { weaponName, weaponKind, itemDefName, roundEndReason, type WeaponKind } from './weapons';
export { csGameEvent, type PlayerResolver } from './cstrike';
