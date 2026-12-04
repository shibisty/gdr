import { readFileSync } from 'node:fs';
import { PF, parseDemo } from '@gdrjs/core';
import { quakeEngine } from '@gdrjs/quake';
const rep = parseDemo(new Uint8Array(readFileSync(process.argv[2]!)), [quakeEngine]);
for (const p of rep.players) {
  const tr = rep.tracks[p.id]!; let pres = 0, rec = 0;
  for (let i = 0; i < rep.frames.count; i++) { if (tr.flags[i]! & PF.Present) pres++; if (tr.flags[i]! & PF.Recorder) rec++; }
  console.log(p.name, 'team', p.team, 'frags', p.kills, 'deaths', p.deaths, 'present', pres, '/', rep.frames.count, 'rec', rec);
}
