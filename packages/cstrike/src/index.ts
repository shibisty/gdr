/**
 * Counter-Strike helpers shared by the CS game layers of gdr (`@gdrjs/cs16`, `@gdrjs/css`, `@gdrjs/csgo`, `@gdrjs/cs2`):
 * weapon names and kinds, item definitions, round end reasons and the game events of the Source engines.
 *
 * @example
 * ```ts
 * import { weaponKind } from '@gdrjs/cstrike';
 * weaponKind('ak47'); // 'rifle'
 * ```
 * @module
 */

export { weaponName, weaponKind, itemDefName, roundEndReason, type WeaponKind } from './weapons';
export { csGameEvent, type PlayerResolver } from './events';
