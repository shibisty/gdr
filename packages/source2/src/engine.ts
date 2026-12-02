// The Source 2 engine plugin.

import { startsWith, type DemoEngine } from '@gdrjs/core';
import { readS2Info, Source2Parser, type Source2Game } from './parser';

export function createSource2Engine(games: readonly Source2Game[]): DemoEngine {
  return {
    id: 'source2',
    title: 'Source 2',
    signature: 'PBDEMS2',
    sniff: (head) => (startsWith(head, 'PBDEMS2\0') ? 1 : 0),
    readInfo: (data) => readS2Info(data).info,
    parse: (data, opts = {}) => new Source2Parser(data, opts, games).run(opts),
  };
}
