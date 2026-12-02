// The Source 1 engine plugin.

import { startsWith, type DemoEngine } from '@gdrjs/core';
import { headerInfo, readHeader } from './header';
import { parseLegacy } from './legacy';
import { Source1Parser, type Source1Game } from './parser';

export function createSource1Engine(games: readonly Source1Game[]): DemoEngine {
  return {
    id: 'source1',
    title: 'Source',
    signature: 'HL2DEMO',
    sniff: (head) => (startsWith(head, 'HL2DEMO\0') ? 1 : 0),
    readInfo: (data) => headerInfo(readHeader(data)),
    parse: (data, opts = {}) => {
      const p = new Source1Parser(data, opts, games);
      return p.protobuf ? p.run(opts) : parseLegacy(p, opts);
    },
  };
}
