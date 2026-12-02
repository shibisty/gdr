// Quick look at a demo: npm run peek -- <file.dem> [--json out.json] [--rate 8]
import { readFileSync, writeFileSync } from 'node:fs';
import { parseDemo, unpackDemo, type Replay } from '@gdrjs/core';
import { allEngines } from '@gdrjs/all';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) { console.error('usage: peek <demo> [--json out] [--rate N] [--events N]'); process.exit(1); }
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const raw = new Uint8Array(readFileSync(file));
const { data } = await unpackDemo(raw, file);
const t0 = performance.now();
const rep: Replay = parseDemo(data, allEngines, { sampleRate: Number(opt('--rate') ?? 8) });
const ms = performance.now() - t0;
const { info } = rep;
console.log(`${file}: ${info.format} ${info.game} map=${info.map} server="${info.server}" client="${info.client}" proto=${info.demoProtocol}/${info.netProtocol} build=${info.build ?? ''}`);
console.log(`duration ${info.duration.toFixed(1)} s, ticks ${info.ticks}, tickrate ${info.tickRate}, frames sampled ${rep.frames.count}, parsed in ${(ms / 1000).toFixed(2)} s (${(data.length / 1048576 / (ms / 1000)).toFixed(1)} MB/s)`);
console.log(`bounds min ${rep.bounds.min.map((v) => v.toFixed(0))} max ${rep.bounds.max.map((v) => v.toFixed(0))}`);
console.log(`teams T "${rep.teams[2].name}" ${rep.teams[2].score} : CT "${rep.teams[3].name}" ${rep.teams[3].score}; rounds ${rep.rounds.length}`);
for (const p of rep.players) {
  const tr = rep.tracks[p.id]!;
  let present = 0, alive = 0;
  for (let i = 0; i < rep.frames.count; i++) { if (tr.flags[i]! & 1) present++; if (tr.flags[i]! & 2) alive++; }
  console.log(`  #${p.id} ${p.name.padEnd(24)} team ${p.team} K/D/A ${p.kills}/${p.deaths}/${p.assists} hs ${p.headshots} ${p.bot ? 'BOT' : ''} ${p.steamId ?? ''} frames present ${present} alive ${alive}`);
}
const counts: Record<string, number> = {};
for (const e of rep.events) counts[e.type] = (counts[e.type] ?? 0) + 1;
console.log('events', counts);
const nEv = Number(opt('--events') ?? 12);
const name = (id?: number) => (id === undefined ? '-' : rep.players[id]?.name ?? `?${id}`);
for (const e of rep.events.filter((x) => x.type === 'kill' || x.type === 'round_end' || x.type === 'bomb').slice(0, nEv)) {
  if (e.type === 'kill') console.log(`  ${e.t.toFixed(1)} kill ${name(e.killer)} -> ${name(e.victim)} ${e.weapon}${e.headshot ? ' HS' : ''} at ${e.pos?.map((v) => v.toFixed(0))}`);
  else console.log(`  ${e.t.toFixed(1)} ${e.type} ${JSON.stringify({ ...e, t: undefined, tick: undefined, type: undefined })}`);
}
for (const r of rep.rounds.slice(0, 40)) console.log(`  round ${r.num}: ${r.start.toFixed(0)}–${r.end?.toFixed(0) ?? '?'} winner ${r.winner ?? '?'} ${r.reason ?? ''} ${r.scoreT}:${r.scoreCT}`);
if (rep.warnings.length) console.log('warnings:', rep.warnings.slice(0, 20));
const out = opt('--json');
if (out) writeFileSync(out, JSON.stringify({ info, players: rep.players, events: rep.events.slice(0, 2000), rounds: rep.rounds, warnings: rep.warnings }, null, 1));
