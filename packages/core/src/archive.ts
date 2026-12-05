// Demos often come packed: .zip (HLTV/FACEIT archives), .gz, .bz2 (Valve matchmaking).
// These helpers find the .dem inside, using DecompressionStream (browsers, Node 18+) and the bzip2 decoder.

import { bunzip2 } from './bzip2';
import { DemoError } from './errors';

export interface ArchiveEntry { name: string; size: number; read(): Promise<Uint8Array> }

const u16 = (b: Uint8Array, p: number) => b[p]! | (b[p + 1]! << 8);
const u32 = (b: Uint8Array, p: number) => (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16)) + b[p + 3]! * 16777216;

async function inflate(data: Uint8Array, format: 'deflate-raw' | 'gzip'): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function isZip(b: Uint8Array): boolean { return b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4; }
export function isGzip(b: Uint8Array): boolean { return b[0] === 0x1f && b[1] === 0x8b; }
export function isBzip2(b: Uint8Array): boolean { return b[0] === 0x42 && b[1] === 0x5a && b[2] === 0x68; }

/** entries of a zip file (central directory; zip64 sizes are supported) */
export function zipEntries(b: Uint8Array): ArchiveEntry[] {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6) { eocd = i; break; }
  }
  if (eocd < 0) throw new DemoError('zip: end of central directory not found', 'format');
  let count = u16(b, eocd + 10);
  let cd = u32(b, eocd + 16);
  if (cd === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20; // zip64 locator
    if (u32(b, loc) === 0x07064b50) {
      const z = Number(new DataView(b.buffer, b.byteOffset).getBigUint64(loc + 8, true));
      count = Number(new DataView(b.buffer, b.byteOffset).getBigUint64(z + 32, true));
      cd = Number(new DataView(b.buffer, b.byteOffset).getBigUint64(z + 48, true));
    }
  }
  const out: ArchiveEntry[] = [];
  const dec = new TextDecoder();
  let p = cd;
  for (let i = 0; i < count; i++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10);
    let csize = u32(b, p + 20), size = u32(b, p + 24);
    const nl = u16(b, p + 28), xl = u16(b, p + 30), cl = u16(b, p + 32);
    let lho = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    // zip64 extra field
    let x = p + 46 + nl;
    const xe = x + xl;
    while (x + 4 <= xe) {
      const id = u16(b, x), len = u16(b, x + 2);
      if (id === 1) {
        const dv = new DataView(b.buffer, b.byteOffset);
        let q = x + 4;
        if (size === 0xffffffff) { size = Number(dv.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (lho === 0xffffffff) { lho = Number(dv.getBigUint64(q, true)); }
      }
      x += 4 + len;
    }
    p = xe + cl;
    if (name.endsWith('/')) continue;
    out.push({
      name, size,
      read: async () => {
        const start = lho + 30 + u16(b, lho + 26) + u16(b, lho + 28);
        const raw = b.subarray(start, start + csize);
        if (method === 0) return raw;
        if (method === 8) return inflate(raw, 'deflate-raw');
        if (method === 12) return bunzip2(raw);
        throw new DemoError(`zip: compression method ${method} is not supported`, 'unsupported');
      },
    });
  }
  return out;
}

/**
 * Unpack a demo from .zip/.gz/.bz2 if needed. Returns the bytes of the first .dem (or the only file) and its name.
 * Plain demos are returned as is.
 */
export async function unpackDemo(data: Uint8Array, name = ''): Promise<{ data: Uint8Array; name: string; packed: boolean }> {
  if (isZip(data)) {
    const list = zipEntries(data);
    const pick = list.find((e) => /\.(dem|dm2|dm_\d+|mvd|qwd)$/i.test(e.name)) ?? (list.length === 1 ? list[0] : undefined);
    if (!pick) throw new DemoError('zip: no .dem inside', 'format');
    return { data: await pick.read(), name: pick.name, packed: true };
  }
  if (isGzip(data)) return { data: await inflate(data, 'gzip'), name: name.replace(/\.gz$/i, ''), packed: true };
  if (isBzip2(data)) return { data: bunzip2(data), name: name.replace(/\.bz2$/i, ''), packed: true };
  const sig = String.fromCharCode(...data.subarray(0, 6));
  if (sig.startsWith('Rar!') || sig === '7z\xbc\xaf\x27\x1c') throw new DemoError(`${sig.startsWith('Rar!') ? 'RAR' : '7z'} archives are not supported: extract the .dem first`, 'unsupported');
  return { data, name, packed: false };
}
