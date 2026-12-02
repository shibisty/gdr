// Engine plugins and format detection.

import { DemoError } from './errors';
import type { BuilderOptions, DemoInfo, EngineId, Replay } from './replay';

export interface ParseOptions extends BuilderOptions {
  /** called now and then with the number of processed bytes */
  onProgress?: (done: number, total: number) => void;
  /** checked between frames */
  signal?: AbortSignal;
}

export interface DemoEngine {
  id: EngineId;
  title: string;
  /** file signature, for docs and UI */
  signature: string;
  /** 0 — not this engine, 1 — certainly this engine */
  sniff(head: Uint8Array): number;
  /** header only, fast */
  readInfo(data: Uint8Array): DemoInfo;
  /** full parse */
  parse(data: Uint8Array, opts?: ParseOptions): Replay;
}

export function startsWith(head: Uint8Array, sig: string): boolean {
  if (head.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (head[i] !== sig.charCodeAt(i)) return false;
  return true;
}

export function detectEngine(head: Uint8Array, engines: readonly DemoEngine[]): DemoEngine | null {
  let best: DemoEngine | null = null, score = 0;
  for (const e of engines) {
    const s = e.sniff(head);
    if (s > score) { score = s; best = e; }
  }
  return best;
}

export function parseDemo(data: Uint8Array, engines: readonly DemoEngine[], opts: ParseOptions = {}): Replay {
  const e = detectEngine(data.subarray(0, 64), engines);
  if (!e) throw new DemoError('unknown demo format', 'format');
  return e.parse(data, opts);
}

export function readDemoInfo(data: Uint8Array, engines: readonly DemoEngine[]): DemoInfo {
  const e = detectEngine(data.subarray(0, 64), engines);
  if (!e) throw new DemoError('unknown demo format', 'format');
  return e.readInfo(data);
}

/** progress/abort helper for engine loops */
export class Ticker {
  private last = 0;
  constructor(private readonly opts: ParseOptions, private readonly total: number) {}
  check(done: number): void {
    if (done - this.last < 1 << 20 && done < this.total) return;
    this.last = done;
    if (this.opts.signal?.aborted) throw new DemoError('aborted', 'aborted');
    this.opts.onProgress?.(done, this.total);
  }
}
