// The GoldSrc engine plugin.

import { startsWith, type DemoEngine } from '@gdrjs/core';
import { headerInfo } from './demo';
import { GoldSrcParser, type GoldSrcGame } from './parser';

export function createGoldSrcEngine(games: readonly GoldSrcGame[]): DemoEngine {
  return {
    id: 'goldsrc',
    title: 'GoldSrc',
    signature: 'HLDEMO',
    sniff: (head) => (startsWith(head, 'HLDEMO\0') ? 1 : 0),
    readInfo: (data) => headerInfo(data),
    parse: (data, opts = {}) => new GoldSrcParser(data, opts, games).run(opts),
  };
}
